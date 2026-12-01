using System.Diagnostics;

namespace Probe;

internal sealed class MainForm : Form
{
    private readonly Label _state = new() { AutoSize = false, Dock = DockStyle.Top, Height = 56, Font = new Font("Segoe UI", 11, FontStyle.Bold), Padding = new Padding(12, 10, 12, 0) };
    private readonly Label _help = new() { AutoSize = false, Dock = DockStyle.Fill, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 4, 12, 4) };
    private readonly Button _button = new() { Dock = DockStyle.Bottom, Height = 56, Font = new Font("Segoe UI", 12, FontStyle.Bold), Text = "Start" };
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 1000 };
    private readonly string? _processOverride;
    private CancellationTokenSource? _stop;
    private GameWindow? _window;

    public MainForm(string? processOverride)
    {
        _processOverride = processOverride;
        Text = "Storage Hunters Probe"; Width = 520; Height = 560; StartPosition = FormStartPosition.CenterScreen; TopMost = false;
        _help.Text =
            "This is a one-off test. It watches the Roblox window, measures how cheaply it can be captured, and keeps a picture " +
            "only when the screen changes (at most 500 pictures, 20 minutes). It never touches the game.\r\n\r\n" +
            "1. Open Storage Hunters in Roblox, then press Start and go back to the game.\r\n" +
            "2. Stand still for the first minute while it measures.\r\n" +
            "3. Then open each of these once, pausing a second on each:\r\n" +
            "   • Inventory, a storage chest, a placed item, your equipped accessories\r\n" +
            "   • 5–10 accessories' detail panels, a Gavel's, a certificate's\r\n" +
            "   • An auction: the reward and any item pickup\r\n" +
            "   • Selling an item (stop at the confirmation if you prefer)\r\n" +
            "   • Grading or authenticating an item, if you have one to do (panel before and after)\r\n" +
            "   • Item History, and the trading / listings screen\r\n" +
            "   • Anywhere your total Luck, weather, time of day or active boosts are shown\r\n" +
            "4. Come back here and press Stop. A zip file appears on your Desktop: send that file.";
        Controls.Add(_help); Controls.Add(_state); Controls.Add(_button);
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
        var session = new Session(_window, folder, text => BeginInvoke(() => _state.Text = text));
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
