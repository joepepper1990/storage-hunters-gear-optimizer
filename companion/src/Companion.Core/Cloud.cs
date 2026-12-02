using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Companion.Core;

/// <summary>The owner's Supabase project. The publishable key is public by design (row-level security protects the data).</summary>
public sealed record CloudProject(string Url, string PublishableKey)
{
    public static readonly CloudProject Owner = new("https://egdvpgokrsvjhzrefsqz.supabase.co", "sb_publishable_YijehDgtxomSKIYAK3VvKA_47sp24ej");
}

public sealed record CloudSession(string AccessToken, string RefreshToken, string UserId, DateTimeOffset ExpiresAt);

/// <summary>Where the refresh token lives between runs. On Windows it is encrypted for the signed-in user (DPAPI).</summary>
public interface ITokenStore
{
    string? Load();
    void Save(string refreshToken);
    void Clear();
}

/// <summary>Email and password sign-in to the owner's account, over Supabase's REST API.</summary>
public sealed class CloudAuth(HttpClient http, CloudProject project, ITokenStore store)
{
    public async Task<CloudSession> SignInAsync(string email, string password, CancellationToken ct = default)
    {
        var session = await TokenAsync("password", new JsonObject { ["email"] = email.Trim(), ["password"] = password }, ct);
        store.Save(session.RefreshToken);
        return session;
    }

    /// <summary>A fresh session from the stored refresh token, or null when the owner needs to sign in again.</summary>
    public async Task<CloudSession?> ResumeAsync(CancellationToken ct = default)
    {
        var token = store.Load();
        if (string.IsNullOrEmpty(token)) return null;
        try
        {
            var session = await TokenAsync("refresh_token", new JsonObject { ["refresh_token"] = token }, ct);
            store.Save(session.RefreshToken); // refresh tokens rotate
            return session;
        }
        catch (CloudException e) when (e.Status is 400 or 401) { store.Clear(); return null; }
    }

    public void SignOut() => store.Clear();

    private async Task<CloudSession> TokenAsync(string grant, JsonObject body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{project.Url}/auth/v1/token?grant_type={grant}")
        { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        request.Headers.Add("apikey", project.PublishableKey);
        using var response = await http.SendAsync(request, ct);
        var text = await response.Content.ReadAsStringAsync(ct);
        if (!response.IsSuccessStatusCode) throw new CloudException((int)response.StatusCode, Message(text) ?? "Sign-in failed");
        var json = JsonNode.Parse(text)!;
        return new CloudSession(
            json["access_token"]!.GetValue<string>(), json["refresh_token"]!.GetValue<string>(), json["user"]!["id"]!.GetValue<string>(),
            DateTimeOffset.UtcNow.AddSeconds(json["expires_in"]?.GetValue<int>() ?? 3600));
    }

    internal static string? Message(string text)
    {
        try { var j = JsonNode.Parse(text); return j?["error_description"]?.GetValue<string>() ?? j?["msg"]?.GetValue<string>() ?? j?["message"]?.GetValue<string>(); }
        catch (JsonException) { return null; }
    }
}

public sealed class CloudException(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}

public sealed record CloudRow(string DataJson, long Revision);

/// <summary>
/// The owner's inventory row (storage_hunters_data), with the same conditional write the website
/// uses: a write only succeeds if the cloud is still at the revision it was read at.
/// </summary>
public sealed class CloudInventory(HttpClient http, CloudProject project, Func<CloudSession> session)
{
    private const string Table = "storage_hunters_data";

    public async Task<CloudRow?> ReadAsync(CancellationToken ct = default)
    {
        var s = session();
        using var request = Request(HttpMethod.Get, $"{project.Url}/rest/v1/{Table}?select=data,revision&user_id=eq.{s.UserId}", s);
        using var response = await http.SendAsync(request, ct);
        var text = await response.Content.ReadAsStringAsync(ct);
        if (!response.IsSuccessStatusCode) throw new CloudException((int)response.StatusCode, CloudAuth.Message(text) ?? "Cloud read failed");
        var rows = JsonNode.Parse(text)!.AsArray();
        return rows.Count == 0 ? null : new CloudRow(rows[0]!["data"]!.ToJsonString(), rows[0]!["revision"]!.GetValue<long>());
    }

    /// <summary>Writes <paramref name="dataJson"/> as revision expected+1. False when another device wrote first.</summary>
    public async Task<bool> TryWriteAsync(string dataJson, long expected, CancellationToken ct = default)
    {
        var s = session();
        var body = new JsonObject { ["data"] = JsonNode.Parse(dataJson), ["revision"] = expected + 1, ["updated_at"] = DateTimeOffset.UtcNow.ToString("o") };
        using var request = Request(HttpMethod.Patch, $"{project.Url}/rest/v1/{Table}?user_id=eq.{s.UserId}&revision=eq.{expected}", s);
        request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        request.Headers.Add("Prefer", "return=representation");
        using var response = await http.SendAsync(request, ct);
        var text = await response.Content.ReadAsStringAsync(ct);
        if (!response.IsSuccessStatusCode) throw new CloudException((int)response.StatusCode, CloudAuth.Message(text) ?? "Cloud write failed");
        return JsonNode.Parse(text)!.AsArray().Count == 1;
    }

    private HttpRequestMessage Request(HttpMethod method, string url, CloudSession s)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.Add("apikey", project.PublishableKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", s.AccessToken);
        return request;
    }
}

public enum DeliveryResult { NothingNew, Delivered, NoCloudCopy, NewerSchema, KeptChanging }

/// <summary>
/// Delivers what the companion saw to the phone through the inventory row. It always starts from
/// the latest cloud copy, so the owner's edits are never overwritten. Sure changes (an exact match,
/// or an item read in full) are applied by the website's own proposeAll, each with an Undo on the
/// phone, unless the owner turned that off; everything else is added for the owner to review.
/// </summary>
public sealed class ProposalDelivery(SharedCore core, CloudInventory cloud, PushNotifier? notifier = null, ResearchUpload? research = null)
{
    public async Task<DeliveryResult> DeliverAsync(string historyLogJson, CancellationToken ct = default) => await DeliverAsync(historyLogJson, "[]", ct);

    /// <summary>History, sale toasts and items read on screen, all at once.</summary>
    public async Task<DeliveryResult> DeliverAsync(string historyLogJson, string screenItemsJson, CancellationToken ct = default)
    {
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var row = await cloud.ReadAsync(ct);
            if (row is null) return DeliveryResult.NoCloudCopy; // the phone creates the row on its first sync
            var schema = JsonNode.Parse(row.DataJson)?["schemaVersion"]?.GetValue<int>() ?? 0;
            if (schema > core.SchemaVersion) return DeliveryResult.NewerSchema; // never write data this bundle does not understand
            var current = core.Normalise(row.DataJson);
            var next = core.Call("proposeAll", current, historyLogJson, screenItemsJson, DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture));
            if (core.Fingerprint(next) == core.Fingerprint(current)) return DeliveryResult.NothingNew;
            if (await cloud.TryWriteAsync(next, row.Revision, ct))
            {
                if (notifier is not null) await NotifyAsync(current, next, ct);
                return DeliveryResult.Delivered;
            }
        }
        return DeliveryResult.KeptChanging;
    }

    /// <summary>Sends new research evidence. Never throws: research never blocks syncing.</summary>
    public async Task<int> RecordResearchAsync(string historyLogJson, string screenItemsJson, CancellationToken ct = default)
    {
        if (research is null) return 0;
        try { return await research.UploadAsync(core, historyLogJson, screenItemsJson, ct); }
        catch (Exception e) when (e is HttpRequestException or CloudException or TaskCanceledException) { return 0; }
    }

    /// <summary>A notification that is not about a delivery (the daily Item History catch-up). Never throws.</summary>
    public async Task TellOwnerAsync(string title, string body, string tag, CancellationToken ct = default)
    {
        if (notifier is null) return;
        try { await notifier.NotifyAsync(title, body, tag, ct); }
        catch (Exception e) when (e is HttpRequestException or CloudException or TaskCanceledException) { }
    }

    /// <summary>Review items that were not pending before this delivery: the ones that need the owner.</summary>
    public static List<string> NewlyPending(string beforeJson, string afterJson)
    {
        static IEnumerable<(string Id, string Summary)> Pending(string json) =>
            (JsonNode.Parse(json)?["companionInbox"]?["proposals"]?.AsArray() ?? []).Select(p => (p!["id"]!.GetValue<string>(), p["summary"]!.GetValue<string>()));
        var before = Pending(beforeJson).Select(p => p.Id).ToHashSet();
        return Pending(afterJson).Where(p => !before.Contains(p.Id)).Select(p => p.Summary).ToList();
    }

    private async Task NotifyAsync(string before, string after, CancellationToken ct)
    {
        var fresh = NewlyPending(before, after);
        if (fresh.Count == 0) return;
        var title = fresh.Count == 1 ? "Your Ally needs you to check 1 change" : $"Your Ally needs you to check {fresh.Count} changes";
        var first = fresh[0].Length > 140 ? fresh[0][..140] + "…" : fresh[0];
        try { await notifier!.NotifyAsync(title, fresh.Count == 1 ? first : $"{first} (+{fresh.Count - 1} more)", "ally-review", ct); }
        catch (Exception e) when (e is HttpRequestException or CloudException or TaskCanceledException) { } // a missed notification never blocks syncing
    }
}

/// <summary>Asks the ally-push function to notify the owner's phones (those that turned notifications on).</summary>
public sealed class PushNotifier(HttpClient http, CloudProject project, Func<CloudSession> session)
{
    public async Task<int> NotifyAsync(string title, string body, string tag, CancellationToken ct = default)
    {
        var s = session();
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{project.Url}/functions/v1/ally-push")
        {
            Content = new StringContent(new JsonObject { ["action"] = "notify", ["title"] = title, ["body"] = body, ["tag"] = tag, ["url"] = "./?tab=Settings" }.ToJsonString(), Encoding.UTF8, "application/json")
        };
        request.Headers.Add("apikey", project.PublishableKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", s.AccessToken);
        using var response = await http.SendAsync(request, ct);
        var text = await response.Content.ReadAsStringAsync(ct);
        if (!response.IsSuccessStatusCode) throw new CloudException((int)response.StatusCode, CloudAuth.Message(text) ?? "Notification failed");
        return JsonNode.Parse(text)?["sent"]?.GetValue<int>() ?? 0;
    }
}

/// <summary>Which research records were already uploaded, kept on disk so a restart sends nothing twice.</summary>
public sealed class ResearchLedger(string? file = null)
{
    private const int Keep = 20000;
    private readonly List<string> _order = file is not null && File.Exists(file) ? [.. File.ReadAllLines(file)] : [];
    private HashSet<string>? _sent;
    private HashSet<string> Sent => _sent ??= [.. _order];

    public bool Has(string key) => Sent.Contains(key);

    public void Add(IEnumerable<string> keys)
    {
        foreach (var k in keys) if (Sent.Add(k)) _order.Add(k);
        if (_order.Count > Keep) { _order.RemoveRange(0, _order.Count - Keep); _sent = null; }
        if (file is null) return;
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllLines(file + ".tmp", _order);
        File.Move(file + ".tmp", file, overwrite: true);
    }
}

/// <summary>
/// Uploads research evidence (the website's researchRecords) to sh_research_observations, own rows
/// only. Each record is sent once; the table ignores a key it already has.
/// </summary>
public sealed class ResearchUpload(HttpClient http, CloudProject project, Func<CloudSession> session, ResearchLedger ledger)
{
    private const int Batch = 200;

    /// <summary>Returns how many records were sent.</summary>
    public async Task<int> UploadAsync(SharedCore core, string logJson, string itemsJson, CancellationToken ct = default)
    {
        var fresh = JsonNode.Parse(core.Call("researchRecords", logJson, itemsJson))!.AsArray()
            .Where(r => !ledger.Has(r!["key"]!.GetValue<string>())).ToList();
        var sent = 0;
        foreach (var chunk in fresh.Chunk(Batch))
        {
            var rows = new JsonArray(chunk.Select(r => (JsonNode)new JsonObject
            {
                ["key"] = r!["key"]!.GetValue<string>(), ["kind"] = r["kind"]!.GetValue<string>(),
                ["observed_at"] = r["observedAt"]!.GetValue<string>(), ["data"] = r["data"]!.DeepClone(), ["source"] = "ally-companion"
            }).ToArray());
            var s = session();
            using var request = new HttpRequestMessage(HttpMethod.Post, $"{project.Url}/rest/v1/sh_research_observations?on_conflict=user_id,key")
            { Content = new StringContent(rows.ToJsonString(), Encoding.UTF8, "application/json") };
            request.Headers.Add("apikey", project.PublishableKey);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", s.AccessToken);
            request.Headers.Add("Prefer", "resolution=ignore-duplicates,return=minimal");
            using var response = await http.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode) throw new CloudException((int)response.StatusCode, CloudAuth.Message(await response.Content.ReadAsStringAsync(ct)) ?? "Research upload failed");
            ledger.Add(chunk.Select(r => r!["key"]!.GetValue<string>()));
            sent += chunk.Length;
        }
        return sent;
    }
}
