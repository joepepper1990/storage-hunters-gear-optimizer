using System.Text.Json;

namespace Probe;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (args.Length >= 1 && args[0] == "--selftest") return SelfTest(args.Length > 1 ? args[1] : "selftest.json");
        if (args.Length >= 3 && args[0] == "--ocr-images") return ReadImages(args[1], args[2]);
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

    /// <summary>
    /// Reads every PNG in a folder with Windows OCR at 1x, 2x and 3x. Used by the build to
    /// score Windows OCR on labelled crops from a real recording (companion/fixtures/ocr).
    /// </summary>
    private static int ReadImages(string folder, string output)
    {
        var ocr = WindowsOcr.TryCreate();
        if (ocr is null) { File.WriteAllText(output, "{\"error\":\"Windows OCR not available\"}"); return 1; }
        var results = new List<object>();
        foreach (var path in Directory.GetFiles(folder, "*.png").Order())
        {
            using var image = new Bitmap(path);
            using var bgra = image.Clone(new Rectangle(0, 0, image.Width, image.Height), System.Drawing.Imaging.PixelFormat.Format32bppRgb);
            var data = bgra.LockBits(new Rectangle(0, 0, bgra.Width, bgra.Height), System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format32bppRgb);
            var pixels = new byte[bgra.Width * bgra.Height * 4];
            try { for (int y = 0; y < bgra.Height; y++) System.Runtime.InteropServices.Marshal.Copy(data.Scan0 + y * data.Stride, pixels, y * bgra.Width * 4, bgra.Width * 4); }
            finally { bgra.UnlockBits(data); }
            var frame = new Frame(bgra.Width, bgra.Height, pixels);
            var whole = new Rectangle(0, 0, frame.Width, frame.Height);
            var scales = new Dictionary<string, object>();
            foreach (int scale in new[] { 1, 2, 3 })
            {
                var read = ocr.ReadRegion(frame, whole, scale);
                scales[$"x{scale}"] = new { ms = Math.Round(read.Milliseconds, 1), lines = read.Lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }) };
            }
            results.Add(new { file = Path.GetFileName(path), scales });
        }
        File.WriteAllText(output, JsonSerializer.Serialize(new { engine = "Windows.Media.Ocr", language = ocr.Language, results }, new JsonSerializerOptions { WriteIndented = true }));
        return 0;
    }
}
