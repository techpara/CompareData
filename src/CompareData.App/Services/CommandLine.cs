using System.Text.Json.Nodes;

namespace CompareData.App.Services;

/// <summary>
/// Command line:
///   CompareData.exe                          open the window (Home)
///   CompareData.exe left [right]             open a compare tab (type picked from the items)
///   --select-left path                       remember path as the left side (Explorer menu), no window
///   --compare-to path                        compare the remembered left side with path
///   --compare-selected path                  one call per selected item (Explorer); two items are compared
///   --register / --unregister                add or remove the Explorer menu
/// </summary>
public static class CommandLine
{
    /// <summary>What the window should do: null = nothing (just exit). Otherwise a JSON message for the page.</summary>
    public static JsonObject? Handle(string[] args)
    {
        string Arg(int i) => args.Length > i ? args[i] : "";
        var first = Arg(0).ToLowerInvariant();
        switch (first)
        {
            case "--register": ShellMenu.Register(); return null;
            case "--unregister": ShellMenu.Unregister(); return null;
            case "--select-left":
                if (Norm(Arg(1)).Length == 0) return null;
                LeftSide.Set(Norm(Arg(1)));
                SingleInstance.TrySend(new JsonObject { ["type"] = "left" }.ToJsonString(), 500);
                return null;
            case "--compare-to":
                return CompareWithLeft(Norm(Arg(1)));
            case "--compare-selected":
                var paths = Collect(Norm(Arg(1)));
                if (paths == null || paths.Count == 0) return null;
                if (paths.Count == 1) return CompareWithLeft(paths[0]);
                return Open(paths[0], paths[1]);
        }
        var plain = args.Where(a => !a.StartsWith("--")).ToList();
        if (plain.Count >= 2) return Open(Path.GetFullPath(plain[0]), Path.GetFullPath(plain[1]));
        if (plain.Count == 1) return Open(Path.GetFullPath(plain[0]), "");
        return new JsonObject { ["type"] = "show" };
    }

    /// <summary>Full path without stray quotes; "D:\." (from the drive/background menu) becomes "D:\".</summary>
    static string Norm(string p)
    {
        p = p.Trim().Trim('"');
        if (p.Length == 0) return p;
        try { p = Path.GetFullPath(p); } catch { }
        if (p.Length > 3) p = p.TrimEnd('\\');
        return p;
    }

    static JsonObject? CompareWithLeft(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        path = Path.GetFullPath(path);
        var left = LeftSide.Get();
        if (left == null || string.Equals(left.Path, path, StringComparison.OrdinalIgnoreCase))
        {
            LeftSide.Set(path);
            SingleInstance.TrySend(new JsonObject { ["type"] = "left" }.ToJsonString(), 500);
            return null;
        }
        LeftSide.Clear();
        return Open(left.Path, path);
    }

    static JsonObject Open(string l, string r) => new() { ["type"] = "open", ["left"] = l, ["right"] = r };

    /// <summary>
    /// Explorer starts one process per selected item. Each appends its path to pending.txt; after a short wait the
    /// first one to take the collector mutex reads all of them and the rest exit.
    /// </summary>
    static List<string>? Collect(string path)
    {
        var file = Path.Combine(Store.Dir, "pending.txt");
        for (int i = 0; i < 40; i++)
        {
            try
            {
                using var fs = new FileStream(file, FileMode.Append, FileAccess.Write, FileShare.None);
                using var w = new StreamWriter(fs);
                w.WriteLine($"{DateTime.UtcNow.Ticks}|{path}");
                break;
            }
            catch (IOException) { Thread.Sleep(25); }
        }
        Thread.Sleep(500);
        using var m = new Mutex(false, @"Local\CompareData.Collect");
        bool owned;
        try { owned = m.WaitOne(0); } catch (AbandonedMutexException) { owned = true; }
        if (!owned) return null;
        try
        {
            Thread.Sleep(250);
            var cutoff = DateTime.UtcNow.AddSeconds(-6).Ticks;
            var list = new List<string>();
            for (int i = 0; i < 40; i++)
            {
                try
                {
                    if (!File.Exists(file)) break;
                    foreach (var line in File.ReadAllLines(file))
                    {
                        var bar = line.IndexOf('|');
                        if (bar < 0 || !long.TryParse(line[..bar], out var t) || t < cutoff) continue;
                        var p = line[(bar + 1)..];
                        if (!list.Contains(p, StringComparer.OrdinalIgnoreCase)) list.Add(p);
                    }
                    File.Delete(file);
                    break;
                }
                catch (IOException) { Thread.Sleep(25); }
            }
            return list;
        }
        finally { try { m.ReleaseMutex(); } catch { } }
    }
}
