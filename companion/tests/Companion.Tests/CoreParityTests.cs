using System.Diagnostics;
using System.Text.Json;
using Companion.Core;
using Xunit;
using Xunit.Abstractions;

namespace Companion.Tests;

/// <summary>
/// Replays the cases recorded by the website's own test (src/companionCore.test.ts) through
/// the built bundle in the companion's JavaScript engine. Any difference from the website's
/// result fails here.
/// </summary>
public class CoreParityTests(ITestOutputHelper output)
{
    private static string Repo([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", "..", ".."));

    private static string BundlePath => Path.Combine(Repo(), "dist", "companion-core.js");

    [Fact]
    public void Bundle_gives_the_same_results_as_the_website()
    {
        Assert.True(File.Exists(BundlePath), "Build the website first (npm run build) so dist/companion-core.js exists.");
        var load = Stopwatch.StartNew();
        var core = new SharedCore(File.ReadAllText(BundlePath));
        load.Stop();

        using var fixture = JsonDocument.Parse(File.ReadAllText(Path.Combine(Repo(), "companion", "fixtures", "core-parity.json")));
        Assert.Equal(fixture.RootElement.GetProperty("schemaVersion").GetInt32(), core.SchemaVersion);
        var data = fixture.RootElement.GetProperty("data").GetString()!;

        var run = Stopwatch.StartNew();
        var count = 0;
        foreach (var c in fixture.RootElement.GetProperty("cases").EnumerateArray())
        {
            var name = c.GetProperty("name").GetString()!;
            var args = c.GetProperty("args").EnumerateArray().Select(a => a.GetString() == "$data" ? data : a.GetString()!).ToArray();
            var result = core.Call(c.GetProperty("fn").GetString()!, args);
            if (c.GetProperty("expectedIs").GetString() == "fingerprint") result = core.Fingerprint(result);
            Assert.True(c.GetProperty("expected").GetString() == result, $"Different result for \"{name}\"");
            count++;
        }
        run.Stop();
        Assert.True(count > 30);
        output.WriteLine($"bundle load {load.ElapsedMilliseconds} ms; {count} cases in {run.ElapsedMilliseconds} ms ({run.ElapsedMilliseconds / (double)count:F1} ms each)");
    }

    [Fact]
    public void A_bundle_that_does_not_match_its_checksum_is_refused()
    {
        var source = File.ReadAllText(BundlePath);
        var good = new SharedCore(source).Sha256;
        Assert.NotNull(SharedCore.LoadVerified(source, good));
        Assert.Throws<InvalidOperationException>(() => SharedCore.LoadVerified(source + "\n//tampered", good));
    }

    [Fact]
    public void The_bundle_cannot_reach_files_or_the_network()
    {
        var core = new SharedCore(File.ReadAllText(BundlePath) +
            "\nSHCore.probe = () => JSON.stringify([typeof require, typeof fetch, typeof XMLHttpRequest, typeof process, typeof importScripts]);");
        Assert.Equal("[\"undefined\",\"undefined\",\"undefined\",\"undefined\",\"undefined\"]", core.Call("probe"));
    }
}
