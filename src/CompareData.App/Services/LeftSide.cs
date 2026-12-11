using System.Text.Json;

namespace CompareData.App.Services;

/// <summary>The file or folder picked with "Select Left Side to Compare", kept in %AppData%\CompareData\left.json.</summary>
public static class LeftSide
{
    public record Item(string Path, bool IsDir, long Time);

    static string FilePath => System.IO.Path.Combine(Store.Dir, "left.json");

    public static Item? Get()
    {
        try
        {
            if (!File.Exists(FilePath)) return null;
            var it = JsonSerializer.Deserialize<Item>(File.ReadAllText(FilePath));
            if (it == null || !(File.Exists(it.Path) || Directory.Exists(it.Path))) return null;
            return it;
        }
        catch { return null; }
    }

    public static void Set(string path)
    {
        path = System.IO.Path.GetFullPath(path);
        var it = new Item(path, Directory.Exists(path), DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        File.WriteAllText(FilePath, JsonSerializer.Serialize(it));
        ShellMenu.Refresh();
    }

    public static void Clear()
    {
        try { File.Delete(FilePath); } catch { }
        ShellMenu.Refresh();
    }
}
