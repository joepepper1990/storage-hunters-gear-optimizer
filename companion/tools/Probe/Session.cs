using System.Diagnostics;
using System.IO.Compression;
using System.Text.Json;

namespace Probe;

/// <summary>
/// One diagnostic run: measures each capture method, then watches the game window and keeps
/// a frame only when the screen has changed and settled. Frames are saved because this is an
/// explicit, one-off diagnostic run; the limits below stop it growing.
/// </summary>
internal sealed class Session(GameWindow window, string folder, Action<string> status)
{
    public const int MaxFrames = 1000;
    public const long MaxBytes = 1536L * 1024 * 1024;
    public static readonly TimeSpan MaxDuration = TimeSpan.FromMinutes(45);
    private static readonly TimeSpan WarnBefore = TimeSpan.FromMinutes(5);

    private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };
    private readonly Dictionary<string, object?> _report = new();
    private readonly List<object> _samples = [];
    private readonly List<string> _log = [];
    private readonly Process _self = Process.GetCurrentProcess();

    public int SavedFrames { get; private set; }
    /// <summary>Frame rates Joe reads from Roblox's own counter (Shift+F5), typed into the probe window.</summary>
    public volatile string? FpsProbeOff, FpsProbeOn;
    public string? ZipPath { get; private set; }

    private void Log(string message) { lock (_log) _log.Add($"{DateTime.Now:HH:mm:ss.fff} {message}"); }

    public void Run(CancellationToken stop)
    {
        Directory.CreateDirectory(Path.Combine(folder, "frames"));
        _report["probeVersion"] = typeof(Session).Assembly.GetName().Version?.ToString();
        _report["started"] = DateTimeOffset.Now.ToString("o");
        _report["os"] = Environment.OSVersion.VersionString;
        _report["machine"] = new { processors = Environment.ProcessorCount, is64Bit = Environment.Is64BitOperatingSystem };
        _report["window"] = window.Describe();
        // The probe must never compete with the game for the CPU.
        try { _self.PriorityClass = ProcessPriorityClass.BelowNormal; } catch (Exception e) { Log("Priority not changed: " + e.Message); }
        _report["probePriority"] = SafePriority();

        var ocr = WindowsOcr.TryCreate();
        _report["windowsOcrLanguage"] = ocr?.Language ?? "not available";

        status("Measuring capture methods (about 40 seconds). Stay in the game.");
        var benchmarks = new List<object>();
        ICapture? chosen = null;
        foreach (var make in new Func<ICapture>[] {
            () => new WgcCapture(window.Handle, wholeMonitor: false),
            () => new WgcCapture(window.Handle, wholeMonitor: true),
            () => new DuplicationCapture(window.Handle),
            () => new GdiCapture(window.Handle) })
        {
            if (stop.IsCancellationRequested) break;
            ICapture? capture = null;
            try
            {
                capture = make();
                var result = Benchmark(capture, ocr, stop);
                benchmarks.Add(result.Report);
                Log($"{capture.Name}: usable={result.Usable}");
                if (result.Usable && chosen is null) { chosen = capture; capture = null; }
            }
            catch (Exception e)
            {
                benchmarks.Add(new { method = capture?.Name ?? make.Method.Name, failed = e.GetType().Name + ": " + e.Message });
                Log("Capture method failed: " + e);
            }
            finally { capture?.Dispose(); }
        }
        _report["captureBenchmarks"] = benchmarks;
        _report["recordingMethod"] = chosen?.Name ?? "none worked";

        if (chosen is not null)
        {
            using (chosen) Record(chosen, ocr, stop);
        }
        else status("No capture method worked. The report will say why.");

        _report["finished"] = DateTimeOffset.Now.ToString("o");
        _report["savedFrames"] = SavedFrames;
        _report["samples"] = _samples;
        _report["robloxFps"] = new { probeOff = FpsProbeOff, probeOn = FpsProbeOn, source = "typed by the player from Roblox's Shift+F5 counter" };
        File.WriteAllText(Path.Combine(folder, "report.json"), JsonSerializer.Serialize(_report, Json));
        lock (_log) File.WriteAllLines(Path.Combine(folder, "log.txt"), _log);

        status("Packing the results…");
        ZipPath = folder.TrimEnd(Path.DirectorySeparatorChar) + ".zip";
        if (File.Exists(ZipPath)) File.Delete(ZipPath);
        ZipFile.CreateFromDirectory(folder, ZipPath, CompressionLevel.Fastest, includeBaseDirectory: false);
        Directory.Delete(folder, recursive: true);
    }

    private string SafePriority() { try { _self.Refresh(); return _self.PriorityClass.ToString(); } catch { return "unknown"; } }

    private double CpuPercent(TimeSpan cpuBefore, TimeSpan elapsed)
    {
        _self.Refresh();
        return (_self.TotalProcessorTime - cpuBefore).TotalMilliseconds / (elapsed.TotalMilliseconds * Environment.ProcessorCount) * 100;
    }

    private (object Report, bool Usable) Benchmark(ICapture capture, WindowsOcr? ocr, CancellationToken stop)
    {
        // 1. Listen only: how often the system offers a new frame while we copy nothing.
        Thread.Sleep(500); capture.TakeArrivedCount();
        var listen = Stopwatch.StartNew();
        while (listen.Elapsed < TimeSpan.FromSeconds(3) && !stop.IsCancellationRequested) Thread.Sleep(50);
        int listened = capture.TakeArrivedCount();
        double listenFps = listened < 0 ? -1 : listened / listen.Elapsed.TotalSeconds;

        // 2. Copy 10 frames a second, as the companion would while an item is on screen.
        _self.Refresh(); var cpu0 = _self.TotalProcessorTime;
        var times = new List<double>(); int blank = 0, empty = 0; Frame? last = null;
        var run = Stopwatch.StartNew();
        while (run.Elapsed < TimeSpan.FromSeconds(5) && !stop.IsCancellationRequested)
        {
            var t = Stopwatch.StartNew();
            var frame = capture.Grab();
            if (frame is null) empty++; else { times.Add(t.Elapsed.TotalMilliseconds); if (frame.IsBlank()) blank++; last = frame; }
            Thread.Sleep(Math.Max(1, 100 - (int)t.ElapsedMilliseconds));
        }
        double cpu = CpuPercent(cpu0, run.Elapsed);
        int grabbed = capture.TakeArrivedCount();
        double grabFps = grabbed < 0 ? -1 : grabbed / run.Elapsed.TotalSeconds;
        times.Sort();

        OcrResult? read = null;
        if (last is not null && ocr is not null) { try { read = ocr.Read(last); } catch (Exception e) { Log("OCR failed: " + e.Message); } }
        bool usable = times.Count >= 10 && blank < times.Count / 2;
        return (new
        {
            method = capture.Name,
            notes = (capture as WgcCapture)?.Notes,
            frameWidth = last?.Width, frameHeight = last?.Height,
            framesCopied = times.Count, emptyGrabs = empty, blankFrames = blank,
            copyMsAverage = times.Count > 0 ? Math.Round(times.Average(), 2) : (double?)null,
            copyMsP95 = times.Count > 0 ? Math.Round(times[(int)(times.Count * 0.95)], 2) : (double?)null,
            gameFramesPerSecondListening = Math.Round(listenFps, 1),
            gameFramesPerSecondWhileCopying = Math.Round(grabFps, 1),
            probeCpuPercentWhileCopying = Math.Round(cpu, 2),
            fullFrameOcrMs = read is null ? (double?)null : Math.Round(read.Milliseconds, 1),
            fullFrameOcrLines = read?.Lines.Count,
            usable
        }, usable);
    }

    private void Record(ICapture capture, WindowsOcr? ocr, CancellationToken stop)
    {
        var framesFile = Path.Combine(folder, "frames.jsonl");
        using var index = new StreamWriter(framesFile);
        var clock = Stopwatch.StartNew();
        byte[]? lastSaved = null, previous = null;
        long bytes = 0; int grabs = 0, skippedUnsettled = 0;
        _self.Refresh(); var cpu0 = _self.TotalProcessorTime; var sampleClock = Stopwatch.StartNew();
        capture.TakeArrivedCount();

        bool warned = false;
        while (!stop.IsCancellationRequested && clock.Elapsed < MaxDuration && SavedFrames < MaxFrames && bytes < MaxBytes)
        {
            if (!warned && (clock.Elapsed > MaxDuration - WarnBefore || SavedFrames > MaxFrames - 50 || bytes > MaxBytes * 9 / 10))
            {
                warned = true; System.Media.SystemSounds.Exclamation.Play();
                Log("Warned: about five minutes (or 10% of the space) left.");
            }
            if (window.IsMinimised) { Thread.Sleep(500); continue; }
            var t = Stopwatch.StartNew();
            Frame? frame = null;
            try { frame = capture.Grab(); } catch (Exception e) { Log("Grab failed: " + e.Message); }
            if (frame is not null)
            {
                grabs++;
                var thumb = frame.Thumbnail();
                double sinceSaved = lastSaved is null ? 1 : Frame.Difference(thumb, lastSaved);
                double sincePrevious = previous is null ? 1 : Frame.Difference(thumb, previous);
                previous = thumb;
                // Keep a frame when the screen differs from the last kept one and has stopped moving.
                if (sinceSaved > 0.06)
                {
                    if (sincePrevious < 0.02)
                    {
                        string name = $"f{SavedFrames:D4}.png", path = Path.Combine(folder, "frames", name);
                        var save = Stopwatch.StartNew();
                        frame.SavePng(path);
                        double saveMs = save.Elapsed.TotalMilliseconds;
                        bytes += new FileInfo(path).Length;
                        OcrResult? read = null;
                        if (ocr is not null) { try { read = ocr.Read(frame); } catch (Exception e) { Log("OCR failed: " + e.Message); } }
                        var small = read is null || ocr is null ? null : ReadSmallText(frame, read, ocr);
                        index.WriteLine(JsonSerializer.Serialize(new
                        {
                            file = name, seconds = Math.Round(clock.Elapsed.TotalSeconds, 2), frame.Width, frame.Height,
                            changedFromLastKept = Math.Round(sinceSaved, 3), grabMs = Math.Round(t.Elapsed.TotalMilliseconds - saveMs, 1),
                            ocrMs = read is null ? (double?)null : Math.Round(read.Milliseconds, 1),
                            lines = read?.Lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }),
                            small
                        }));
                        index.Flush();
                        lastSaved = thumb; SavedFrames++;
                        status($"Recording: {SavedFrames} screens kept · {clock.Elapsed:mm\\:ss} of {MaxDuration:mm\\:ss}");
                    }
                    else skippedUnsettled++;
                }
            }
            if (sampleClock.Elapsed > TimeSpan.FromSeconds(5))
            {
                int arrived = capture.TakeArrivedCount();
                _samples.Add(new
                {
                    seconds = Math.Round(clock.Elapsed.TotalSeconds),
                    probeCpuPercent = Math.Round(CpuPercent(cpu0, sampleClock.Elapsed), 2),
                    probeMemoryMb = _self.WorkingSet64 / 1048576,
                    probePrivateMb = _self.PrivateMemorySize64 / 1048576,
                    managedHeapMb = GC.GetTotalMemory(false) / 1048576,
                    gameFramesPerSecond = arrived < 0 ? -1 : Math.Round(arrived / sampleClock.Elapsed.TotalSeconds, 1),
                    gameInForeground = window.IsForeground, grabs, keptFrames = SavedFrames, skippedUnsettled
                });
                _self.Refresh(); cpu0 = _self.TotalProcessorTime; sampleClock.Restart(); grabs = 0;
            }
            Thread.Sleep(Math.Max(1, 150 - (int)t.ElapsedMilliseconds));
        }
        _report["recordingSeconds"] = Math.Round(clock.Elapsed.TotalSeconds);
        _report["recordingStoppedBecause"] = stop.IsCancellationRequested ? "stopped by user" : SavedFrames >= MaxFrames ? "frame limit" : bytes >= MaxBytes ? "size limit" : "time limit";
        _report["recordingBytes"] = bytes;
        System.Media.SystemSounds.Asterisk.Play();
    }

    /// <summary>Re-reads the small-text regions enlarged 2x and 3x, to compare with the 1x read.</summary>
    private object? ReadSmallText(Frame frame, OcrResult read, WindowsOcr ocr)
    {
        try
        {
            return SmallText.Regions(read.Lines).Select(r =>
            {
                var x2 = ocr.ReadRegion(frame, r, 2);
                var x3 = ocr.ReadRegion(frame, r, 3);
                return new
                {
                    r.X, r.Y, r.Width, r.Height,
                    x2Ms = Math.Round(x2.Milliseconds, 1), x2 = x2.Lines.Select(l => new { l.Text, l.X, l.Y, l.Height }),
                    x3Ms = Math.Round(x3.Milliseconds, 1), x3 = x3.Lines.Select(l => new { l.Text, l.X, l.Y, l.Height })
                };
            }).ToList();
        }
        catch (Exception e) { Log("Small-text read failed: " + e.Message); return null; }
    }
}
