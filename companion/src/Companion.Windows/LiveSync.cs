using Companion.Core;
using Probe;

namespace Companion.Windows;

/// <summary>
/// The background loop: watches the Roblox window with Windows Graphics Capture, reads the Item
/// History panel whenever it changes and settles, adds what it reads to the log, and delivers new
/// proposals to the phone a few seconds after the last new entry. It only looks at the screen.
/// All shared-core work happens on this one thread (the engine is not thread-safe).
/// </summary>
internal sealed class LiveSync(HistoryTracker tracker, Func<Task<ProposalDelivery?>> delivery, Action<string> status, Action<string> counts)
{
    private static readonly TimeSpan Interval = TimeSpan.FromMilliseconds(400), DeliverAfter = TimeSpan.FromSeconds(4);

    public async Task RunAsync(CancellationToken stop)
    {
        var ocr = WindowsOcr.TryCreate() ?? throw new InvalidOperationException("Windows text recognition is not available on this PC.");
        DateTime? pendingSince = null;
        while (!stop.IsCancellationRequested)
        {
            var window = GameWindow.Find(null);
            if (window is null) { status("Waiting for Roblox…"); await Delay(TimeSpan.FromSeconds(2), stop); continue; }
            using var capture = new WgcCapture(window.Handle, wholeMonitor: false);
            status("Watching Roblox. Open Item History (Settings → Item History) and page through it.");
            byte[]? lastRead = null, previous = null;
            while (!stop.IsCancellationRequested && !window.IsMinimised && GameWindow.Find(null)?.Handle == window.Handle)
            {
                var frame = capture.Grab();
                if (frame is not null)
                {
                    var sig = HistoryScreen.Signature(frame);
                    bool changed = lastRead is null || Frame.Difference(sig, lastRead) > 0.04;
                    bool settled = previous is not null && Frame.Difference(sig, previous) < 0.01;
                    previous = sig;
                    if (changed && settled)
                    {
                        lastRead = sig;
                        var update = tracker.Add(HistoryScreen.Read(frame, ocr));
                        if (update is not null)
                        {
                            counts($"Item History: {update.Entries} actions logged · page {update.Page} of {update.Pages}" + (update.Review > 0 ? $" · {update.Review} unclear rows skipped" : ""));
                            if (update.Added > 0) pendingSince = DateTime.UtcNow;
                        }
                    }
                }
                if (pendingSince is not null && DateTime.UtcNow - pendingSince > DeliverAfter)
                {
                    pendingSince = null;
                    await DeliverAsync();
                }
                await Delay(Interval, stop);
            }
        }
        status("Stopped.");

        async Task DeliverAsync()
        {
            var d = await delivery();
            if (d is null) { status("Not signed in: changes are kept and sent once you sign in."); return; }
            try
            {
                var result = await d.DeliverAsync(tracker.LogJson, stop);
                status(result switch
                {
                    DeliveryResult.Delivered => $"{DateTime.Now:HH:mm} Sent new changes to your phone for review.",
                    DeliveryResult.NothingNew => $"{DateTime.Now:HH:mm} Nothing new for your phone.",
                    DeliveryResult.NoCloudCopy => "Your phone has not synced to the cloud yet: open the app there once.",
                    DeliveryResult.NewerSchema => "The website is newer than this companion: restart it to update.",
                    _ => "The cloud copy kept changing; will try again with the next change."
                });
            }
            catch (Exception e) when (e is HttpRequestException or CloudException or TaskCanceledException) { status("Offline: changes are kept and sent later. " + e.Message); pendingSince = DateTime.UtcNow; }
        }
    }

    private static async Task Delay(TimeSpan t, CancellationToken stop) { try { await Task.Delay(t, stop); } catch (TaskCanceledException) { } }
}
