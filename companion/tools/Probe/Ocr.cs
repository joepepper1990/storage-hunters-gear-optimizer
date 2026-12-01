using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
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

    public OcrResult Read(Frame frame) => Read(frame.Bgra, frame.Width, frame.Height, 0, 0, 1);

    /// <summary>
    /// Reads one region of the frame after enlarging it <paramref name="scale"/> times (bicubic).
    /// Positions are given back in the frame's own pixels. Small game text loses decimal points
    /// at 1x ("+8.2%" read as "+82%" in run 1); this is the test of whether enlarging fixes it.
    /// </summary>
    public OcrResult ReadRegion(Frame frame, Rectangle region, int scale)
    {
        region.Intersect(new Rectangle(0, 0, frame.Width, frame.Height));
        if (region.Width < 4 || region.Height < 4) return new OcrResult([], 0);
        int w = region.Width * scale, h = region.Height * scale;
        if (w > OcrEngine.MaxImageDimension || h > OcrEngine.MaxImageDimension) return new OcrResult([], 0);
        var crop = new byte[region.Width * region.Height * 4];
        for (int y = 0; y < region.Height; y++)
            Buffer.BlockCopy(frame.Bgra, ((region.Y + y) * frame.Width + region.X) * 4, crop, y * region.Width * 4, region.Width * 4);
        if (scale == 1) return Read(crop, region.Width, region.Height, region.X, region.Y, 1);
        using var source = new Bitmap(region.Width, region.Height, PixelFormat.Format32bppRgb);
        Copy(source, crop, toBitmap: true);
        using var large = new Bitmap(w, h, PixelFormat.Format32bppRgb);
        using (var g = Graphics.FromImage(large))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            using var wrap = new ImageAttributes(); wrap.SetWrapMode(WrapMode.TileFlipXY);
            g.DrawImage(source, new Rectangle(0, 0, w, h), 0, 0, region.Width, region.Height, GraphicsUnit.Pixel, wrap);
        }
        var pixels = new byte[w * h * 4];
        Copy(large, pixels, toBitmap: false);
        return Read(pixels, w, h, region.X, region.Y, scale);
    }

    private static void Copy(Bitmap bitmap, byte[] pixels, bool toBitmap)
    {
        var data = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), toBitmap ? ImageLockMode.WriteOnly : ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            for (int y = 0; y < bitmap.Height; y++)
                if (toBitmap) Marshal.Copy(pixels, y * bitmap.Width * 4, data.Scan0 + y * data.Stride, bitmap.Width * 4);
                else Marshal.Copy(data.Scan0 + y * data.Stride, pixels, y * bitmap.Width * 4, bitmap.Width * 4);
        }
        finally { bitmap.UnlockBits(data); }
    }

    private OcrResult Read(byte[] bgra, int width, int height, int offsetX, int offsetY, int scale)
    {
        var watch = Stopwatch.StartNew();
        using var bitmap = SoftwareBitmap.CreateCopyFromBuffer(bgra.AsBuffer(), BitmapPixelFormat.Bgra8, width, height, BitmapAlphaMode.Ignore);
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
            lines.Add(new OcrLine(line.Text, offsetX + (int)(left / scale), offsetY + (int)(top / scale), (int)((right - left) / scale), (int)((bottom - top) / scale)));
        }
        return new OcrResult(lines, watch.Elapsed.TotalMilliseconds);
    }
}

/// <summary>Groups small text lines (the ones that lose decimal points) into a few regions to re-read enlarged.</summary>
internal static class SmallText
{
    public const int MaxLineHeight = 17;

    public static List<Rectangle> Regions(IEnumerable<OcrLine> lines, int maxRegions = 8)
    {
        var boxes = lines.Where(l => l.Height <= MaxLineHeight && l.Text.Any(char.IsDigit))
            .Select(l => Rectangle.FromLTRB(l.X - 12, l.Y - 8, l.X + l.Width + 12, l.Y + l.Height + 8)).ToList();
        bool merged = true;
        while (merged)
        {
            merged = false;
            for (int i = 0; i < boxes.Count && !merged; i++)
                for (int j = i + 1; j < boxes.Count && !merged; j++)
                {
                    var grown = boxes[i]; grown.Inflate(8, 8);
                    if (!grown.IntersectsWith(boxes[j])) continue;
                    boxes[i] = Rectangle.Union(boxes[i], boxes[j]); boxes.RemoveAt(j); merged = true;
                }
        }
        return boxes.OrderByDescending(b => b.Width * b.Height).Take(maxRegions).ToList();
    }
}
