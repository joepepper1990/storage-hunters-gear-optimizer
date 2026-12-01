using System.Runtime.InteropServices;
using Vortice.Direct3D;
using Vortice.Direct3D11;
using Vortice.DXGI;

namespace Probe;

/// <summary>
/// Desktop Duplication (the method behind DXcam): copies the whole monitor the game is on.
/// Useful only when the game covers that monitor.
/// </summary>
internal sealed class DuplicationCapture : ICapture
{
    private readonly ID3D11Device _device;
    private readonly ID3D11DeviceContext _context;
    private readonly IDXGIOutputDuplication _duplication;
    private ID3D11Texture2D? _staging;
    private int _arrived;
    private readonly FrameBuffer _buffer = new();

    public string Name => "Desktop Duplication (monitor)";

    public DuplicationCapture(IntPtr hwnd)
    {
        var monitor = Native.MonitorFromWindow(hwnd, Native.MONITOR_DEFAULTTONEAREST);
        using var factory = DXGI.CreateDXGIFactory1<IDXGIFactory1>();
        for (uint a = 0; factory.EnumAdapters1(a, out var adapter).Success; a++)
        {
            using (adapter)
            {
                for (uint o = 0; adapter.EnumOutputs(o, out var output).Success; o++)
                {
                    using (output)
                    {
                        if (output.Description.Monitor != monitor) continue;
                        D3D11.D3D11CreateDevice(adapter, DriverType.Unknown, DeviceCreationFlags.BgraSupport, null!, out _device!, out _context!).CheckError();
                        using var output1 = output.QueryInterface<IDXGIOutput1>();
                        _duplication = output1.DuplicateOutput(_device);
                        return;
                    }
                }
            }
        }
        throw new InvalidOperationException("The game's monitor was not found for Desktop Duplication.");
    }

    public int TakeArrivedCount() => Interlocked.Exchange(ref _arrived, 0);

    public Frame? Grab()
    {
        var result = _duplication.AcquireNextFrame(0, out var info, out var resource);
        if (result.Failure || resource is null) return null; // Nothing new on screen since the last call.
        try
        {
            _arrived += Math.Max(1, (int)info.AccumulatedFrames);
            using var texture = resource.QueryInterface<ID3D11Texture2D>();
            var description = texture.Description;
            if (_staging is null || _staging.Description.Width != description.Width || _staging.Description.Height != description.Height)
            {
                _staging?.Dispose();
                description.Usage = ResourceUsage.Staging; description.BindFlags = BindFlags.None;
                description.CPUAccessFlags = CpuAccessFlags.Read; description.MiscFlags = ResourceOptionFlags.None;
                _staging = _device.CreateTexture2D(description);
            }
            _context.CopyResource(_staging, texture);
            var mapped = _context.Map(_staging, 0, MapMode.Read);
            try
            {
                int width = (int)description.Width, height = (int)description.Height;
                var bytes = _buffer.For(width * height * 4);
                for (int y = 0; y < height; y++) Marshal.Copy(mapped.DataPointer + y * (int)mapped.RowPitch, bytes, y * width * 4, width * 4);
                return new Frame(width, height, bytes);
            }
            finally { _context.Unmap(_staging, 0); }
        }
        finally { resource.Dispose(); _duplication.ReleaseFrame(); }
    }

    public void Dispose()
    {
        _staging?.Dispose();
        try { _duplication.Dispose(); } catch { }
        _context.Dispose();
        _device.Dispose();
    }
}
