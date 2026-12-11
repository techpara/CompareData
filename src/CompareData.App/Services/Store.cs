using System.Text.Json.Nodes;

namespace CompareData.App.Services;

/// <summary>Files in %AppData%\CompareData: settings.json and sessions.json (written by the page), left.json, pending.txt.</summary>
public static class Store
{
    public static string Dir
    {
        get
        {
            var d = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "CompareData");
            Directory.CreateDirectory(d);
            return d;
        }
    }

    static readonly string[] Allowed = ["settings", "sessions"];

    static string PathOf(string name)
    {
        if (!Allowed.Contains(name)) throw new ArgumentException("Unknown store: " + name);
        return Path.Combine(Dir, name + ".json");
    }

    public static string? Read(string name)
    {
        var p = PathOf(name);
        return File.Exists(p) ? File.ReadAllText(p) : null;
    }

    public static void Write(string name, string text)
    {
        var p = PathOf(name);
        var tmp = p + ".tmp";
        File.WriteAllText(tmp, text);
        File.Move(tmp, p, true);
    }

    /// <summary>A true/false value from settings.json (written by the page's Options window).</summary>
    public static bool Flag(string key, bool fallback)
    {
        try
        {
            var t = Read("settings");
            if (t == null) return fallback;
            return JsonNode.Parse(t)?[key] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : fallback;
        }
        catch { return fallback; }
    }

    /// <summary>The "Include CompareData in Explorer context menu" switch (default on).</summary>
    public static bool ContextMenuEnabled => Flag("contextMenu", true);
}
