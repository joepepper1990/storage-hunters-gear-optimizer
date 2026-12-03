using System.Text.Json;
using System.Text.Json.Nodes;

namespace Companion.Core;

/// <summary>One OCR line in frame coordinates, as the shared core reads it.</summary>
public sealed record OcrText(string Text, int X, int Y, int Width, int Height);

/// <summary>Where the Item History panel sits, relative to the game window (measured at 1920×1080).</summary>
public static class ItemHistoryRegion
{
    public static (int X, int Y, int Width, int Height) For(int width, int height) =>
        ((int)(width * 560 / 1920.0), (int)(height * 280 / 1080.0), (int)(width * 800 / 1920.0), (int)(height * 680 / 1080.0));

    /// <summary>The bottom-right corner where toasts appear (sales, pickups), relative to the window.</summary>
    public static (int X, int Y, int Width, int Height) Toasts(int width, int height) =>
        ((int)(width * 1340 / 1920.0), (int)(height * 820 / 1080.0), (int)(width * 560 / 1920.0), (int)(height * 240 / 1080.0));

    /// <summary>True when the lines show an Item History page: its search box and its page counter.</summary>
    public static bool IsShown(IEnumerable<OcrText> lines)
    {
        bool search = false, page = false;
        foreach (var l in lines)
        {
            search |= l.Text.Contains("Search item or action", StringComparison.OrdinalIgnoreCase);
            page |= System.Text.RegularExpressions.Regex.IsMatch(l.Text, @"Page \d+ of \d+");
        }
        return search && page;
    }
}

/// <param name="CaughtUp">The page showed readable rows and every one was already logged: nothing older is new.</param>
public sealed record HistoryUpdate(int Added, int Review, int Entries, int? Page, int? Pages, bool CaughtUp);

/// <summary>
/// Keeps the companion's Item History log: every reading is merged through the shared core
/// (no double counting), and the log is saved so a restart loses nothing.
/// </summary>
public sealed class HistoryTracker
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = null };
    private readonly SharedCore _core;
    private readonly string? _file;
    public string LogJson { get; private set; }

    public HistoryTracker(SharedCore core, string? file = null)
    {
        _core = core; _file = file;
        LogJson = file is not null && File.Exists(file) ? File.ReadAllText(file) : "{\"entries\":{}}";
    }

    public int Entries => JsonNode.Parse(LogJson)!["entries"]!.AsObject().Count;

    /// <summary>When Item History last showed nothing new (the owner is caught up), or null if never.</summary>
    public DateTimeOffset? LastCaughtUp
    {
        get
        {
            var at = JsonNode.Parse(LogJson)!["caughtUpAt"]?.GetValue<string>();
            return at is null ? null : DateTimeOffset.Parse(at, System.Globalization.CultureInfo.InvariantCulture);
        }
    }

    /// <summary>Accessories and Gavels read from item labels and detail panels, as JSON (website ScreenItem plus key and seenAt).</summary>
    public string ItemsJson => JsonNode.Parse(LogJson)!["screenItems"]?.ToJsonString() ?? "[]";

    /// <summary>Adds items read on screen (core readItemLabels / readDetailPanel). Each key is kept once. Returns how many were new.</summary>
    public int AddScreenItems(string itemsJson, DateTimeOffset now)
    {
        var log = JsonNode.Parse(LogJson)!;
        var list = log["screenItems"]?.AsArray() ?? new JsonArray();
        var keys = list.Select(i => i!["key"]!.GetValue<string>()).ToHashSet();
        var added = 0; var changed = false;
        var addedNow = new HashSet<JsonNode>(ReferenceEqualityComparer.Instance);
        foreach (var item in JsonNode.Parse(itemsJson)!.AsArray())
        {
            var key = item?["key"]?.GetValue<string>();
            // The worn set's totals: only the latest reading matters, so a set worn again counts as new.
            if (item?["source"]?.GetValue<string>() == "totals" && key is not null)
            {
                var last = list.LastOrDefault(i => i!["source"]?.GetValue<string>() == "totals");
                if (last?["key"]?.GetValue<string>() == key) continue;
                foreach (var old in list.Where(i => i!["source"]?.GetValue<string>() == "totals").ToList()) list.Remove(old);
                keys.Remove(key);
            }
            // The main screen's context: kept only when the Luck total or the event changes, and not counted as an item read.
            var hud = item?["source"]?.GetValue<string>() == "hud";
            if (hud)
            {
                var last = list.LastOrDefault(i => i!["source"]?.GetValue<string>() == "hud");
                if (last is not null && last["luck"]?.ToJsonString() == item!["luck"]?.ToJsonString() && last["event"]?.ToJsonString() == item!["event"]?.ToJsonString()) continue;
            }
            // The Luck panel: kept only when it shows something the last reading did not (the panel scrolls, so a frame may show only some rows).
            var luckPanel = item?["source"]?.GetValue<string>() == "luck-panel";
            if (luckPanel)
            {
                var last = list.LastOrDefault(i => i!["source"]?.GetValue<string>() == "luck-panel");
                if (last is not null && Covers(last, item!)) continue;
            }
            // Where an item is (a grid cell, a placed Gavel): only its latest place matters, so a new place replaces the old.
            // Identical copies in one frame (both sides of the crate) are all kept: their keys carry the frame's counts.
            var identity = item?["identity"]?.GetValue<string>();
            var place = identity is not null && item?["source"]?.GetValue<string>() is "grid" or "placed";
            if (place && key is not null)
            {
                var same = list.Where(i => !addedNow.Contains(i!) && i!["identity"]?.GetValue<string>() == identity).ToList();
                if (same.Any(i => i!["key"]?.GetValue<string>() == key)) continue;
                foreach (var old in same) { list.Remove(old); keys.Remove(old!["key"]!.GetValue<string>()); }
            }
            if (key is null || !keys.Add(key)) continue;
            var copy = item!.DeepClone();
            copy["seenAt"] = now.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm'Z'");
            list.Add(copy); addedNow.Add(copy); changed = true;
            if (!hud && !place && !luckPanel) added++;
        }
        while (list.Count > 600) list.RemoveAt(0);
        if (!changed) return 0;
        if (list.Parent is null) log["screenItems"] = list;
        LogJson = log.ToJsonString(); Save();
        return added;
    }

    /// <summary>Whether an earlier Luck panel reading already holds everything a new one shows.</summary>
    private static bool Covers(JsonNode last, JsonNode next)
    {
        if (next["overall"] is not null && last["overall"]?.ToJsonString() != next["overall"]!.ToJsonString()) return false;
        var had = last["sources"]?.AsObject();
        return next["sources"]?.AsObject().All(kv => had is not null && had[kv.Key]?.ToJsonString() == kv.Value?.ToJsonString()) ?? true;
    }

    /// <summary>Named sales read from the toast region while playing. Returns how many were new.</summary>
    public int AddToasts(IReadOnlyList<OcrText> lines, DateTimeOffset now)
    {
        if (!lines.Any(l => l.Text.Contains("Sold", StringComparison.Ordinal))) return 0;
        var reading = _core.Call("readSaleToasts", JsonSerializer.Serialize(lines, Json), now.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm'Z'"));
        return Merge(reading).Added;
    }

    /// <summary>Reads one screen's OCR lines; null when the screen is not Item History.</summary>
    public HistoryUpdate? Add(IReadOnlyList<OcrText> lines)
    {
        if (!ItemHistoryRegion.IsShown(lines)) return null;
        var reading = _core.Call("readItemHistory", JsonSerializer.Serialize(lines, Json));
        var (added, review) = Merge(reading);
        var page = JsonNode.Parse(reading)!;
        var complete = page["entries"]!.AsArray().Count - review;
        var caughtUp = added == 0 && complete > 0 && Entries > complete;
        if (caughtUp)
        {
            var log = JsonNode.Parse(LogJson)!;
            log["caughtUpAt"] = DateTimeOffset.UtcNow.ToString("o");
            LogJson = log.ToJsonString(); Save();
        }
        return new HistoryUpdate(added, review, Entries, page["page"]?.GetValue<int>(), page["pages"]?.GetValue<int>(), caughtUp);
    }

    private (int Added, int Review) Merge(string reading)
    {
        var caughtUpAt = JsonNode.Parse(LogJson)!["caughtUpAt"]?.DeepClone();
        var merged = JsonNode.Parse(_core.Call("mergeHistory", LogJson, reading))!;
        var added = merged["added"]!.AsArray().Count;
        var log = merged["log"]!;
        if (caughtUpAt is not null) log["caughtUpAt"] = caughtUpAt;
        LogJson = log.ToJsonString();
        if (added > 0) Save();
        return (added, merged["review"]!.AsArray().Count);
    }

    private void Save()
    {
        if (_file is null) return;
        Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
        File.WriteAllText(_file + ".tmp", LogJson);
        File.Move(_file + ".tmp", _file, overwrite: true);
    }
}
