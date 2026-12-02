using System.Text.Json.Nodes;
using System.Threading.Channels;
using Companion.Core;

namespace Companion.Tests;

sealed class FakeSocket : IRealtimeSocket
{
    public readonly List<JsonNode> Sent = [];
    public readonly Channel<string?> Incoming = Channel.CreateUnbounded<string?>();
    public Uri? Uri;
    public Task ConnectAsync(Uri uri, CancellationToken ct) { Uri = uri; return Task.CompletedTask; }
    public Task SendAsync(string text, CancellationToken ct) { lock (Sent) Sent.Add(JsonNode.Parse(text)!); return Task.CompletedTask; }
    public async Task<string?> ReceiveAsync(CancellationToken ct) => await Incoming.Reader.ReadAsync(ct);
    public void Dispose() { }
    public List<JsonNode> Events(string ev) { lock (Sent) return Sent.Where(m => m["event"]!.GetValue<string>() == ev).ToList(); }
}

public class RealtimeLinkTests
{
    private static readonly CloudProject Project = new("https://example.supabase.co", "sb_publishable_test");

    [Fact]
    public async Task Joins_the_accounts_channel_shows_its_state_and_obeys_pause_and_resume_from_the_phone()
    {
        var fake = new FakeSocket();
        var link = new RealtimeLink(Project, () => fake);
        var commands = new List<string>();
        var state = "watching";
        link.Command += c => { commands.Add(c); state = c == "pause" ? "paused" : "watching"; };
        var run = link.RunAsync("user-1", "jwt", () => new CompanionPresence(state, "12 actions logged"), CancellationToken.None);

        Assert.Equal("wss://example.supabase.co/realtime/v1/websocket?apikey=sb_publishable_test&vsn=1.0.0", fake.Uri!.ToString());
        var join = fake.Events("phx_join").Single();
        Assert.Equal("realtime:sh-link:user-1", join["topic"]!.GetValue<string>());
        Assert.Equal("jwt", join["payload"]!["access_token"]!.GetValue<string>());
        Assert.Equal(link.PresenceKey, join["payload"]!["config"]!["presence"]!["key"]!.GetValue<string>());

        var joinRef = join["ref"]!.GetValue<string>();
        await fake.Incoming.Writer.WriteAsync("{\"topic\":\"realtime:sh-link:user-1\",\"event\":\"phx_reply\",\"ref\":\"" + joinRef + "\",\"payload\":{\"status\":\"ok\",\"response\":{}}}");
        await fake.Incoming.Writer.WriteAsync("""{"topic":"realtime:sh-link:user-1","event":"broadcast","payload":{"type":"broadcast","event":"command","payload":{"action":"pause","id":"c1"}}}""");
        await fake.Incoming.Writer.WriteAsync("""{"topic":"realtime:sh-link:user-1","event":"broadcast","payload":{"type":"broadcast","event":"command","payload":{"action":"format-disk","id":"c2"}}}""");
        await fake.Incoming.Writer.WriteAsync(null);
        await run;

        Assert.Equal(["pause"], commands); // unknown commands are ignored
        var tracks = fake.Events("presence").Select(m => m["payload"]!["payload"]!).ToList();
        Assert.Equal(["watching", "paused"], tracks.Select(t => t["state"]!.GetValue<string>()));
        Assert.All(tracks, t => Assert.Equal("Ally companion", t["label"]!.GetValue<string>()));
        var ack = fake.Events("broadcast").Single()["payload"]!;
        Assert.Equal(("command-ack", "c1", "pause"), (ack["event"]!.GetValue<string>(), ack["payload"]!["id"]!.GetValue<string>(), ack["payload"]!["action"]!.GetValue<string>()));
    }

    [Fact]
    public async Task Stops_when_the_channel_refuses_to_join()
    {
        var fake = new FakeSocket();
        var run = new RealtimeLink(Project, () => fake).RunAsync("user-1", "bad", () => new CompanionPresence("watching", ""), CancellationToken.None);
        var joinRef = fake.Events("phx_join").Single()["ref"]!.GetValue<string>();
        await fake.Incoming.Writer.WriteAsync("{\"event\":\"phx_reply\",\"ref\":\"" + joinRef + "\",\"payload\":{\"status\":\"error\",\"response\":{\"reason\":\"unauthorized\"}}}");
        await Assert.ThrowsAsync<CloudException>(() => run);
        Assert.Empty(fake.Events("presence"));
    }
}
