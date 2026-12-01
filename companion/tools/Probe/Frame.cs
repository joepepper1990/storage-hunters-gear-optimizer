using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace Probe;

/// <summary>One captured frame in memory: BGRA pixels, top-down.</summary>
internal sealed class Frame(int width, int height, byte[] bgra)
{
    public int Width { get; } = width;
    public int Height { get; } = height;
    public byte[] Bgra { get; } = bgra;

    /// <summary>A 32x18 brightness thumbnail, used to tell whether the screen meaningfully changed.</summary>
    public byte[] Thumbnail(int tw = 32, int th = 18)
    {
        var t = new byte[tw * th];
        for (int ty = 0; ty < th; ty++)
            for (int tx = 0; tx < tw; tx++)
            {
                int x0 = tx * Width / tw, x1 = Math.Max(x0 + 1, (tx + 1) * Width / tw), y0 = ty * Height / th, y1 = Math.Max(y0 + 1, (ty + 1) * Height / th);
                long sum = 0; int n = 0;
                for (int y = y0; y < y1; y += 4)
                    for (int x = x0; x < x1; x += 4) { int i = (y * Width + x) * 4; sum += (Bgra[i] + Bgra[i + 1] * 2 + Bgra[i + 2]) >> 2; n++; }
                t[ty * tw + tx] = (byte)(sum / Math.Max(1, n));
            }
        return t;
    }

    /// <summary>Share of thumbnail cells whose brightness differs noticeably (0..1).</summary>
    public static double Difference(byte[] a, byte[] b)
    {
        if (a.Length != b.Length) return 1;
        int changed = 0;
        for (int i = 0; i < a.Length; i++) if (Math.Abs(a[i] - b[i]) > 12) changed++;
        return changed / (double)a.Length;
    }

    public bool IsBlank()
    {
        int first = Bgra[0] | Bgra[1] << 8 | Bgra[2] << 16;
        for (int i = 0; i < Bgra.Length; i += 4 * 997) if ((Bgra[i] | Bgra[i + 1] << 8 | Bgra[i + 2] << 16) != first) return false;
        return true;
    }

    public void SavePng(string path)
    {
        using var bitmap = new Bitmap(Width, Height, PixelFormat.Format32bppRgb);
        var data = bitmap.LockBits(new Rectangle(0, 0, Width, Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
        try { for (int y = 0; y < Height; y++) Marshal.Copy(Bgra, y * Width * 4, data.Scan0 + y * data.Stride, Width * 4); }
        finally { bitmap.UnlockBits(data); }
        bitmap.Save(path, ImageFormat.Png);
    }
}

/// <summary>
/// One reusable pixel buffer per capture method. A 1080p frame is 8 MB; allocating a new one
/// per grab filled the large-object heap (run 1 peaked at 1.7 GB). Each grab overwrites the
/// previous frame's pixels, so a Frame is only valid until the next Grab on the same capture.
/// </summary>
internal sealed class FrameBuffer
{
    private byte[]? _bytes;
    public byte[] For(int length) => _bytes is { } b && b.Length == length ? b : _bytes = new byte[length];
}

/// <summary>A way of capturing the game window. Each is measured the same way.</summary>
internal interface ICapture : IDisposable
{
    string Name { get; }
    /// <summary>The newest frame, or null if none is available yet.</summary>
    Frame? Grab();
    /// <summary>Frames the system has offered since the last call (a stand-in for game FPS), or -1 if not known.</summary>
    int TakeArrivedCount();
}
