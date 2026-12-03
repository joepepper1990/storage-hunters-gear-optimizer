using System.Text.Json;
using System.Text.Json.Nodes;
using Companion.Core;
using Probe;

namespace Companion.Windows;

/// <summary>
/// Reads accessories on item labels (auction pickups, placed items), Gavels and certificates in
/// inventory detail panels, Storage Crate and My Inventory grids, Gavels placed on the plot, the Luck panel, and the main screen's Luck total, clock and event banner from one whole frame. Line colours and star counts are measured from the pixels; the
/// website's own reader (shared core) does the rest. Returns a JSON array of items, empty when none.
/// </summary>
internal static class ItemScreens
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = null };

    /// <param name="scale">Game window height / 1080 (layout is measured at 1920×1080); 1 for recorded crops.</param>
    public static string Read(Frame frame, WindowsOcr ocr, SharedCore core, double? scale = null, DateTimeOffset? seenAt = null) => Read(frame, ocr.Read(frame).Lines, core, scale ?? frame.Height / 1080.0, seenAt);

    public static string Read(Frame frame, IReadOnlyList<OcrLine> lines, SharedCore core, double scale, DateTimeOffset? seenAt = null)
    {
        var items = new JsonArray();
        // Every item screen has percentage stat lines, a condition line or a winning bid; the main screen has its Luck total (a %) or an event banner.
        if (!lines.Any(l => l.Text.StartsWith("Condition", StringComparison.Ordinal) || l.Text.Contains('%') || l.Text.Contains("Winning bid", StringComparison.Ordinal)
            || l.Text.Contains("STARTED", StringComparison.OrdinalIgnoreCase) || l.Text is "Storage Crate" or "My Inventory")) return items.ToJsonString();
        var minute = (seenAt ?? DateTimeOffset.UtcNow).UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm'Z'");
        // The main screen: Luck total, game clock and event banner (research context).
        var hud = JsonNode.Parse(core.Call("readHud", JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }), Json), minute,
            ((int)Math.Round(1080 * scale)).ToString(System.Globalization.CultureInfo.InvariantCulture)));
        if (hud is not null) items.Add(hud.DeepClone());
        var coloured = JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height,
            Color = Pixels.LineColour(frame.Bgra, frame.Width, frame.Height, l.X, l.Y, l.Width, l.Height) }), Json);
        foreach (var item in JsonNode.Parse(core.Call("readItemLabels", coloured))!.AsArray()) items.Add(item!.DeepClone());
        foreach (var item in JsonNode.Parse(core.Call("readTooltips", coloured))!.AsArray()) items.Add(item!.DeepClone());
        // The authentication result ("-17% Bid Arrow Speed"); Item History later names the item and the certificate.
        if (lines.Any(l => l.Text.StartsWith("AUTHENTICATED", StringComparison.Ordinal)))
        {
            var plain = JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }), Json);
            var result = JsonNode.Parse(core.Call("readAuthResult", plain, (seenAt ?? DateTimeOffset.UtcNow).UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm'Z'")));
            if (result is not null) items.Add(result.DeepClone());
        }
        // AUCTION WON: the lot and winning bid (research; the items come from pickup labels and Item History).
        if (lines.Any(l => l.Text.Contains("Winning bid", StringComparison.Ordinal)))
        {
            var plain = JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }), Json);
            var won = JsonNode.Parse(core.Call("readAuctionWon", plain, (seenAt ?? DateTimeOffset.UtcNow).UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm'Z'")));
            if (won is not null) items.Add(won.DeepClone());
        }
        // The accessories tab's TOTAL BONUSES box: what the worn set adds up to.
        if (lines.Any(l => l.Text.Replace(" ", "").Equals("TOTALBONUSES", StringComparison.OrdinalIgnoreCase)))
        {
            var plain = JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }), Json);
            var totals = JsonNode.Parse(core.Call("readTotalBonuses", plain));
            if (totals is not null) items.Add(totals.DeepClone());
        }
        // The Luck panel: overall Luck and each source (research context).
        if (lines.Any(l => l.Text is "Luck Sources" or "Overall Luck"))
        {
            var plain = JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }), Json);
            var luck = JsonNode.Parse(core.Call("readLuckPanel", plain, minute));
            if (luck is not null) items.Add(luck.DeepClone());
        }
        // Storage Crate and My Inventory grids, and tooltips over Gavels placed on the plot: where items are kept.
        var gridScreen = lines.Any(l => l.Text is "Storage Crate" or "My Inventory");
        var placedGavels = lines.Any(l => l.Text.Contains("creases", StringComparison.Ordinal));
        if (gridScreen || placedGavels)
        {
            var plain = JsonSerializer.Serialize(lines.Select(l => new { l.Text, l.X, l.Y, l.Width, l.Height }), Json);
            if (gridScreen)
                foreach (var item in JsonNode.Parse(core.Call("readGrid", plain, ((int)Math.Round(1080 * scale)).ToString(System.Globalization.CultureInfo.InvariantCulture)))!.AsArray())
                    items.Add(item!.DeepClone());
            if (placedGavels)
                foreach (var item in JsonNode.Parse(core.Call("readPlacedGavels", plain))!.AsArray()) items.Add(item!.DeepClone());
        }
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
