using System.Diagnostics;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

namespace Probe;

internal sealed record OcrLine(string Text, int X, int Y, int Width, int Height);
internal sealed record OcrResult(List<OcrLine> Lines, double Milliseconds);

/// <summary>The text reader built into Windows. Runs on this device; nothing is sent anywhere.</summary>
internal sealed class WindowsOcr
{
    private readonly OcrEngine _engine;
    public string Language { get; }

    private WindowsOcr(OcrEngine engine) { _engine = engine; Language = engine.RecognizerLanguage.LanguageTag; }

    public static WindowsOcr? TryCreate()
    {
        var engine = OcrEngine.TryCreateFromUserProfileLanguages()
            ?? OcrEngine.AvailableRecognizerLanguages.Select(OcrEngine.TryCreateFromLanguage).FirstOrDefault(e => e is not null);
        return engine is null ? null : new WindowsOcr(engine);
    }

    public OcrResult Read(Frame frame)
    {
        var watch = Stopwatch.StartNew();
        using var bitmap = SoftwareBitmap.CreateCopyFromBuffer(frame.Bgra.AsBuffer(), BitmapPixelFormat.Bgra8, frame.Width, frame.Height, BitmapAlphaMode.Ignore);
        var result = _engine.RecognizeAsync(bitmap).AsTask().GetAwaiter().GetResult();
        var lines = new List<OcrLine>();
        foreach (var line in result.Lines)
        {
            double left = double.MaxValue, top = double.MaxValue, right = 0, bottom = 0;
            foreach (var word in line.Words)
            {
                left = Math.Min(left, word.BoundingRect.Left); top = Math.Min(top, word.BoundingRect.Top);
                right = Math.Max(right, word.BoundingRect.Right); bottom = Math.Max(bottom, word.BoundingRect.Bottom);
            }
            lines.Add(new OcrLine(line.Text, (int)left, (int)top, (int)(right - left), (int)(bottom - top)));
        }
        return new OcrResult(lines, watch.Elapsed.TotalMilliseconds);
    }
}
