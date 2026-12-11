using System.IO.Enumeration;
using System.Text.Json.Nodes;

namespace CompareData.App.Bridge;

/// <summary>
/// Compares two folder trees. Result node: { n: name, d: true for folders, ls/lt: left size/modified (ms),
/// rs/rt: right size/modified, s: status, nw: newer side ('l'|'r'), k: children }.
/// Status: '=' same, '!' different, '&lt;' left only, '&gt;' right only. A folder is '!' when anything inside differs.
/// Modes: quick (size + modified time, 2 s tolerance), size (size only), content (size + bytes).
/// </summary>
public static class FolderCompare
{
    public record Options(string Left, string Right, string Mode, List<string> Excludes, bool SkipHidden);

    sealed class Ctx(Options o, CancellationToken ct, Action<string> progress)
    {
        public Options O = o;
        public CancellationToken Ct = ct;
        public Action<string> Progress = progress;
        public int Files;
        public long LastReport = Environment.TickCount64;
        public List<(string pat, bool dirOnly, bool rel)> Ex = [];
    }

    static readonly EnumerationOptions Enum = new()
    {
        IgnoreInaccessible = true,
        RecurseSubdirectories = false,
        AttributesToSkip = 0,
        ReturnSpecialDirectories = false,
    };

    public static JsonObject Run(Options o, CancellationToken ct, Action<string> progress)
    {
        var c = new Ctx(o, ct, progress);
        foreach (var raw in o.Excludes)
        {
            var p = raw.Trim().Replace('/', '\\');
            if (p.StartsWith("-")) p = p[1..];
            if (p.StartsWith(".\\")) p = p[2..];
            bool dirOnly = p.EndsWith('\\');
            p = p.TrimEnd('\\');
            if (p.Length == 0) continue;
            c.Ex.Add((p, dirOnly, p.Contains('\\')));
        }
        var l = string.IsNullOrWhiteSpace(o.Left) ? null : new DirectoryInfo(o.Left);
        var r = string.IsNullOrWhiteSpace(o.Right) ? null : new DirectoryInfo(o.Right);
        if (l != null && !l.Exists) throw new DirectoryNotFoundException("Left folder not found: " + o.Left);
        if (r != null && !r.Exists) throw new DirectoryNotFoundException("Right folder not found: " + o.Right);

        var root = new JsonObject { ["n"] = "", ["d"] = true };
        var kids = CompareDirs(c, l, r, "");
        root["k"] = kids;
        root["s"] = Summary(kids, l != null, r != null);
        return new JsonObject { ["root"] = root, ["files"] = c.Files };
    }

    static bool Excluded(Ctx c, FileSystemInfo f, string rel)
    {
        if (c.O.SkipHidden && (f.Attributes & FileAttributes.Hidden) != 0) return true;
        bool isDir = (f.Attributes & FileAttributes.Directory) != 0;
        foreach (var (pat, dirOnly, isRel) in c.Ex)
        {
            if (dirOnly && !isDir) continue;
            var target = isRel ? rel : f.Name;
            if (FileSystemName.MatchesSimpleExpression(pat, target, ignoreCase: true)) return true;
        }
        return false;
    }

    static Dictionary<string, FileSystemInfo> Read(Ctx c, DirectoryInfo? d, string rel)
    {
        var map = new Dictionary<string, FileSystemInfo>(StringComparer.OrdinalIgnoreCase);
        if (d == null) return map;
        try
        {
            foreach (var f in d.EnumerateFileSystemInfos("*", Enum))
            {
                var isDir = (f.Attributes & FileAttributes.Directory) != 0;
                var r = rel.Length == 0 ? f.Name : rel + "\\" + f.Name;
                if (Excluded(c, f, r)) continue;
                map[(isDir ? "d|" : "f|") + f.Name] = f;
            }
        }
        catch (UnauthorizedAccessException) { }
        catch (IOException) { }
        return map;
    }

    static JsonArray CompareDirs(Ctx c, DirectoryInfo? l, DirectoryInfo? r, string rel)
    {
        c.Ct.ThrowIfCancellationRequested();
        var lm = Read(c, l, rel);
        var rm = Read(c, r, rel);
        var keys = lm.Keys.Union(rm.Keys, StringComparer.OrdinalIgnoreCase)
            .OrderBy(k => k[0] == 'd' ? 0 : 1)
            .ThenBy(k => k[2..], StringComparer.OrdinalIgnoreCase)
            .ToList();
        var arr = new JsonArray();
        foreach (var key in keys)
        {
            lm.TryGetValue(key, out var lf);
            rm.TryGetValue(key, out var rf);
            var name = (lf ?? rf)!.Name;
            var childRel = rel.Length == 0 ? name : rel + "\\" + name;
            var node = new JsonObject { ["n"] = name };
            if (key[0] == 'd')
            {
                node["d"] = true;
                if (lf != null) node["lt"] = Ms(lf.LastWriteTimeUtc);
                if (rf != null) node["rt"] = Ms(rf.LastWriteTimeUtc);
                // Don't walk into junctions/symlinks (loops).
                var ld = lf is DirectoryInfo a && (a.Attributes & FileAttributes.ReparsePoint) == 0 ? a : null;
                var rd = rf is DirectoryInfo b && (b.Attributes & FileAttributes.ReparsePoint) == 0 ? b : null;
                var kids = CompareDirs(c, ld, rd, childRel);
                node["k"] = kids;
                node["s"] = Summary(kids, lf != null, rf != null);
            }
            else
            {
                var lfi = lf as FileInfo; var rfi = rf as FileInfo;
                if (lfi != null) { node["ls"] = lfi.Length; node["lt"] = Ms(lfi.LastWriteTimeUtc); }
                if (rfi != null) { node["rs"] = rfi.Length; node["rt"] = Ms(rfi.LastWriteTimeUtc); }
                if (lfi == null) node["s"] = ">";
                else if (rfi == null) node["s"] = "<";
                else
                {
                    bool same = c.O.Mode switch
                    {
                        "size" => lfi.Length == rfi.Length,
                        "content" => lfi.Length == rfi.Length && SameBytes(lfi.FullName, rfi.FullName, c.Ct),
                        _ => lfi.Length == rfi.Length && Math.Abs((lfi.LastWriteTimeUtc - rfi.LastWriteTimeUtc).TotalSeconds) <= 2,
                    };
                    node["s"] = same ? "=" : "!";
                    var dt = (lfi.LastWriteTimeUtc - rfi.LastWriteTimeUtc).TotalSeconds;
                    if (Math.Abs(dt) > 2) node["nw"] = dt > 0 ? "l" : "r";
                }
                c.Files++;
                if (Environment.TickCount64 - c.LastReport > 250)
                {
                    c.LastReport = Environment.TickCount64;
                    c.Progress($"{c.Files:N0} files — {childRel}");
                }
            }
            arr.Add(node);
        }
        return arr;
    }

    static string Summary(JsonArray kids, bool hasL, bool hasR)
    {
        if (!hasL) return ">";
        if (!hasR) return "<";
        foreach (var k in kids) if ((string?)k!["s"] != "=") return "!";
        return "=";
    }

    static long Ms(DateTime utc) => new DateTimeOffset(utc).ToUnixTimeMilliseconds();

    public static bool SameBytes(string a, string b, CancellationToken ct)
    {
        try
        {
            using var fa = new FileStream(a, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16);
            using var fb = new FileStream(b, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16);
            if (fa.Length != fb.Length) return false;
            var ba = new byte[1 << 16]; var bb = new byte[1 << 16];
            while (true)
            {
                ct.ThrowIfCancellationRequested();
                int na = fa.ReadAtLeast(ba, ba.Length, false);
                int nb = fb.ReadAtLeast(bb, bb.Length, false);
                if (na != nb) return false;
                if (na == 0) return true;
                if (!ba.AsSpan(0, na).SequenceEqual(bb.AsSpan(0, nb))) return false;
            }
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }
}
