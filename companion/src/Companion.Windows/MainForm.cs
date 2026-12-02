using Companion.Core;

namespace Companion.Windows;

/// <summary>The small companion window: sign in once, then Start. It never touches the game.</summary>
internal sealed class MainForm : Form
{
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private readonly CloudAuth _auth;
    private readonly Label _status = new() { AutoSize = false, Dock = DockStyle.Top, Font = new Font("Segoe UI", 11, FontStyle.Bold), Padding = new Padding(12, 10, 12, 0) };
    private readonly Label _counts = new() { AutoSize = false, Dock = DockStyle.Top, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 4, 12, 0) };
    private readonly Label _account = new() { AutoSize = false, Dock = DockStyle.Top, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 4, 12, 0) };
    private readonly TextBox _email = new() { Width = 260, Font = new Font("Segoe UI", 11), PlaceholderText = "Email (same as the app's Cloud sync)" };
    private readonly TextBox _password = new() { Width = 260, Font = new Font("Segoe UI", 11), UseSystemPasswordChar = true, PlaceholderText = "Password" };
    private readonly Button _signIn = new() { Text = "Sign in", AutoSize = true, Font = new Font("Segoe UI", 11) };
    private readonly Button _signOut = new() { Text = "Sign out", AutoSize = true, Font = new Font("Segoe UI", 10) };
    private readonly Button _start = new() { Dock = DockStyle.Bottom, Font = new Font("Segoe UI", 12, FontStyle.Bold), Text = "Start" };
    private readonly FlowLayoutPanel _signInPanel = new() { Dock = DockStyle.Top, Padding = new Padding(12, 8, 12, 0), WrapContents = true };
    private SharedCore? _core;
    private HistoryTracker? _tracker;
    private CloudSession? _session;
    private CancellationTokenSource? _stop;

    public MainForm()
    {
        Text = "Storage Hunters Companion";
        int S(int v) => v * DeviceDpi / 96;
        var work = Screen.FromPoint(Cursor.Position).WorkingArea;
        Width = Math.Min(S(560), work.Width - 40); Height = Math.Min(S(420), work.Height - 40); StartPosition = FormStartPosition.CenterScreen;
        _status.Height = S(56); _counts.Height = S(44); _account.Height = S(36); _signInPanel.Height = S(96); _start.Height = S(56);
        _auth = new CloudAuth(_http, CloudProject.Owner, new DpapiTokenStore());
        _signInPanel.Controls.AddRange([_email, _password, _signIn]);
        var accountRow = new FlowLayoutPanel { Dock = DockStyle.Top, Height = S(40), Padding = new Padding(12, 0, 12, 0) };
        accountRow.Controls.Add(_signOut);
        var help = new Label { AutoSize = false, Dock = DockStyle.Fill, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 8, 12, 0), Text =
            "Press Start, then in Storage Hunters open Settings → Item History and page through it (Next) until you reach changes you have already reviewed. " +
            "New sales, grading and arrivals appear on your phone under Settings → Ally companion for you to confirm. This app only watches the screen." };
        Controls.Add(help); Controls.Add(accountRow); Controls.Add(_signInPanel); Controls.Add(_account); Controls.Add(_counts); Controls.Add(_status); Controls.Add(_start);
        _signIn.Click += async (_, _) => await SignInAsync();
        _signOut.Click += (_, _) => { _auth.SignOut(); _session = null; ShowAccount(); };
        _start.Click += (_, _) => Toggle();
        Shown += async (_, _) => await LoadAsync();
    }

    private void Status(string text) => BeginInvoke(() => _status.Text = text);

    private async Task LoadAsync()
    {
        _start.Enabled = false; _status.Text = "Loading the website's item logic…";
        try
        {
            var (core, source) = await CoreLoader.LoadAsync(_http);
            _core = core; _tracker = new HistoryTracker(core, Path.Combine(CoreLoader.Folder, "item-history-log.json"));
            _counts.Text = $"Item History: {_tracker.Entries} actions logged · logic from {source}";
            _session = await _auth.ResumeAsync().ContinueWith(t => t.IsCompletedSuccessfully ? t.Result : null);
            _status.Text = "Ready."; _start.Enabled = true;
        }
        catch (Exception e) { _status.Text = "Could not load the website's item logic: " + e.Message; }
        ShowAccount();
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

    /// <summary>The delivery to use now, refreshing the session when it is close to expiring.</summary>
    private async Task<ProposalDelivery?> DeliveryAsync()
    {
        if (_session is null || _core is null) return null;
        if (_session.ExpiresAt < DateTimeOffset.UtcNow.AddMinutes(2)) _session = await _auth.ResumeAsync();
        var session = _session;
        return session is null ? null : new ProposalDelivery(_core, new CloudInventory(_http, CloudProject.Owner, () => session));
    }

    private void Toggle()
    {
        if (_stop is not null) { _stop.Cancel(); return; }
        if (_core is null || _tracker is null) return;
        _stop = new CancellationTokenSource(); _start.Text = "Stop";
        var loop = new LiveSync(_tracker, DeliveryAsync, Status, text => BeginInvoke(() => _counts.Text = text));
        var token = _stop.Token;
        Task.Run(async () =>
        {
            try { await loop.RunAsync(token); }
            catch (Exception e) { Status("Stopped: " + e.Message); }
            BeginInvoke(() => { _stop = null; _start.Text = "Start"; });
        });
    }

    protected override void OnFormClosing(FormClosingEventArgs e) { _stop?.Cancel(); base.OnFormClosing(e); }
}
