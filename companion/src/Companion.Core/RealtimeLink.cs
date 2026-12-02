using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;

namespace Companion.Core;

/// <summary>A text WebSocket; real in the app, fake in tests.</summary>
public interface IRealtimeSocket : IDisposable
{
    Task ConnectAsync(Uri uri, CancellationToken ct);
    Task SendAsync(string text, CancellationToken ct);
    /// <summary>The next message, or null when the connection closed.</summary>
    Task<string?> ReceiveAsync(CancellationToken ct);
}

public sealed class ClientRealtimeSocket : IRealtimeSocket
{
    private readonly ClientWebSocket _socket = new();
    public Task ConnectAsync(Uri uri, CancellationToken ct) => _socket.ConnectAsync(uri, ct);
    public Task SendAsync(string text, CancellationToken ct) => _socket.SendAsync(Encoding.UTF8.GetBytes(text), WebSocketMessageType.Text, true, ct);
    public async Task<string?> ReceiveAsync(CancellationToken ct)
    {
        var buffer = new byte[16 * 1024]; using var message = new MemoryStream();
        while (true)
        {
            var result = await _socket.ReceiveAsync(buffer, ct);
            if (result.MessageType == WebSocketMessageType.Close) return null;
            message.Write(buffer, 0, result.Count);
            if (result.EndOfMessage) return Encoding.UTF8.GetString(message.ToArray());
        }
    }
    public void Dispose() => _socket.Dispose();
}

/// <summary>What the companion tells the phone about itself.</summary>
public sealed record CompanionPresence(string State, string Detail);

/// <summary>
/// The companion on the account's live channel (sh-link:&lt;user&gt;, the same one the website's link
/// test uses). It shows itself with presence (what it is doing) so the phone can display it, and
/// takes "pause" / "resume" commands from the phone, answering each with an acknowledgement.
/// Nothing is stored and no inventory data travels on this channel.
/// Protocol: Supabase Realtime (Phoenix channels, JSON serializer 1.0.0).
/// </summary>
public sealed class RealtimeLink(CloudProject project, Func<IRealtimeSocket> socketFactory)
{
    public static readonly TimeSpan Heartbeat = TimeSpan.FromSeconds(25);
    private readonly string _key = "ally-companion-" + Guid.NewGuid().ToString("N")[..8];
    private int _ref;
    private IRealtimeSocket? _socket;
    private string _topic = "", _joinRef = "";
    private readonly SemaphoreSlim _send = new(1, 1);

    /// <summary>The phone asked to pause ("pause") or resume ("resume").</summary>
    public event Action<string>? Command;
    public string PresenceKey => _key;

    public static Uri SocketUri(CloudProject project) =>
        new($"{project.Url.Replace("https://", "wss://")}/realtime/v1/websocket?apikey={Uri.EscapeDataString(project.PublishableKey)}&vsn=1.0.0");

    /// <summary>Connects, joins and runs until the connection drops or <paramref name="ct"/> ends. Callers reconnect.</summary>
    public async Task RunAsync(string userId, string accessToken, Func<CompanionPresence> presence, CancellationToken ct)
    {
        using var socket = socketFactory();
        _socket = socket;
        await socket.ConnectAsync(SocketUri(project), ct);
        _topic = $"realtime:sh-link:{userId}";
        _joinRef = Next();
        await Send(new JsonObject
        {
            ["topic"] = _topic, ["event"] = "phx_join", ["ref"] = _joinRef, ["join_ref"] = _joinRef,
            ["payload"] = new JsonObject
            {
                ["config"] = new JsonObject
                {
                    ["broadcast"] = new JsonObject { ["ack"] = false, ["self"] = false },
                    ["presence"] = new JsonObject { ["key"] = _key, ["enabled"] = true },
                    ["postgres_changes"] = new JsonArray(), ["private"] = false
                },
                ["access_token"] = accessToken
            }
        }, ct);
        using var beat = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var heartbeat = Task.Run(async () =>
        {
            while (!beat.IsCancellationRequested)
            {
                try { await Task.Delay(Heartbeat, beat.Token); } catch (TaskCanceledException) { return; }
                await Send(new JsonObject { ["topic"] = "phoenix", ["event"] = "heartbeat", ["payload"] = new JsonObject(), ["ref"] = Next() }, beat.Token);
            }
        }, beat.Token);
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var text = await socket.ReceiveAsync(ct);
                if (text is null) break;
                var message = JsonNode.Parse(text)!;
                var ev = message["event"]?.GetValue<string>();
                if (ev == "phx_reply" && message["ref"]?.GetValue<string>() == _joinRef)
                {
                    if (message["payload"]?["status"]?.GetValue<string>() != "ok") throw new CloudException(403, "The live link refused to join.");
                    await Track(presence(), ct);
                }
                else if (ev == "broadcast" && message["payload"]?["event"]?.GetValue<string>() == "command")
                {
                    var payload = message["payload"]!["payload"]!;
                    var action = payload["action"]?.GetValue<string>();
                    var id = payload["id"]?.GetValue<string>();
                    if (action is "pause" or "resume")
                    {
                        Command?.Invoke(action);
                        await Broadcast("command-ack", new JsonObject { ["id"] = id, ["action"] = action }, ct);
                        await Track(presence(), ct);
                    }
                }
            }
        }
        finally { beat.Cancel(); try { await heartbeat; } catch (OperationCanceledException) { } _socket = null; }
    }

    /// <summary>Updates what the phone shows (call when the state changes).</summary>
    public Task Track(CompanionPresence p, CancellationToken ct) => _socket is null ? Task.CompletedTask : Send(new JsonObject
    {
        ["topic"] = _topic, ["event"] = "presence", ["ref"] = Next(), ["join_ref"] = _joinRef,
        ["payload"] = new JsonObject
        {
            ["type"] = "presence", ["event"] = "track",
            ["payload"] = new JsonObject { ["label"] = "Ally companion", ["role"] = "companion", ["state"] = p.State, ["detail"] = p.Detail, ["since"] = DateTimeOffset.UtcNow.ToString("o") }
        }
    }, ct);

    /// <summary>A fresh access token for the open connection (tokens last an hour).</summary>
    public Task SetAccessToken(string token, CancellationToken ct) => _socket is null ? Task.CompletedTask :
        Send(new JsonObject { ["topic"] = _topic, ["event"] = "access_token", ["payload"] = new JsonObject { ["access_token"] = token }, ["ref"] = Next(), ["join_ref"] = _joinRef }, ct);

    private Task Broadcast(string ev, JsonObject payload, CancellationToken ct) => Send(new JsonObject
    {
        ["topic"] = _topic, ["event"] = "broadcast", ["ref"] = Next(), ["join_ref"] = _joinRef,
        ["payload"] = new JsonObject { ["type"] = "broadcast", ["event"] = ev, ["payload"] = payload }
    }, ct);

    private string Next() => Interlocked.Increment(ref _ref).ToString();

    private async Task Send(JsonObject message, CancellationToken ct)
    {
        var socket = _socket ?? throw new InvalidOperationException("Not connected.");
        await _send.WaitAsync(ct);
        try { await socket.SendAsync(message.ToJsonString(), ct); } finally { _send.Release(); }
    }
}
