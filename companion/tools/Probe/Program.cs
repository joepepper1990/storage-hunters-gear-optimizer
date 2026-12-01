using System.Text.Json;

namespace Probe;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (args.Length >= 1 && args[0] == "--selftest") return SelfTest(args.Length > 1 ? args[1] : "selftest.json");
        string? process = args.Length >= 2 && args[0] == "--process" ? args[1] : null;
        Application.Run(new MainForm(process));
        return 0;
    }

    /// <summary>
    /// Captures a window of our own that shows known text, with every method, and reads it
    /// back. Used by the build to check the capture and reading code actually runs.
    /// </summary>
    private static int SelfTest(string output)
    {
        var results = new List<object>();
        using var form = new Form { Text = "SH Probe self-test", Width = 900, Height = 500, BackColor = Color.FromArgb(24, 26, 34), StartPosition = FormStartPosition.Manual, Left = 40, Top = 40, TopMost = true };
        form.Controls.Add(new Label { Text = "+136% Luck\r\n-45% Bid Arrow Speed\r\nSteampunk Goggle", ForeColor = Color.FromArgb(90, 230, 120), Font = new Font("Segoe UI", 34, FontStyle.Bold), Dock = DockStyle.Fill });
        form.Show(); form.Activate();
        for (int i = 0; i < 30; i++) { Application.DoEvents(); Thread.Sleep(50); }

        var ocr = WindowsOcr.TryCreate();
        foreach (var make in new Func<ICapture>[] {
            () => new WgcCapture(form.Handle, false), () => new WgcCapture(form.Handle, true),
            () => new DuplicationCapture(form.Handle), () => new GdiCapture(form.Handle) })
        {
            string name = "?";
            try
            {
                using var capture = make();
                name = capture.Name;
                Frame? frame = null;
                for (int i = 0; i < 60 && frame is null; i++) { Application.DoEvents(); form.Invalidate(true); Thread.Sleep(50); frame = capture.Grab(); }
                if (frame is null) { results.Add(new { method = name, ok = false, why = "no frame arrived" }); continue; }
                var read = ocr?.Read(frame);
                string text = read is null ? "" : string.Join(" | ", read.Lines.Select(l => l.Text));
                results.Add(new { method = name, ok = !frame.IsBlank(), frame.Width, frame.Height, blank = frame.IsBlank(), ocrMs = read?.Milliseconds, readLuck = text.Contains("Luck"), text });
            }
            catch (Exception e) { results.Add(new { method = name, ok = false, why = e.GetType().Name + ": " + e.Message }); }
        }
        var json = JsonSerializer.Serialize(new { ocrLanguage = ocr?.Language, results }, new JsonSerializerOptions { WriteIndented = true });
        File.WriteAllText(output, json);
        return 0;
    }
}
