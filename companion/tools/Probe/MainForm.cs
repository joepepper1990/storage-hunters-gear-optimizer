using System.Diagnostics;

namespace Probe;

internal sealed class MainForm : Form
{
    private readonly Label _state = new() { AutoSize = false, Dock = DockStyle.Top, Font = new Font("Segoe UI", 11, FontStyle.Bold), Padding = new Padding(12, 10, 12, 0) };
    private readonly Label _help = new() { AutoSize = false, Dock = DockStyle.Fill, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 4, 12, 4) };
    private readonly Button _button = new() { Dock = DockStyle.Bottom, Font = new Font("Segoe UI", 12, FontStyle.Bold), Text = "Start" };
    private readonly TextBox _fpsOff = new() { Width = 70, Font = new Font("Segoe UI", 11) };
    private readonly TextBox _fpsOn = new() { Width = 70, Font = new Font("Segoe UI", 11) };
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 1000 };
    private readonly string? _processOverride;
    private CancellationTokenSource? _stop;
    private GameWindow? _window;
    private Session? _session;

    public MainForm(string? processOverride)
    {
        _processOverride = processOverride;
        Text = "Storage Hunters Probe"; StartPosition = FormStartPosition.CenterScreen; TopMost = false;
        // Sizes are in 96-dpi units scaled to this screen (run 1's window ran off a 150% screen).
        int S(int v) => v * DeviceDpi / 96;
        var work = Screen.FromPoint(Cursor.Position).WorkingArea;
        Width = Math.Min(S(600), work.Width - 40); Height = Math.Min(S(700), work.Height - 40);
        _state.Height = S(56); _button.Height = S(56);
        _help.Text =
            $"Run 2: only the screens run 1 missed. About 15 minutes. It stops by itself after {Session.MaxDuration.TotalMinutes:0} minutes " +
            "and beeps 5 minutes before. It only watches the screen and never touches the game.\r\n\r\n" +
            "Before Start: show Roblox's frame rate (Shift+F5 on the on-screen keyboard, or the Ally's Real-time Monitor) " +
            "and type it in \"FPS, probe off\".\r\n\r\n" +
            "1. Press Start, go back to the game and stand still for the first minute.\r\n" +
            "2. Look at the frame rate again and type it in \"FPS, probe on\" (any time before you press Stop).\r\n" +
            "3. Open each of these once, pausing a second on each:\r\n" +
            "   • A certificate's detail panel\r\n" +
            "   • Authenticate an accessory, if you have one to do (its panel before and after)\r\n" +
            "   • Your Gavels and charms: each Gavel's detail panel, and each charm's (on a Gavel or loose)\r\n" +
            "   • Item History (Settings → Item History): scroll a few pages\r\n" +
            "   • The trading / listings screen\r\n" +
            "   • An accessory you win or pick up: open its detail panel straight away\r\n" +
            "4. Come back here and press Stop. A zip file appears on your Desktop: send that file.";
        var fps = new FlowLayoutPanel { Dock = DockStyle.Top, Height = S(44), Padding = new Padding(12, 6, 12, 0), WrapContents = false };
        fps.Controls.Add(new Label { Text = "FPS, probe off:", AutoSize = true, Font = new Font("Segoe UI", 10), Margin = new Padding(0, 8, 4, 0) });
        fps.Controls.Add(_fpsOff);
        fps.Controls.Add(new Label { Text = "FPS, probe on:", AutoSize = true, Font = new Font("Segoe UI", 10), Margin = new Padding(16, 8, 4, 0) });
        fps.Controls.Add(_fpsOn);
        _fpsOff.TextChanged += (_, _) => { if (_session is not null) _session.FpsProbeOff = _fpsOff.Text; };
        _fpsOn.TextChanged += (_, _) => { if (_session is not null) _session.FpsProbeOn = _fpsOn.Text; };
        // Docking runs from the last added control, so the filling one goes first.
        Controls.Add(_help); Controls.Add(fps); Controls.Add(_state); Controls.Add(_button);
        _button.Click += (_, _) => Toggle();
        _timer.Tick += (_, _) => Look();
        _timer.Start(); Look();
    }

    private void Look()
    {
        if (_stop is not null) return;
        _window = GameWindow.Find(_processOverride);
        _state.Text = _window is null ? "Roblox is not open yet." : $"Found Roblox: {_window.ClientSize.Width}×{_window.ClientSize.Height}. Ready.";
        _button.Enabled = _window is not null;
    }

    private void Toggle()
    {
        if (_stop is not null) { _stop.Cancel(); _button.Enabled = false; _state.Text = "Stopping…"; return; }
        if (_window is null) return;
        var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), $"SH-Probe-{DateTime.Now:yyyyMMdd-HHmmss}");
        var session = new Session(_window, folder, text => BeginInvoke(() => _state.Text = text))
        {
            FpsProbeOff = _fpsOff.Text, FpsProbeOn = _fpsOn.Text
        };
        _session = session;
        _stop = new CancellationTokenSource();
        _button.Text = "Stop";
        var token = _stop.Token;
        Task.Run(() =>
        {
            string done;
            try { session.Run(token); done = $"Done: {session.SavedFrames} screens kept. Send the zip file from your Desktop."; }
            catch (Exception e) { done = "The test failed: " + e.Message; try { File.WriteAllText(folder + "-error.txt", e.ToString()); } catch { } }
            BeginInvoke(() =>
            {
                _stop = null; _button.Text = "Start"; _button.Enabled = true; _state.Text = done;
                if (session.ZipPath is not null) { try { Process.Start("explorer.exe", $"/select,\"{session.ZipPath}\""); } catch { } }
            });
        });
    }

    protected override void OnFormClosing(FormClosingEventArgs e) { _stop?.Cancel(); base.OnFormClosing(e); }
}
