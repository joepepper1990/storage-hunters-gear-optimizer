using System.Diagnostics;

namespace Probe;

/// <summary>The Roblox game window, found by its process name. Read-only.</summary>
internal sealed record GameWindow(IntPtr Handle, string Process, string Title, string Class)
{
    private static readonly string[] ProcessNames = ["RobloxPlayerBeta", "Windows10Universal", "RobloxPlayer"];

    public static GameWindow? Find(string? processOverride = null)
    {
        GameWindow? best = null; long bestArea = 0;
        Native.EnumWindows((hwnd, _) =>
        {
            if (!Native.IsWindowVisible(hwnd)) return true;
            Native.GetWindowThreadProcessId(hwnd, out var pid);
            string name;
            try { using var p = System.Diagnostics.Process.GetProcessById((int)pid); name = p.ProcessName; } catch { return true; }
            var wanted = processOverride is not null
                ? name.Equals(processOverride, StringComparison.OrdinalIgnoreCase)
                : ProcessNames.Any(n => name.Equals(n, StringComparison.OrdinalIgnoreCase)) &&
                  (name != "Windows10Universal" || Native.Title(hwnd).Contains("Roblox", StringComparison.OrdinalIgnoreCase));
            if (!wanted) return true;
            Native.GetClientRect(hwnd, out var rect);
            long area = (long)rect.Width * rect.Height;
            if (area > bestArea) { bestArea = area; best = new GameWindow(hwnd, name, Native.Title(hwnd), Native.ClassName(hwnd)); }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    public bool IsMinimised => Native.IsIconic(Handle);
    public bool IsForeground => Native.GetForegroundWindow() == Handle;

    public (int Width, int Height) ClientSize { get { Native.GetClientRect(Handle, out var r); return (r.Width, r.Height); } }

    public Dictionary<string, object?> Describe()
    {
        Native.GetClientRect(Handle, out var client);
        Native.GetWindowRect(Handle, out var window);
        var screen = Screen.FromHandle(Handle);
        var dpi = Native.GetDpiForWindow(Handle);
        return new()
        {
            ["process"] = Process, ["title"] = Title, ["class"] = Class,
            ["clientWidth"] = client.Width, ["clientHeight"] = client.Height,
            ["windowWidth"] = window.Width, ["windowHeight"] = window.Height,
            ["dpi"] = dpi, ["scalePercent"] = Math.Round(dpi / 96.0 * 100),
            ["monitor"] = screen.DeviceName, ["monitorWidth"] = screen.Bounds.Width, ["monitorHeight"] = screen.Bounds.Height,
            ["coversMonitor"] = window.Width >= screen.Bounds.Width && window.Height >= screen.Bounds.Height,
            ["foreground"] = IsForeground, ["minimised"] = IsMinimised
        };
    }
}
