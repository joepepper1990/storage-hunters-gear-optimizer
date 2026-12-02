using System.Text.Json;
using System.Text.Json.Nodes;
using Companion.Core;
using Probe;

namespace Companion.Windows;

/// <summary>
/// Reads accessories on item labels (auction pickups, placed items) and Gavels in inventory detail
/// panels from one whole frame. Line colours and star counts are measured from the pixels; the
/// website's own reader (shared core) does the rest. Returns a JSON array of items, empty when none.
/// </summary>
internal static class ItemScreens
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = null };

    /// <param name="scale">Game window height / 1080 (layout is measured at 1920×1080); 1 for recorded crops.</param>
    public static string Read(Frame frame, WindowsOcr ocr, SharedCore core, double? scale = null) => Read(frame, ocr.Read(frame).Lines, core, scale ?? frame.Height / 1080.0);

    public static string Read(Frame frame, IReadOnlyList<OcrLine> lines, SharedCore core, double scale)
    {
        var items = new JsonArray();
        // Every item screen has percentage stat lines or a condition line; most game frames have neither.
        if (!lines.Any(l => l.Text.StartsWith("Condition", StringComparison.Ordinal) || l.Text.Contains('%'))) return items.ToJsonString();
        var coloured = JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height,
            Color = Pixels.LineColour(frame.Bgra, frame.Width, frame.Height, l.X, l.Y, l.Width, l.Height) }), Json);
        foreach (var item in JsonNode.Parse(core.Call("readItemLabels", coloured))!.AsArray()) items.Add(item!.DeepClone());
        foreach (var item in JsonNode.Parse(core.Call("readTooltips", coloured))!.AsArray()) items.Add(item!.DeepClone());
        // A detail panel's condition line is large text (labels use small text).
        var panel = lines.FirstOrDefault(l => l.Text.StartsWith("Condition", StringComparison.Ordinal) && l.Height >= 20 * scale);
        if (panel is not null)
        {
            var stars = Pixels.DetailPanelStars(frame.Bgra, frame.Width, frame.Height, panel.X, panel.Y, scale);
            if (stars >= 0)
            {
                var read = JsonNode.Parse(core.Call("readDetailPanel", JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }), Json), stars.ToString()));
                if (read is not null) items.Add(read.DeepClone());
            }
        }
        return items.ToJsonString();
    }
}
