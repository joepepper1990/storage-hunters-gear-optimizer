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

public sealed record HistoryUpdate(int Added, int Review, int Entries, int? Page, int? Pages);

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

    /// <summary>Reads one screen's OCR lines; null when the screen is not Item History.</summary>
    public HistoryUpdate? Add(IReadOnlyList<OcrText> lines)
    {
        if (!ItemHistoryRegion.IsShown(lines)) return null;
        var reading = _core.Call("readItemHistory", JsonSerializer.Serialize(lines, Json));
        var merged = JsonNode.Parse(_core.Call("mergeHistory", LogJson, reading))!;
        var added = merged["added"]!.AsArray().Count;
        LogJson = merged["log"]!.ToJsonString();
        if (added > 0 && _file is not null)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
            File.WriteAllText(_file + ".tmp", LogJson);
            File.Move(_file + ".tmp", _file, overwrite: true);
        }
        var page = JsonNode.Parse(reading)!;
        return new HistoryUpdate(added, merged["review"]!.AsArray().Count, Entries, page["page"]?.GetValue<int>(), page["pages"]?.GetValue<int>());
    }
}
