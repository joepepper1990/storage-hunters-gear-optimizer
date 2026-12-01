using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;
using WinRT;

namespace Probe;

/// <summary>
/// Windows Graphics Capture: the supported way to capture one window (or a monitor). The
/// system hands over finished frames; nothing is read from the game's process.
/// </summary>
internal sealed class WgcCapture : ICapture
{
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IGraphicsCaptureItemInterop
    {
        IntPtr CreateForWindow([In] IntPtr window, [In] ref Guid iid);
        IntPtr CreateForMonitor([In] IntPtr monitor, [In] ref Guid iid);
    }

    [DllImport("d3d11.dll")]
    private static extern int D3D11CreateDevice(IntPtr adapter, int driverType, IntPtr software, uint flags, IntPtr featureLevels, uint featureLevelCount,
        uint sdkVersion, out IntPtr device, out int featureLevel, out IntPtr context);
    [DllImport("d3d11.dll")]
    private static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgiDevice, out IntPtr graphicsDevice);

    private static readonly Guid GraphicsCaptureItemIid = new("79C3F95B-31F7-4EC2-A464-632EF5D30760");
    private static readonly Guid DxgiDeviceIid = new("54ec77fa-1377-44e6-8c32-88fd5f44c84c");

    private readonly IDirect3DDevice _device;
    private readonly GraphicsCaptureItem _item;
    private readonly Direct3D11CaptureFramePool _pool;
    private readonly GraphicsCaptureSession _session;
    private readonly object _gate = new();
    private Direct3D11CaptureFrame? _latest;
    private int _arrived;
    private readonly FrameBuffer _buffer = new();

    public string Name { get; }
    public string Notes { get; private set; } = "";

    public WgcCapture(IntPtr hwnd, bool wholeMonitor)
    {
        Name = wholeMonitor ? "Windows Graphics Capture (monitor)" : "Windows Graphics Capture (window)";
        if (!GraphicsCaptureSession.IsSupported()) throw new NotSupportedException("Windows Graphics Capture is not supported on this system.");
        _device = CreateDevice();
        var interop = GraphicsCaptureItem.As<IGraphicsCaptureItemInterop>();
        var iid = GraphicsCaptureItemIid;
        var pointer = wholeMonitor
            ? interop.CreateForMonitor(Native.MonitorFromWindow(hwnd, Native.MONITOR_DEFAULTTONEAREST), ref iid)
            : interop.CreateForWindow(hwnd, ref iid);
        try { _item = MarshalInspectable<GraphicsCaptureItem>.FromAbi(pointer); } finally { Marshal.Release(pointer); }

        _pool = Direct3D11CaptureFramePool.CreateFreeThreaded(_device, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, _item.Size);
        _pool.FrameArrived += OnFrame;
        _session = _pool.CreateCaptureSession(_item);
        // Optional niceties; older Windows versions do not have them.
        try { _session.IsCursorCaptureEnabled = false; } catch { Notes += "cursor option unavailable; "; }
        try { _session.IsBorderRequired = false; } catch { Notes += "border cannot be hidden on this Windows version; "; }
        _session.StartCapture();
    }

    private static IDirect3DDevice CreateDevice()
    {
        const int hardware = 1, warp = 5; const uint bgraSupport = 0x20, sdk = 7;
        int hr = D3D11CreateDevice(IntPtr.Zero, hardware, IntPtr.Zero, bgraSupport, IntPtr.Zero, 0, sdk, out var device, out _, out var context);
        if (hr < 0) hr = D3D11CreateDevice(IntPtr.Zero, warp, IntPtr.Zero, bgraSupport, IntPtr.Zero, 0, sdk, out device, out _, out context);
        Marshal.ThrowExceptionForHR(hr);
        try
        {
            var iid = DxgiDeviceIid;
            Marshal.ThrowExceptionForHR(Marshal.QueryInterface(device, ref iid, out var dxgi));
            try
            {
                Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi, out var inspectable));
                try { return MarshalInterface<IDirect3DDevice>.FromAbi(inspectable); } finally { Marshal.Release(inspectable); }
            }
            finally { Marshal.Release(dxgi); }
        }
        finally { Marshal.Release(device); if (context != IntPtr.Zero) Marshal.Release(context); }
    }

    private void OnFrame(Direct3D11CaptureFramePool sender, object args)
    {
        var frame = sender.TryGetNextFrame();
        if (frame is null) return;
        Interlocked.Increment(ref _arrived);
        Direct3D11CaptureFrame? old;
        lock (_gate) { old = _latest; _latest = frame; }
        old?.Dispose(); // Only the newest frame is ever kept.
    }

    public int TakeArrivedCount() => Interlocked.Exchange(ref _arrived, 0);

    public Frame? Grab()
    {
        Direct3D11CaptureFrame? frame;
        lock (_gate) { frame = _latest; _latest = null; }
        if (frame is null) return null;
        using (frame)
        {
            using var bitmap = SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface, BitmapAlphaMode.Ignore).AsTask().GetAwaiter().GetResult();
            var bytes = _buffer.For(bitmap.PixelWidth * bitmap.PixelHeight * 4);
            bitmap.CopyToBuffer(bytes.AsBuffer());
            return new Frame(bitmap.PixelWidth, bitmap.PixelHeight, bytes);
        }
    }

    public void Dispose()
    {
        try { _pool.FrameArrived -= OnFrame; } catch { }
        try { _session.Dispose(); } catch { }
        try { _pool.Dispose(); } catch { }
        lock (_gate) { _latest?.Dispose(); _latest = null; }
        try { _device.Dispose(); } catch { }
    }
}
