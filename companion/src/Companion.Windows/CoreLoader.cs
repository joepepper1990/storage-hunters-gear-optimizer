using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Companion.Core;

namespace Companion.Windows;

/// <summary>
/// Gets the website's shared core: downloaded from the site and checked against the SHA-256 in its
/// manifest; the last good copy is kept so the companion also works offline.
/// </summary>
internal static class CoreLoader
{
    public const string Site = "https://joepepper1990.github.io/storage-hunters-gear-optimizer/";
    public static string Folder => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SH-Companion");

    public static async Task<(SharedCore Core, string Source)> LoadAsync(HttpClient http, string? localPath = null)
    {
        if (localPath is not null) return (new SharedCore(await File.ReadAllTextAsync(localPath)), localPath);
        Directory.CreateDirectory(Folder);
        string cachedJs = Path.Combine(Folder, "companion-core.js"), cachedSha = Path.Combine(Folder, "companion-core.sha256");
        try
        {
            var manifest = JsonNode.Parse(await http.GetStringAsync(Site + "companion-core.json"))!;
            var sha = manifest["sha256"]!.GetValue<string>();
            var js = await http.GetStringAsync(Site + manifest["file"]!.GetValue<string>());
            var core = SharedCore.LoadVerified(js, sha);
            await File.WriteAllTextAsync(cachedJs, js); await File.WriteAllTextAsync(cachedSha, sha);
            return (core, $"website {manifest["appVersion"]}");
        }
        catch (Exception) when (File.Exists(cachedJs) && File.Exists(cachedSha))
        {
            return (SharedCore.LoadVerified(await File.ReadAllTextAsync(cachedJs), (await File.ReadAllTextAsync(cachedSha)).Trim()), "saved copy (offline)");
        }
    }

    public static string Sha256(string text) => Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(text))).ToLowerInvariant();
}

/// <summary>The refresh token, encrypted for the signed-in Windows user (DPAPI). Nothing else is stored.</summary>
internal sealed class DpapiTokenStore : ITokenStore
{
    private static string File_ => Path.Combine(CoreLoader.Folder, "session.bin");
    public string? Load()
    {
        try { return File.Exists(File_) ? System.Text.Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(File_), null, DataProtectionScope.CurrentUser)) : null; }
        catch (CryptographicException) { return null; }
    }
    public void Save(string refreshToken)
    {
        Directory.CreateDirectory(CoreLoader.Folder);
        File.WriteAllBytes(File_, ProtectedData.Protect(System.Text.Encoding.UTF8.GetBytes(refreshToken), null, DataProtectionScope.CurrentUser));
    }
    public void Clear() { try { File.Delete(File_); } catch (IOException) { } }
}
