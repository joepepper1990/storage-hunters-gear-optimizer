using System.Security.Cryptography;
using System.Text;
using Jint;
using Jint.Native;

namespace Companion.Core;

/// <summary>
/// The website's own item logic (dist/companion-core.js), run in a sandboxed JavaScript
/// engine with no file or network access. Everything crosses the boundary as JSON text.
/// One instance is not thread-safe; callers serialise access.
/// </summary>
public sealed class SharedCore
{
    private readonly Engine _engine;
    private readonly JsValue _core;

    public int SchemaVersion { get; }
    public string Sha256 { get; }

    public SharedCore(string bundleSource)
    {
        Sha256 = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(bundleSource))).ToLowerInvariant();
        _engine = new Engine(options => options
            .LimitMemory(256_000_000)
            .TimeoutInterval(TimeSpan.FromSeconds(20))
            .LimitRecursion(512));
        // The only host services the bundle needs: real randomness for new ids.
        _engine.Execute("globalThis.crypto = {};");
        _engine.SetValue("__randomUUID", new Func<string>(() => Guid.NewGuid().ToString()));
        _engine.Execute("globalThis.crypto.randomUUID = __randomUUID;");
        _engine.Execute(bundleSource);
        _core = _engine.GetValue("SHCore");
        if (_core.IsUndefined()) throw new InvalidOperationException("The bundle did not define SHCore.");
        SchemaVersion = (int)_core.AsObject().Get("schemaVersion").AsNumber();
    }

    /// <summary>Loads a bundle only if it matches the SHA-256 published in its manifest.</summary>
    public static SharedCore LoadVerified(string bundleSource, string expectedSha256)
    {
        var core = new SharedCore(bundleSource);
        if (!string.Equals(core.Sha256, expectedSha256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("The shared core does not match its published checksum.");
        return core;
    }

    public string Call(string function, params string[] args)
    {
        var fn = _core.AsObject().Get(function);
        if (fn.IsUndefined()) throw new MissingMethodException("SHCore", function);
        return _engine.Invoke(fn, _core, args.Cast<object>().ToArray()).AsString();
    }

    public string Normalise(string dataJson) => Call("normalise", dataJson);
    public string ParsePanel(string readJson, string dataJson) => Call("parsePanel", readJson, dataJson);
    public string MatchDraft(string dataJson, string draftJson) => Call("matchDraft", dataJson, draftJson);
    public string ApplyDraft(string dataJson, string draftJson, string nowIso, string id) => Call("applyDraft", dataJson, draftJson, nowIso, id);
    public string Fingerprint(string dataJson) => Call("fingerprint", dataJson);
    /// <summary>OCR lines (JSON array of {Text,X,Y,Width,Height}) of one Item History screen → page info and entries.</summary>
    public string ReadItemHistory(string linesJson) => Call("readItemHistory", linesJson);
}
