using Companion.Core;
using Probe;

namespace Companion.Windows;

public sealed record SyncStatus(string Text, bool Important = false);

/// <summary>
/// The background loop. Whenever Roblox is open it watches the window with Windows Graphics
/// Capture and reads two small regions when they change and settle: the Item History panel and
/// the bottom-right toast corner (named sales). New entries go to the log, and new proposals are
/// delivered to the phone a few seconds after the last new entry. It only looks at the screen.
/// All shared-core work happens on this one thread (the engine is not thread-safe).
/// </summary>
internal sealed class LiveSync(SharedCore core, HistoryTracker tracker, Func<Task<ProposalDelivery?>> delivery, Action<SyncStatus> status, Action<string> counts)
{
    private static readonly TimeSpan Interval = TimeSpan.FromMilliseconds(400), DeliverAfter = TimeSpan.FromSeconds(4), WholeFrameEvery = TimeSpan.FromSeconds(1.5);
    public static readonly TimeSpan CatchUpEvery = TimeSpan.FromHours(20);

    public volatile bool Paused;

    public async Task RunAsync(CancellationToken stop)
    {
        var ocr = WindowsOcr.TryCreate() ?? throw new InvalidOperationException("Windows text recognition is not available on this PC.");
        DateTime? pendingSince = null;
        bool remindedThisSession = false;
        while (!stop.IsCancellationRequested)
        {
            if (Paused) { status(new("Paused.")); await Delay(TimeSpan.FromSeconds(1), stop); continue; }
            var window = GameWindow.Find(null);
            if (window is null) { status(new("Waiting for Roblox… (watching starts by itself)")); await Delay(TimeSpan.FromSeconds(3), stop); continue; }
            using var capture = new WgcCapture(window.Handle, wholeMonitor: false);
            status(new("Watching Roblox."));
            if (!remindedThisSession && (tracker.LastCaughtUp is not { } last || DateTimeOffset.UtcNow - last > CatchUpEvery))
            {
                remindedThisSession = true;
                status(new("Time for a quick catch-up: open Item History (Settings → Item History) and tap Next until I say you're caught up.", Important: true));
                if (await delivery() is { } d)
                    await d.TellOwnerAsync("Quick Item History catch-up", "The game keeps about a day of actions. Open Settings → Item History in game and tap Next until the Ally says you're caught up.", "ally-catch-up", stop);
            }
            byte[]? historyRead = null, historyPrev = null, toastRead = null, toastPrev = null, wholeRead = null, wholePrev = null;
            var lastWhole = DateTime.MinValue;
            while (!stop.IsCancellationRequested && !Paused && !window.IsMinimised && GameWindow.Find(null)?.Handle == window.Handle)
            {
                var frame = capture.Grab();
                if (frame is not null)
                {
                    if (Ready(HistoryScreen.Signature(frame, ItemHistoryRegion.For(frame.Width, frame.Height)), ref historyRead, ref historyPrev, 0.04))
                    {
                        var update = tracker.Add(HistoryScreen.Read(frame, ocr, ItemHistoryRegion.For(frame.Width, frame.Height)));
                        if (update is not null)
                        {
                            counts($"Item History: {update.Entries} actions logged · page {update.Page} of {update.Pages}" + (update.Review > 0 ? $" · {update.Review} unclear rows skipped" : ""));
                            if (update.Added > 0) pendingSince = DateTime.UtcNow;
                            if (update.CaughtUp) status(new("You're caught up: everything on this page was already logged. You can close Item History.", Important: true));
                        }
                    }
                    // Item labels and detail panels can be anywhere: read the whole frame once it settles, at most every 1.5 s.
                    if (DateTime.UtcNow - lastWhole > WholeFrameEvery && Ready(frame.Thumbnail(), ref wholeRead, ref wholePrev, 0.05))
                    {
                        lastWhole = DateTime.UtcNow;
                        var found = tracker.AddScreenItems(ItemScreens.Read(frame, ocr, core), DateTimeOffset.UtcNow);
                        if (found > 0)
                        {
                            pendingSince = DateTime.UtcNow;
                            status(new($"{DateTime.Now:HH:mm} Read {(found == 1 ? "an item" : $"{found} items")} on screen; sending to your phone.", Important: true));
                        }
                    }
                    if (Ready(HistoryScreen.Signature(frame, ItemHistoryRegion.Toasts(frame.Width, frame.Height)), ref toastRead, ref toastPrev, 0.06))
                    {
                        if (tracker.AddToasts(HistoryScreen.Read(frame, ocr, ItemHistoryRegion.Toasts(frame.Width, frame.Height)), DateTimeOffset.UtcNow) > 0)
                        {
                            pendingSince = DateTime.UtcNow;
                            counts($"Item History: {tracker.Entries} actions logged · sale seen while playing");
                        }
                    }
                }
                if (pendingSince is not null && DateTime.UtcNow - pendingSince > DeliverAfter)
                {
                    pendingSince = null;
                    if (!await DeliverAsync()) pendingSince = DateTime.UtcNow + TimeSpan.FromSeconds(30);
                }
                await Delay(Interval, stop);
            }
        }
        status(new("Stopped."));

        async Task<bool> DeliverAsync()
        {
            var d = await delivery();
            if (d is null) { status(new("Not signed in: changes are kept and sent once you sign in.", Important: true)); return true; }
            try
            {
                var result = await d.DeliverAsync(tracker.LogJson, tracker.ItemsJson, stop);
                await d.RecordResearchAsync(tracker.LogJson, tracker.ItemsJson, stop);
                status(result switch
                {
                    DeliveryResult.Delivered => new($"{DateTime.Now:HH:mm} Updated your inventory; anything unsure is on your phone to check.", Important: true),
                    DeliveryResult.NothingNew => new($"{DateTime.Now:HH:mm} Watching Roblox. Nothing new for your phone."),
                    DeliveryResult.NoCloudCopy => new("Your phone has not synced to the cloud yet: open the app there once.", Important: true),
                    DeliveryResult.NewerSchema => new("The website is newer than this companion: download the latest companion.", Important: true),
                    _ => new("The cloud copy kept changing; will try again shortly.")
                });
                return result != DeliveryResult.KeptChanging;
            }
            catch (Exception e) when (e is HttpRequestException or CloudException or TaskCanceledException)
            {
                status(new("Offline: changes are kept and sent later. " + e.Message));
                return false;
            }
        }
    }

    /// <summary>True once when a region has changed since it was last read and then held still for a frame.</summary>
    private static bool Ready(byte[] sig, ref byte[]? lastRead, ref byte[]? previous, double changeThreshold)
    {
        bool changed = lastRead is null || Frame.Difference(sig, lastRead) > changeThreshold;
        bool settled = previous is not null && Frame.Difference(sig, previous) < 0.01;
        previous = sig;
        if (!(changed && settled)) return false;
        lastRead = sig;
        return true;
    }

    private static async Task Delay(TimeSpan t, CancellationToken stop) { try { await Task.Delay(t, stop); } catch (TaskCanceledException) { } }
}
