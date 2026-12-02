using Companion.Core;
using Probe;

namespace Companion.Windows;

/// <summary>Reads one region of a frame with Windows OCR (1×, never the full frame).</summary>
internal static class HistoryScreen
{
    public static List<OcrText> Read(Frame frame, WindowsOcr ocr, (int X, int Y, int Width, int Height) region) =>
        ToText(ocr.ReadRegion(frame, new Rectangle(region.X, region.Y, region.Width, region.Height), 1));

    /// <summary>For a recorded crop that already is the panel region.</summary>
    public static List<OcrText> ReadWhole(Frame frame, WindowsOcr ocr) => ToText(ocr.ReadRegion(frame, new Rectangle(0, 0, frame.Width, frame.Height), 1));

    private static List<OcrText> ToText(OcrResult read) => read.Lines.Select(l => new OcrText(l.Text, l.X, l.Y, l.Width, l.Height)).ToList();

    /// <summary>A coarse brightness signature of a region, to read it only when it changed and settled.</summary>
    public static byte[] Signature(Frame frame, (int X, int Y, int Width, int Height) region)
    {
        var (x0, y0, w, h) = region;
        const int cols = 32, rows = 24;
        var sig = new byte[cols * rows];
        for (int r = 0; r < rows; r++)
            for (int c = 0; c < cols; c++)
            {
                int x = x0 + c * w / cols + w / cols / 2, y = y0 + r * h / rows + h / rows / 2, i = (y * frame.Width + x) * 4;
                sig[r * cols + c] = (byte)((frame.Bgra[i] + frame.Bgra[i + 1] * 2 + frame.Bgra[i + 2]) >> 2);
            }
        return sig;
    }
}
