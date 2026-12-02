using Companion.Core;
using Microsoft.Win32;

namespace Companion.Windows;

/// <summary>
/// The companion lives in the tray: it starts with Windows, watches by itself whenever Roblox is
/// open, and only needs this window to sign in once. Closing the window keeps it running in the
/// tray; Quit in the tray menu stops it. It never touches the game.
/// </summary>
internal sealed class MainForm : Form
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run", RunName = "SH-Companion";
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private readonly CloudAuth _auth;
    private readonly bool _startHidden;
    private readonly Label _status = new() { AutoSize = false, Dock = DockStyle.Top, Font = new Font("Segoe UI", 11, FontStyle.Bold), Padding = new Padding(12, 10, 12, 0) };
    private readonly Label _counts = new() { AutoSize = false, Dock = DockStyle.Top, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 4, 12, 0) };
    private readonly Label _account = new() { AutoSize = false, Dock = DockStyle.Top, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 4, 12, 0) };
    private readonly TextBox _email = new() { Width = 260, Font = new Font("Segoe UI", 11), PlaceholderText = "Email (same as the app's Cloud sync)" };
    private readonly TextBox _password = new() { Width = 260, Font = new Font("Segoe UI", 11), UseSystemPasswordChar = true, PlaceholderText = "Password" };
    private readonly Button _signIn = new() { Text = "Sign in", AutoSize = true, Font = new Font("Segoe UI", 11) };
    private readonly Button _signOut = new() { Text = "Sign out", AutoSize = true, Font = new Font("Segoe UI", 10) };
    private readonly Button _pause = new() { Dock = DockStyle.Bottom, Font = new Font("Segoe UI", 12, FontStyle.Bold), Text = "Pause watching" };
    private readonly FlowLayoutPanel _signInPanel = new() { Dock = DockStyle.Top, Padding = new Padding(12, 8, 12, 0), WrapContents = true };
    private readonly NotifyIcon _tray = new() { Text = "Storage Hunters Companion", Visible = true };
    private readonly ToolStripMenuItem _autostart = new("Start with Windows") { CheckOnClick = true };
    private readonly ToolStripMenuItem _pauseItem = new("Pause watching");
    private SharedCore? _core;
    private HistoryTracker? _tracker;
    private ResearchLedger? _research;
    private CloudSession? _session;
    private LiveSync? _loop;
    private CancellationTokenSource? _stop;
    private readonly RealtimeLink _link = new(CloudProject.Owner, () => new ClientRealtimeSocket());
    private readonly SemaphoreSlim _sessionGate = new(1, 1);
    private volatile CompanionPresence _presence = new("starting", "");
    private readonly CancellationTokenSource _linkStop = new();
    private bool _quitting, _loaded;

    public MainForm(bool startHidden)
    {
        _startHidden = startHidden;
        Text = "Storage Hunters Companion";
        AutoScaleDimensions = new SizeF(96, 96); AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(540, 400);
        StartPosition = FormStartPosition.Manual;
        _status.Height = 56; _counts.Height = 44; _account.Height = 36; _signInPanel.Height = 90; _pause.Height = 52;
        _auth = new CloudAuth(_http, CloudProject.Owner, new DpapiTokenStore());
        _signInPanel.Controls.AddRange([_email, _password, _signIn]);
        var accountRow = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 40, Padding = new Padding(12, 0, 12, 0) };
        accountRow.Controls.Add(_signOut);
        var help = new Label { AutoSize = false, Dock = DockStyle.Fill, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 8, 12, 0), Text =
            "This runs in the tray and watches by itself whenever Roblox is open. Sales you make while playing are picked up automatically. " +
            "About once a day, open Item History in Storage Hunters and tap Next until it says you're caught up. " +
            "Changes appear on your phone under Settings → Ally companion for you to confirm. It only watches the screen." };
        Controls.Add(help); Controls.Add(accountRow); Controls.Add(_signInPanel); Controls.Add(_account); Controls.Add(_counts); Controls.Add(_status); Controls.Add(_pause);

        _tray.Icon = Icon ?? SystemIcons.Application;
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open", null, (_, _) => ShowWindow());
        menu.Items.Add(_pauseItem);
        menu.Items.Add(_autostart);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Quit", null, (_, _) => { _quitting = true; Close(); });
        _tray.ContextMenuStrip = menu;
        _tray.DoubleClick += (_, _) => ShowWindow();
        _tray.BalloonTipClicked += (_, _) => ShowWindow();
        _autostart.Checked = AutostartEnabled();
        _autostart.CheckedChanged += (_, _) => SetAutostart(_autostart.Checked);
        _pauseItem.Click += (_, _) => TogglePause();
        _pause.Click += (_, _) => TogglePause();
        _signIn.Click += async (_, _) => await SignInAsync();
        _signOut.Click += (_, _) => { _auth.SignOut(); _session = null; ShowAccount(); };
        Load += async (_, _) => { FitToScreen(); if (_loaded) return; _loaded = true; await LoadAsync(); };
    }

    protected override void SetVisibleCore(bool value)
    {
        // Started with Windows: stay in the tray until the owner opens the window.
        if (_startHidden && !IsHandleCreated) { CreateHandle(); value = false; OnLoad(EventArgs.Empty); }
        base.SetVisibleCore(value);
    }

    /// <summary>Keeps the whole window on the screen it opens on, whatever the display scaling.</summary>
    private void FitToScreen()
    {
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Width = Math.Min(Width, area.Width - 40); Height = Math.Min(Height, area.Height - 40);
        Left = area.Left + (area.Width - Width) / 2; Top = area.Top + (area.Height - Height) / 2;
    }

    private void ShowWindow() { Show(); WindowState = FormWindowState.Normal; FitToScreen(); Activate(); }

    private void Status(SyncStatus s) => BeginInvoke(() =>
    {
        _status.Text = s.Text;
        var state = _loop?.Paused == true ? "paused" : s.Text.StartsWith("Waiting for Roblox", StringComparison.Ordinal) ? "waiting for Roblox" : "watching";
        Announce(state);
        _tray.Text = Truncate("SH Companion: " + s.Text, 63);
        if (s.Important && !Visible) _tray.ShowBalloonTip(5000, "Storage Hunters Companion", s.Text, ToolTipIcon.Info);
    });

    /// <summary>Tells the phone (live link presence) what the companion is doing.</summary>
    private void Announce(string state)
    {
        var next = new CompanionPresence(state, _counts.Text);
        if (next == _presence) return;
        _presence = next;
        _ = _link.Track(next, _linkStop.Token).ContinueWith(_ => { }, TaskScheduler.Default);
    }

    /// <summary>The live link to the phone: reconnects after a drop and before the access token expires.</summary>
    private void StartLink()
    {
        _link.Command += action => BeginInvoke(() => SetPaused(action == "pause"));
        Task.Run(async () =>
        {
            while (!_linkStop.IsCancellationRequested)
            {
                var session = await CurrentSessionAsync();
                if (session is null) { await Wait(TimeSpan.FromSeconds(15)); continue; }
                using var untilExpiry = CancellationTokenSource.CreateLinkedTokenSource(_linkStop.Token);
                untilExpiry.CancelAfter(Max(TimeSpan.FromMinutes(1), session.ExpiresAt - DateTimeOffset.UtcNow - TimeSpan.FromMinutes(3)));
                try { await _link.RunAsync(session.UserId, session.AccessToken, () => _presence, untilExpiry.Token); }
                catch (Exception) when (!_linkStop.IsCancellationRequested) { }
                if (!untilExpiry.IsCancellationRequested) await Wait(TimeSpan.FromSeconds(10)); // dropped: retry shortly
            }
        });
        static TimeSpan Max(TimeSpan a, TimeSpan b) => a > b ? a : b;
        async Task Wait(TimeSpan t) { try { await Task.Delay(t, _linkStop.Token); } catch (TaskCanceledException) { } }
    }

    private static string Truncate(string s, int n) => s.Length <= n ? s : s[..(n - 1)] + "…";

    private async Task LoadAsync()
    {
        _status.Text = "Loading the website's item logic…";
        try
        {
            var (core, source) = await CoreLoader.LoadAsync(_http);
            _core = core; _tracker = new HistoryTracker(core, Path.Combine(CoreLoader.Folder, "item-history-log.json"));
            _research = new ResearchLedger(Path.Combine(CoreLoader.Folder, "research-sent.txt"));
            _counts.Text = $"Item History: {_tracker.Entries} actions logged · logic from {source}";
            _session = await _auth.ResumeAsync().ContinueWith(t => t.IsCompletedSuccessfully ? t.Result : null);
        }
        catch (Exception e) { _status.Text = "Could not load the website's item logic: " + e.Message; ShowWindow(); return; }
        ShowAccount();
        if (_session is null) ShowWindow(); // first run: the owner needs to sign in once
        StartWatching();
        StartLink();
    }

    private void ShowAccount()
    {
        _signInPanel.Visible = _session is null; _signOut.Visible = _session is not null;
        _account.Text = _session is null ? "Not signed in. Sign in with your app's Cloud sync email and password." : "Signed in: changes are sent to your phone.";
    }

    private async Task SignInAsync()
    {
        try { _session = await _auth.SignInAsync(_email.Text, _password.Text); _password.Text = ""; }
        catch (Exception e) { _account.Text = "Sign-in failed: " + e.Message; return; }
        ShowAccount();
    }

    /// <summary>
    /// The signed-in session, refreshed when close to expiring. One refresh at a time: refresh tokens
    /// rotate, so two refreshes at once would sign the companion out.
    /// </summary>
    private async Task<CloudSession?> CurrentSessionAsync()
    {
        await _sessionGate.WaitAsync();
        try
        {
            if (_session is not null && _session.ExpiresAt < DateTimeOffset.UtcNow.AddMinutes(4))
            {
                try { _session = await _auth.ResumeAsync(); }
                catch (HttpRequestException) { } // offline: keep the old one and try again later
                if (_session is null) BeginInvoke(ShowAccount);
            }
            return _session;
        }
        finally { _sessionGate.Release(); }
    }

    /// <summary>The delivery to use now.</summary>
    private async Task<ProposalDelivery?> DeliveryAsync()
    {
        if (_core is null) return null;
        var session = await CurrentSessionAsync();
        return session is null ? null : new ProposalDelivery(_core, new CloudInventory(_http, CloudProject.Owner, () => session), new PushNotifier(_http, CloudProject.Owner, () => session),
            _research is null ? null : new ResearchUpload(_http, CloudProject.Owner, () => session, _research));
    }

    private void StartWatching()
    {
        if (_core is null || _tracker is null || _stop is not null) return;
        _stop = new CancellationTokenSource();
        _loop = new LiveSync(_core, _tracker, DeliveryAsync, Status, text => BeginInvoke(() => _counts.Text = text));
        var loop = _loop; var token = _stop.Token;
        Task.Run(async () =>
        {
            try { await loop.RunAsync(token); }
            catch (Exception e) { Status(new("Stopped: " + e.Message, Important: true)); }
        });
    }

    private void TogglePause() { if (_loop is not null) SetPaused(!_loop.Paused); }

    /// <summary>Pause or resume, from this window, the tray menu or the phone.</summary>
    private void SetPaused(bool paused)
    {
        if (_loop is null) return;
        _loop.Paused = paused;
        _pause.Text = _pauseItem.Text = paused ? "Resume watching" : "Pause watching";
        Announce(paused ? "paused" : "watching");
    }

    private static bool AutostartEnabled()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKey);
        return key?.GetValue(RunName) is string;
    }

    /// <summary>Starts the companion (hidden in the tray) when the owner signs in to Windows.</summary>
    internal static void SetAutostart(bool on)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        if (on && Environment.ProcessPath is { } exe) key.SetValue(RunName, $"\"{exe}\" --tray");
        else key.DeleteValue(RunName, throwOnMissingValue: false);
    }

    internal static void EnsureAutostartOnFirstRun()
    {
        var marker = Path.Combine(CoreLoader.Folder, "autostart-set");
        if (File.Exists(marker)) return;
        Directory.CreateDirectory(CoreLoader.Folder);
        SetAutostart(true);
        File.WriteAllText(marker, DateTimeOffset.Now.ToString("o"));
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!_quitting && e.CloseReason == CloseReason.UserClosing)
        {
            // Closing the window keeps the companion watching in the tray.
            e.Cancel = true; Hide();
            _tray.ShowBalloonTip(4000, "Storage Hunters Companion", "Still watching in the tray. Right-click the icon to quit.", ToolTipIcon.Info);
            return;
        }
        _stop?.Cancel(); _linkStop.Cancel(); _tray.Visible = false; _tray.Dispose();
        base.OnFormClosing(e);
    }
}
