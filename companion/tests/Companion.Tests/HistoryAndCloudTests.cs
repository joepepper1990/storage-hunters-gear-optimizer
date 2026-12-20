using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Companion.Core;

namespace Companion.Tests;

/// <summary>Shared fixtures: the built bundle, the recorded inventory and the run-2 Item History OCR.</summary>
public static class Fixtures
{
    public static string Repo([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", "..", ".."));
    private static readonly Lazy<SharedCore> CoreValue = new(() => new SharedCore(File.ReadAllText(Path.Combine(Repo(), "dist", "companion-core.js"))));
    public static SharedCore Core => CoreValue.Value;
    public static string Data => JsonNode.Parse(File.ReadAllText(Path.Combine(Repo(), "companion", "fixtures", "core-parity.json")))!["data"]!.GetValue<string>();

    public static IEnumerable<(string Frame, List<OcrText> Lines)> HistoryFrames()
    {
        var root = JsonNode.Parse(File.ReadAllText(Path.Combine(Repo(), "src", "test", "itemHistoryReads.json")))!;
        foreach (var f in root["frames"]!.AsArray())
            yield return (f!["frame"]!.GetValue<string>(), f["lines"]!.AsArray().Select(l => new OcrText(
                l!["Text"]!.GetValue<string>(), l["X"]!.GetValue<int>(), l["Y"]!.GetValue<int>(), l["Width"]!.GetValue<int>(), l["Height"]!.GetValue<int>())).ToList());
    }
}

public class HistoryTrackerTests
{
    [Fact]
    public void Reads_every_recorded_Item_History_page_once_and_keeps_the_log_across_restarts()
    {
        var file = Path.Combine(Path.GetTempPath(), $"sh-history-{Guid.NewGuid():N}.json");
        try
        {
            var tracker = new HistoryTracker(Fixtures.Core, file);
            var added = 0;
            foreach (var (_, lines) in Fixtures.HistoryFrames()) added += tracker.Add(lines)!.Added;
            Assert.True(added > 100, $"only {added} entries added");
            foreach (var (_, lines) in Fixtures.HistoryFrames()) Assert.Equal(0, tracker.Add(lines)!.Added);

            var restarted = new HistoryTracker(Fixtures.Core, file);
            Assert.Equal(tracker.Entries, restarted.Entries);
            foreach (var (_, lines) in Fixtures.HistoryFrames().Take(5)) Assert.Equal(0, restarted.Add(lines)!.Added);
        }
        finally { File.Delete(file); }
    }

    [Fact]
    public void Says_caught_up_when_a_page_shows_nothing_new_and_remembers_when()
    {
        var tracker = new HistoryTracker(Fixtures.Core);
        var frames = Fixtures.HistoryFrames().ToList();
        Assert.False(tracker.Add(frames[0].Lines)!.CaughtUp); // first reading: everything is new
        foreach (var (_, lines) in frames.Skip(1)) tracker.Add(lines);
        var again = tracker.Add(frames[0].Lines)!;
        Assert.True(again.CaughtUp);
        Assert.Equal(0, again.Added);
        Assert.NotNull(tracker.LastCaughtUp);
    }

    [Fact]
    public void Logs_a_named_sale_toast_once_however_many_frames_show_it()
    {
        var toasts = JsonNode.Parse(File.ReadAllText(Path.Combine(Fixtures.Repo(), "src", "test", "saleToastReads.json")))!["frames"]!.AsArray();
        List<OcrText> Lines(string frame) => toasts.First(f => f!["frame"]!.GetValue<string>() == frame)!["lines"]!.AsArray().Select(l => new OcrText(
            l!["Text"]!.GetValue<string>(), l["X"]!.GetValue<int>(), l["Y"]!.GetValue<int>(), l["Width"]!.GetValue<int>(), l["Height"]!.GetValue<int>())).ToList();
        var tracker = new HistoryTracker(Fixtures.Core);
        var now = new DateTimeOffset(2026, 12, 1, 20, 29, 50, TimeSpan.Zero);
        Assert.Equal(1, tracker.AddToasts(Lines("run1-f0244"), now));
        Assert.Equal(0, tracker.AddToasts(Lines("run1-f0245"), now.AddSeconds(20))); // next minute, same toast
        Assert.Equal(0, tracker.AddToasts(Lines("run1-f0140"), now)); // "Sold item for …" has no name
        Assert.Equal(1, tracker.Entries);
    }

    [Fact]
    public void Keeps_each_item_read_on_screen_once_and_sends_it_to_the_phone()
    {
        var screens = JsonNode.Parse(File.ReadAllText(Path.Combine(Fixtures.Repo(), "src", "test", "itemScreenReads.json")))!;
        var sash = screens["labels"]!.AsArray().First(f => f!["frame"]!.GetValue<string>() == "run2-f0359")!["lines"]!.ToJsonString();
        var items = Fixtures.Core.Call("readItemLabels", sash);
        var tracker = new HistoryTracker(Fixtures.Core);
        Assert.Equal(1, tracker.AddScreenItems(items, DateTimeOffset.UtcNow));
        Assert.Equal(0, tracker.AddScreenItems(items, DateTimeOffset.UtcNow)); // the same label on the next frame
        var data = Fixtures.Core.Call("proposeAll", Fixtures.Core.Normalise(Fixtures.Data), tracker.LogJson, tracker.ItemsJson);
        // A label alone could be an item that is not yours yet (an auction before it is won): it waits
        // on the phone until Item History shows it arriving.
        var proposals = JsonNode.Parse(data)!["companionInbox"]!["proposals"]!.AsArray().Where(p => p!["kind"]!.GetValue<string>() == "item").ToList();
        Assert.Single(proposals);
        // The 20 December inventory has a Corrupted Bullet Sash with the same +28% Arrow, so the owner is
        // asked whether this is another copy or the same one changed.
        Assert.StartsWith("Bullet Sash (2★, 75% condition)", proposals[0]!["summary"]!.GetValue<string>());
        Assert.Contains("Is it another copy, or has yours changed?", proposals[0]!["summary"]!.GetValue<string>());
        static int Sashes(string json) => JsonNode.Parse(json)!["gear"]!.AsArray().Count(g => g!["baseName"]!.GetValue<string>() == "Bullet Sash");
        Assert.Equal(Sashes(Fixtures.Core.Normalise(Fixtures.Data)), Sashes(data));
    }

    [Fact]
    public void Keeps_the_main_screen_context_only_when_the_Luck_total_or_event_changes()
    {
        var hud = JsonNode.Parse(File.ReadAllText(Path.Combine(Fixtures.Repo(), "src", "test", "hudReads.json")))!["frames"]!.AsArray();
        string Read(string frame, string minute) => "[" + Fixtures.Core.Call("readHud", hud.First(f => f!["frame"]!.GetValue<string>() == frame)!["lines"]!.ToJsonString(), minute) + "]";
        var tracker = new HistoryTracker(Fixtures.Core);
        var now = new DateTimeOffset(2026, 12, 1, 18, 0, 0, TimeSpan.Zero);
        // Context is research, not an item read: it is kept but never counted as something for the phone.
        Assert.Equal(0, tracker.AddScreenItems(Read("run2-f0089", "2026-12-01T18:00Z"), now));
        Assert.Equal(0, tracker.AddScreenItems(Read("run2-f0089", "2026-12-01T18:01Z"), now.AddMinutes(1))); // same Luck and event: not kept again
        Assert.Equal(0, tracker.AddScreenItems(Read("run2-f0206", "2026-12-01T18:02Z"), now.AddMinutes(2))); // Rain started: kept
        var kept = JsonNode.Parse(tracker.ItemsJson)!.AsArray().Where(i => i!["source"]!.GetValue<string>() == "hud").Select(i => i!["event"]!.GetValue<string>()).ToList();
        Assert.Equal(["Fishing Season", "Rain"], kept);
        var research = JsonNode.Parse(Fixtures.Core.Call("researchRecords", tracker.LogJson, tracker.ItemsJson))!.AsArray();
        Assert.Equal(2, research.Count(r => r!["kind"]!.GetValue<string>() == "context"));
    }

    [Fact]
    public void Keeps_a_Luck_panel_reading_only_when_it_shows_something_new()
    {
        var luck = JsonNode.Parse(File.ReadAllText(Path.Combine(Fixtures.Repo(), "src", "test", "luckPanelReads.json")))!["frames"]!.AsArray();
        string Read(string frame, string minute) => "[" + Fixtures.Core.Call("readLuckPanel", luck.First(f => f!["frame"]!.GetValue<string>() == frame)!["lines"]!.ToJsonString(), minute) + "]";
        var tracker = new HistoryTracker(Fixtures.Core);
        var now = new DateTimeOffset(2026, 12, 1, 17, 2, 0, TimeSpan.Zero);
        // Research context, not an item read: kept but never counted for the phone.
        Assert.Equal(0, tracker.AddScreenItems(Read("run1-f0266", "2026-12-01T17:02Z"), now));
        Assert.Equal(0, tracker.AddScreenItems(Read("run1-f0267", "2026-12-01T17:04Z"), now.AddMinutes(2))); // scrolled: more rows, kept
        Assert.Equal(0, tracker.AddScreenItems(Read("run1-f0267", "2026-12-01T17:05Z"), now.AddMinutes(3))); // nothing new: not kept again
        var kept = JsonNode.Parse(tracker.ItemsJson)!.AsArray().Where(i => i!["source"]!.GetValue<string>() == "luck-panel").ToList();
        Assert.Equal(2, kept.Count);
        Assert.Equal(20.3, kept[1]!["sources"]!["Golden Hour"]!.GetValue<double>());
        var research = JsonNode.Parse(Fixtures.Core.Call("researchRecords", tracker.LogJson, tracker.ItemsJson))!.AsArray();
        Assert.Equal(2, research.Count(r => r!["kind"]!.GetValue<string>() == "context"));
    }

    [Fact]
    public void Keeps_only_the_latest_place_of_each_item_seen_in_a_grid()
    {
        var grids = JsonNode.Parse(File.ReadAllText(Path.Combine(Fixtures.Repo(), "src", "test", "gridReads.json")))!["grids"]!.AsArray();
        string Read(string frame) => Fixtures.Core.Call("readGrid", grids.First(f => f!["frame"]!.GetValue<string>() == frame)!["lines"]!.ToJsonString(), "1080");
        var tracker = new HistoryTracker(Fixtures.Core);
        var now = new DateTimeOffset(2026, 12, 1, 20, 30, 0, TimeSpan.Zero);
        // Where items are is not an item read for the phone: it is kept but not counted.
        Assert.Equal(0, tracker.AddScreenItems(Read("run2-f0011"), now));
        string Place() => JsonNode.Parse(tracker.ItemsJson)!.AsArray()
            .Where(i => i!["identity"]?.GetValue<string>() == "seen|gavel trophy|chrome:123|diamond:34|hologram:124").Select(i => i!["area"]!.GetValue<string>()).Single();
        Assert.Equal("storage", Place());
        var count = JsonNode.Parse(tracker.ItemsJson)!.AsArray().Count;
        tracker.AddScreenItems(Read("run2-f0011"), now.AddMinutes(1)); // the same screen again: nothing new
        Assert.Equal(count, JsonNode.Parse(tracker.ItemsJson)!.AsArray().Count);
        tracker.AddScreenItems(Read("run2-f0057"), now.AddMinutes(5)); // taken out of the crate
        Assert.Equal("inventory", Place());
    }

    [Fact]
    public void Keeps_identical_copies_seen_in_one_frame()
    {
        var grids = JsonNode.Parse(File.ReadAllText(Path.Combine(Fixtures.Repo(), "src", "test", "gridReads.json")))!["grids"]!.AsArray();
        var items = JsonNode.Parse(Fixtures.Core.Call("readGrid", grids.First(f => f!["frame"]!.GetValue<string>() == "run2-f0057")!["lines"]!.ToJsonString(), "1080"))!.AsArray();
        var backpack = items.First(i => i!["name"]!.GetValue<string>() == "Dark Heart Backpack")!;
        // The same backpack on both sides of the crate: one sighting each, with the frame's counts in their keys.
        var crate = backpack.DeepClone(); crate["key"] = crate["key"]!.GetValue<string>() + "|inventory:1,storage:1";
        var mine = crate.DeepClone(); mine["area"] = "inventory"; mine["key"] = mine["key"]!.GetValue<string>().Replace("grid|storage|", "grid|inventory|");
        var tracker = new HistoryTracker(Fixtures.Core);
        var now = new DateTimeOffset(2026, 12, 1, 20, 30, 0, TimeSpan.Zero);
        tracker.AddScreenItems(new JsonArray(crate, mine).ToJsonString(), now);
        string[] Areas() => JsonNode.Parse(tracker.ItemsJson)!.AsArray().Where(i => i!["name"]!.GetValue<string>() == "Dark Heart Backpack")
            .Select(i => i!["area"]!.GetValue<string>()).Order().ToArray();
        Assert.Equal(["inventory", "storage"], Areas());
        tracker.AddScreenItems(new JsonArray(crate.DeepClone(), mine.DeepClone()).ToJsonString(), now.AddMinutes(1)); // the same frame again
        Assert.Equal(["inventory", "storage"], Areas());
        tracker.AddScreenItems(new JsonArray(backpack.DeepClone()).ToJsonString(), now.AddMinutes(5)); // a later frame shows one: it replaces both
        Assert.Equal(["storage"], Areas());
    }

    [Fact]
    public void Ignores_screens_that_are_not_Item_History()
    {
        var tracker = new HistoryTracker(Fixtures.Core);
        Assert.Null(tracker.Add([new OcrText("My Inventory", 400, 150, 200, 30), new OcrText("Page 1 of 3", 900, 900, 120, 20)]));
        Assert.Equal(0, tracker.Entries);
    }

    [Fact]
    public void Scales_the_panel_region_with_the_window() =>
        Assert.Equal((280, 140, 400, 340), ItemHistoryRegion.For(960, 540));
}

/// <summary>A fake Supabase: records requests and answers from a script.</summary>
sealed class FakeSupabase : HttpMessageHandler
{
    public readonly List<(HttpMethod Method, string Url, string? Body, Dictionary<string, string> Headers)> Requests = [];
    public Func<HttpRequestMessage, string?, (HttpStatusCode, string)> Answer = (_, _) => (HttpStatusCode.OK, "[]");
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
        Requests.Add((request.Method, request.RequestUri!.ToString(), body, request.Headers.ToDictionary(h => h.Key, h => string.Join(",", h.Value))));
        var (status, text) = Answer(request, body);
        return new HttpResponseMessage(status) { Content = new StringContent(text, Encoding.UTF8, "application/json") };
    }
}

sealed class MemoryTokens : ITokenStore
{
    public string? Token;
    public string? Load() => Token;
    public void Save(string refreshToken) => Token = refreshToken;
    public void Clear() => Token = null;
}

public class CloudTests
{
    private static readonly CloudProject Project = new("https://example.supabase.co", "sb_publishable_test");
    private static readonly CloudSession Session = new("access", "refresh", "user-1", DateTimeOffset.UtcNow.AddHours(1));
    private const string TokenReply = """{"access_token":"a2","refresh_token":"r2","expires_in":3600,"user":{"id":"user-1"}}""";

    [Fact]
    public async Task Signs_in_with_the_publishable_key_and_stores_only_the_refresh_token()
    {
        var fake = new FakeSupabase { Answer = (_, _) => (HttpStatusCode.OK, TokenReply) };
        var tokens = new MemoryTokens();
        var session = await new CloudAuth(new HttpClient(fake), Project, tokens).SignInAsync(" me@example.com ", "pw");
        Assert.Equal(("a2", "user-1"), (session.AccessToken, session.UserId));
        Assert.Equal("r2", tokens.Token);
        var (method, url, body, headers) = fake.Requests.Single();
        Assert.Equal(HttpMethod.Post, method);
        Assert.Equal("https://example.supabase.co/auth/v1/token?grant_type=password", url);
        Assert.Equal("sb_publishable_test", headers["apikey"]);
        Assert.Equal("me@example.com", JsonNode.Parse(body!)!["email"]!.GetValue<string>());
    }

    [Fact]
    public async Task Resuming_rotates_the_refresh_token_and_a_rejected_token_means_sign_in_again()
    {
        var tokens = new MemoryTokens { Token = "r1" };
        var fake = new FakeSupabase { Answer = (_, _) => (HttpStatusCode.OK, TokenReply) };
        Assert.NotNull(await new CloudAuth(new HttpClient(fake), Project, tokens).ResumeAsync());
        Assert.Equal("r2", tokens.Token);
        fake.Answer = (_, _) => (HttpStatusCode.BadRequest, """{"error_description":"Invalid Refresh Token"}""");
        Assert.Null(await new CloudAuth(new HttpClient(fake), Project, tokens).ResumeAsync());
        Assert.Null(tokens.Token);
    }

    private static string LogFromRun2()
    {
        var tracker = new HistoryTracker(Fixtures.Core);
        foreach (var (_, lines) in Fixtures.HistoryFrames()) tracker.Add(lines);
        return tracker.LogJson;
    }

    private static string Row(string data, long revision) => new JsonArray(new JsonObject { ["data"] = JsonNode.Parse(data), ["revision"] = revision }).ToJsonString();

    [Fact]
    public async Task Delivers_proposals_with_a_conditional_write_and_retries_when_another_device_wrote_first()
    {
        var data = Fixtures.Data; long revision = 7; var writes = 0;
        var fake = new FakeSupabase();
        var notes = new List<JsonNode>();
        fake.Answer = (request, body) =>
        {
            if (request.RequestUri!.AbsolutePath == "/functions/v1/ally-push") { notes.Add(JsonNode.Parse(body!)!); return (HttpStatusCode.OK, """{"sent":1,"removed":0}"""); }
            if (request.Method == HttpMethod.Get) return (HttpStatusCode.OK, Row(data, revision));
            writes++;
            if (writes == 1) { revision = 8; return (HttpStatusCode.OK, "[]"); } // the phone saved in between
            Assert.Contains("revision=eq.8", request.RequestUri!.Query);
            var sent = JsonNode.Parse(body!)!;
            Assert.Equal(9, sent["revision"]!.GetValue<long>());
            data = sent["data"]!.ToJsonString(); revision = 9;
            return (HttpStatusCode.OK, """[{"revision":9}]""");
        };
        var cloud = new CloudInventory(new HttpClient(fake), Project, () => Session);
        var delivery = new ProposalDelivery(Fixtures.Core, cloud, new PushNotifier(new HttpClient(fake), Project, () => Session));
        Assert.Equal(DeliveryResult.Delivered, await delivery.DeliverAsync(LogFromRun2()));
        Assert.Equal(2, writes);
        // One notification for what needs the owner, signed in as the owner.
        var note = Assert.Single(notes);
        Assert.Equal("notify", note["action"]!.GetValue<string>());
        Assert.Matches(@"^Your Ally needs you to check \d+ changes$", note["title"]!.GetValue<string>());
        Assert.Equal("Bearer access", fake.Requests.Last(r => r.Url.EndsWith("/functions/v1/ally-push")).Headers["Authorization"]);

        var inbox = JsonNode.Parse(data)!["companionInbox"]!;
        // Sales of copies never recorded are listed as done (nothing to change); the rest wait for the owner.
        var waiting = inbox["proposals"]!.AsArray().Count; var done = inbox["applied"]?.AsArray().Count ?? 0;
        Assert.True(waiting > 0 && waiting + done > 5, $"waiting {waiting}, done {done}");
        // Nothing in the inventory itself changed: the gear list is the one read from the cloud.
        Assert.Equal(JsonNode.Parse(Fixtures.Core.Normalise(Fixtures.Data))!["gear"]!.ToJsonString(), JsonNode.Parse(data)!["gear"]!.ToJsonString());
        // Delivering the same log again writes nothing.
        Assert.Equal(DeliveryResult.NothingNew, await delivery.DeliverAsync(LogFromRun2()));
        Assert.Equal(2, writes);
        Assert.Single(notes);
    }

    [Fact]
    public async Task Never_writes_data_from_a_newer_website_version_or_when_there_is_no_cloud_copy()
    {
        var newer = JsonNode.Parse(Fixtures.Data)!; newer["schemaVersion"] = Fixtures.Core.SchemaVersion + 1;
        var fake = new FakeSupabase { Answer = (r, _) => r.Method == HttpMethod.Get ? (HttpStatusCode.OK, Row(newer.ToJsonString(), 3)) : throw new InvalidOperationException("must not write") };
        var delivery = new ProposalDelivery(Fixtures.Core, new CloudInventory(new HttpClient(fake), Project, () => Session));
        Assert.Equal(DeliveryResult.NewerSchema, await delivery.DeliverAsync(LogFromRun2()));
        fake.Answer = (r, _) => r.Method == HttpMethod.Get ? (HttpStatusCode.OK, "[]") : throw new InvalidOperationException("must not write");
        Assert.Equal(DeliveryResult.NoCloudCopy, await delivery.DeliverAsync(LogFromRun2()));
    }
}

public class ResearchTests
{
    private static readonly CloudProject Project = new("https://example.supabase.co", "sb_publishable_test");
    private static readonly CloudSession Session = new("access", "refresh", "user-1", DateTimeOffset.UtcNow.AddHours(1));

    [Fact]
    public async Task Uploads_each_research_record_once_and_remembers_across_restarts()
    {
        var tracker = new HistoryTracker(Fixtures.Core);
        foreach (var (_, lines) in Fixtures.HistoryFrames()) tracker.Add(lines);
        var fake = new FakeSupabase { Answer = (_, _) => (HttpStatusCode.Created, "") };
        var file = Path.Combine(Path.GetTempPath(), $"research-{Guid.NewGuid():N}.txt");
        try
        {
            var upload = new ResearchUpload(new HttpClient(fake), Project, () => Session, new ResearchLedger(file));
            var sent = await upload.UploadAsync(Fixtures.Core, tracker.LogJson, tracker.ItemsJson);
            Assert.True(sent > 20);
            var first = fake.Requests[0];
            Assert.Equal("https://example.supabase.co/rest/v1/sh_research_observations?on_conflict=user_id,key", first.Url);
            Assert.Contains("ignore-duplicates", first.Headers["Prefer"]);
            var row = JsonNode.Parse(first.Body!)!.AsArray()[0]!;
            Assert.Equal("history", row["kind"]!.GetValue<string>());
            Assert.Null(row["user_id"]); // the table fills it in from the sign-in
            var requests = fake.Requests.Count;
            var again = new ResearchUpload(new HttpClient(fake), Project, () => Session, new ResearchLedger(file));
            Assert.Equal(0, await again.UploadAsync(Fixtures.Core, tracker.LogJson, tracker.ItemsJson));
            Assert.Equal(requests, fake.Requests.Count);
        }
        finally { File.Delete(file); }
    }
}
