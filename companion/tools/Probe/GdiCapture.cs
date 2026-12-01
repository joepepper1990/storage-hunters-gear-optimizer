using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace Probe;

/// <summary>The oldest method: copy the window's area from the screen. A fallback and a baseline to compare against.</summary>
internal sealed class GdiCapture(IntPtr hwnd) : ICapture
{
    private readonly FrameBuffer _buffer = new();
    public string Name => "Screen copy (GDI BitBlt)";
    public int TakeArrivedCount() => -1;

    public Frame? Grab()
    {
        if (!Native.GetClientRect(hwnd, out var rect) || rect.Width <= 0 || rect.Height <= 0) return null;
        var origin = new Native.POINT();
        Native.ClientToScreen(hwnd, ref origin);
        using var bitmap = new Bitmap(rect.Width, rect.Height, PixelFormat.Format32bppRgb);
        using (var g = Graphics.FromImage(bitmap))
        {
            var screen = Native.GetDC(IntPtr.Zero);
            var dest = g.GetHdc();
            try { Native.BitBlt(dest, 0, 0, rect.Width, rect.Height, screen, origin.X, origin.Y, Native.SRCCOPY); }
            finally { g.ReleaseHdc(dest); Native.ReleaseDC(IntPtr.Zero, screen); }
        }
        var data = bitmap.LockBits(new Rectangle(0, 0, rect.Width, rect.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            var bytes = _buffer.For(rect.Width * rect.Height * 4);
            for (int y = 0; y < rect.Height; y++) Marshal.Copy(data.Scan0 + y * data.Stride, bytes, y * rect.Width * 4, rect.Width * 4);
            return new Frame(rect.Width, rect.Height, bytes);
        }
        finally { bitmap.UnlockBits(data); }
    }

    public void Dispose() { }
}
