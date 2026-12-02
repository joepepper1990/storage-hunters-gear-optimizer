using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text.Json;
using Companion.Core;
using Probe;

namespace Companion.Windows;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (args.Length >= 3 && args[0] == "--replay-roi")
            return Replay(args[1], args[2], args.Length >= 5 && args[3] == "--core" ? args[4] : null);
        // One companion at a time: starting it again (or at sign-in) while it runs does nothing.
        using var single = new Mutex(initiallyOwned: true, @"Local\SH-Companion", out var first);
        if (!first) return 0;
        bool tray = args.Contains("--tray");
        // A manual start (not from the sign-in entry) turns on start-with-Windows once; the tray menu can turn it off.
        if (!tray) MainForm.EnsureAutostartOnFirstRun();
        Application.Run(new MainForm(startHidden: tray));
        return 0;
    }

    /// <summary>
    /// Runs recorded Item History panel crops through the live pipeline (Windows OCR at 1× →
    /// shared core reader → history log) and writes a summary. Used by the build to test the
    /// whole chain on real recordings without the game.
    /// </summary>
    private static int Replay(string folder, string output, string? corePath)
    {
        var core = new SharedCore(File.ReadAllText(corePath ?? throw new ArgumentException("--core <path to companion-core.js> is required")));
        var ocr = WindowsOcr.TryCreate();
        if (ocr is null) { File.WriteAllText(output, "{\"error\":\"Windows OCR not available\"}"); return 1; }
        var tracker = new HistoryTracker(core);
        var frames = new List<object>();
        foreach (var path in Directory.GetFiles(folder, "*.png").Order())
        {
            var update = tracker.Add(HistoryScreen.ReadWhole(Load(path), ocr));
            frames.Add(new { file = Path.GetFileName(path), itemHistory = update is not null, update?.Added, update?.Review, update?.Page, update?.CaughtUp });
        }
        // Toast-corner crops (sales seen while playing), read the same way as live.
        var toastDir = Path.Combine(folder, "toasts");
        var toasts = new List<object>();
        if (Directory.Exists(toastDir))
            foreach (var path in Directory.GetFiles(toastDir, "*.png").Order())
                toasts.Add(new { file = Path.GetFileName(path), added = tracker.AddToasts(HistoryScreen.ReadWhole(Load(path), ocr), new DateTimeOffset(2026, 12, 1, 20, 30, 0, TimeSpan.Zero)) });
        // Whole-frame crops with item labels or detail panels.
        var screensDir = Path.Combine(folder, "screens");
        var screens = new List<object>();
        if (Directory.Exists(screensDir))
            foreach (var path in Directory.GetFiles(screensDir, "*.png").Order())
            {
                var items = ItemScreens.Read(Load(path), ocr, core, scale: 1, seenAt: new DateTimeOffset(2026, 12, 1, 20, 44, 30, TimeSpan.Zero));
                screens.Add(new { file = Path.GetFileName(path), items = JsonDocument.Parse(items).RootElement });
            }
        var log = JsonDocument.Parse(tracker.LogJson).RootElement.GetProperty("entries");
        var entries = log.EnumerateObject().Select(p => p.Value.GetProperty("entry")).Select(e => new
        {
            utc = e.GetProperty("utcMinute").GetString(), name = e.GetProperty("name").GetString(), action = e.GetProperty("action").GetString(),
            price = e.TryGetProperty("price", out var p) ? p.GetDouble() : (double?)null
        }).ToList();
        File.WriteAllText(output, JsonSerializer.Serialize(new { ocrLanguage = ocr.Language, frames, toasts, screens, entryCount = entries.Count, entries }, new JsonSerializerOptions { WriteIndented = true }));
        return 0;
    }

    private static Frame Load(string path)
    {
        using var image = new Bitmap(path);
        using var bgra = image.Clone(new Rectangle(0, 0, image.Width, image.Height), PixelFormat.Format32bppRgb);
        var data = bgra.LockBits(new Rectangle(0, 0, bgra.Width, bgra.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        var pixels = new byte[bgra.Width * bgra.Height * 4];
        try { for (int y = 0; y < bgra.Height; y++) Marshal.Copy(data.Scan0 + y * data.Stride, pixels, y * bgra.Width * 4, bgra.Width * 4); }
        finally { bgra.UnlockBits(data); }
        return new Frame(bgra.Width, bgra.Height, pixels);
    }
}
