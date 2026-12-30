using System.IO.Enumeration;
using System.Text;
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
    public record Options(string Left, string Right, string Mode, List<string> Excludes, bool SkipHidden, JsonObject? Rules = null);

    /// <summary>What "the same" means plus the filters. Parsed from the page's rules object; without one, from the old Mode.</summary>
    sealed class Rules
    {
        public int Threads;   // 0 = automatic
        public bool Size = true, Time = true, Dst, Tz, Contents, SkipSame, Override = true, TextMode;
        public bool IgnoreEol = true;   // text files that differ only in line endings (CRLF / LF / CR) count as the same
        public bool NameCase, Unicode = true, FollowLinks, SkipSystem = true;
        public double Tol = 2;
        public FileAttributes Attr;
        public List<string> IncFiles = [], IncDirs = [];
        public List<(string Kind, double V)> Filters = [];

        static bool Bool(JsonObject o, string k, bool d) => o[k] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : d;
        static double Num(JsonObject o, string k, double d) => o[k] is JsonValue v && v.TryGetValue<double>(out var x) ? x : d;
        static List<string> Masks(JsonObject o, string k)
        {
            var l = (o[k] as JsonArray)?.Select(x => (string?)x ?? "").Select(x => x.Trim()).Where(x => x.Length > 0).ToList() ?? [];
            return l.Any(x => x == "*" || x == "*.*") ? [] : l;   // "everything" means no restriction
        }

        public static Rules From(Options o)
        {
            var r = new Rules();
            var j = o.Rules;
            if (j == null)
            {
                r.Time = o.Mode == "quick"; r.Contents = o.Mode == "content"; r.Override = o.Mode != "content";
                return r;
            }
            r.Size = Bool(j, "size", true); r.Time = Bool(j, "time", true); r.Tol = Math.Max(0, Num(j, "tol", 2));
            r.Dst = Bool(j, "dst", false); r.Tz = Bool(j, "tz", false);
            r.Contents = Bool(j, "contents", false); r.TextMode = (string?)j["cmode"] == "text"; r.IgnoreEol = Bool(j, "eol", true);
            r.Threads = (int)Math.Clamp(Num(j, "threads", 0), 0, 64);
            r.SkipSame = Bool(j, "skipSame", false); r.Override = Bool(j, "override", true);
            r.NameCase = Bool(j, "nameCase", false); r.Unicode = Bool(j, "unicode", true);
            r.FollowLinks = Bool(j, "followLinks", false); r.SkipSystem = Bool(j, "skipSystem", true);
            foreach (var a in (j["attrs"] as JsonArray) ?? [])
                r.Attr |= ((string?)a) switch { "readonly" => FileAttributes.ReadOnly, "hidden" => FileAttributes.Hidden, "system" => FileAttributes.System, "archive" => FileAttributes.Archive, _ => 0 };
            r.IncFiles = Masks(j, "incFiles"); r.IncDirs = Masks(j, "incDirs");
            foreach (var f in (j["filters"] as JsonArray) ?? [])
                if (f is JsonObject fo && fo["kind"] is JsonValue kv && kv.TryGetValue<string>(out var kind)) r.Filters.Add((kind, Num(fo, "v", 0)));
            return r;
        }
    }

    sealed class Ctx(Options o, CancellationToken ct, Action<string> progress)
    {
        public Options O = o;
        public CancellationToken Ct = ct;
        public Action<string> Progress = progress;
        public Rules R = Rules.From(o);
        public int Files;
        /// <summary>Content compares are deferred during the walk and run in parallel afterwards.</summary>
        public List<(JsonObject Node, FileInfo L, FileInfo R)> Pending = [];
        /// <summary>Folder nodes in post-order (children first), so their status can be recomputed once the files are resolved.</summary>
        public List<(JsonObject Node, JsonArray Kids, bool HasL, bool HasR)> Dirs = [];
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
        ResolvePending(c);
        root["s"] = Summary(kids, l != null, r != null);
        return new JsonObject { ["root"] = root, ["files"] = c.Files };
    }

    static bool Excluded(Ctx c, FileSystemInfo f, string rel)
    {
        var attr = f.Attributes;
        if (c.O.SkipHidden && (attr & FileAttributes.Hidden) != 0) return true;
        if (c.R.SkipSystem && (attr & FileAttributes.Hidden) != 0 && (attr & FileAttributes.System) != 0) return true;
        bool isDir = (attr & FileAttributes.Directory) != 0;
        foreach (var (pat, dirOnly, isRel) in c.Ex)
        {
            if (dirOnly && !isDir) continue;
            var target = isRel ? rel : f.Name;
            if (FileSystemName.MatchesSimpleExpression(pat, target, ignoreCase: true)) return true;
        }
        var inc = isDir ? c.R.IncDirs : c.R.IncFiles;
        if (inc.Count > 0 && !inc.Any(p => FileSystemName.MatchesSimpleExpression(p, f.Name, ignoreCase: true))) return true;
        return false;
    }

    /// <summary>Size/date rules. Judged on the pair, so a file passing on one side is never shown as an orphan because its twin failed.</summary>
    static bool PassesMeta(Ctx c, FileSystemInfo? f)
    {
        if (f is not FileInfo fi) return false;
        foreach (var (kind, v) in c.R.Filters)
        {
            bool ok = kind switch
            {
                "sizeMin" => fi.Length >= v * 1024,
                "sizeMax" => fi.Length <= v * 1024,
                "newerDays" => fi.LastWriteTimeUtc >= DateTime.UtcNow.AddDays(-v),
                "olderDays" => fi.LastWriteTimeUtc <= DateTime.UtcNow.AddDays(-v),
                _ => true,
            };
            if (!ok) return false;
        }
        return true;
    }

    static StringComparer Cmp(Ctx c) => c.R.NameCase ? StringComparer.Ordinal : StringComparer.OrdinalIgnoreCase;
    static string NameKey(Ctx c, string name) => c.R.Unicode ? name.Normalize(NormalizationForm.FormC) : name;

    static Dictionary<string, FileSystemInfo> Read(Ctx c, DirectoryInfo? d, string rel)
    {
        var map = new Dictionary<string, FileSystemInfo>(Cmp(c));
        if (d == null) return map;
        try
        {
            foreach (var f in d.EnumerateFileSystemInfos("*", Enum))
            {
                var isDir = (f.Attributes & FileAttributes.Directory) != 0;
                var r = rel.Length == 0 ? f.Name : rel + "\\" + f.Name;
                if (Excluded(c, f, r)) continue;
                map[(isDir ? "d|" : "f|") + NameKey(c, f.Name)] = f;
            }
        }
        catch (UnauthorizedAccessException) { }
        catch (IOException) { }
        return map;
    }

    static JsonArray CompareDirs(Ctx c, DirectoryInfo? l, DirectoryInfo? r, string rel)
    {
        c.Ct.ThrowIfCancellationRequested();
        if (rel.Count(ch => ch == '\\') > 60) return new JsonArray();   // runaway symlink loop
        var lm = Read(c, l, rel);
        var rm = Read(c, r, rel);
        var keys = lm.Keys.Union(rm.Keys, Cmp(c))
            .OrderBy(k => k[0] == 'd' ? 0 : 1)
            .ThenBy(k => k[2..], StringComparer.OrdinalIgnoreCase)
            .ToList();
        var arr = new JsonArray();
        foreach (var key in keys)
        {
            lm.TryGetValue(key, out var lf);
            rm.TryGetValue(key, out var rf);
            if (key[0] == 'f' && c.R.Filters.Count > 0 && !PassesMeta(c, lf) && !PassesMeta(c, rf)) continue;
            var name = (lf ?? rf)!.Name;
            var childRel = rel.Length == 0 ? name : rel + "\\" + name;
            var node = new JsonObject { ["n"] = name };
            if (key[0] == 'd')
            {
                node["d"] = true;
                if (lf != null) node["lt"] = Ms(lf.LastWriteTimeUtc);
                if (rf != null) node["rt"] = Ms(rf.LastWriteTimeUtc);
                // Don't walk into junctions/symlinks (loops).
                var ld = lf is DirectoryInfo a && (c.R.FollowLinks || (a.Attributes & FileAttributes.ReparsePoint) == 0) ? a : null;
                var rd = rf is DirectoryInfo b && (c.R.FollowLinks || (b.Attributes & FileAttributes.ReparsePoint) == 0) ? b : null;
                var kids = CompareDirs(c, ld, rd, childRel);
                node["k"] = kids;
                node["s"] = Summary(kids, lf != null, rf != null);
                if (c.Pending.Count > 0 || c.R.Contents) c.Dirs.Add((node, kids, lf != null, rf != null));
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
                    var same = FilesSame(c, lfi, rfi);
                    if (same == null) { node["s"] = "!"; c.Pending.Add((node, lfi, rfi)); }   // decided in ResolvePending
                    else node["s"] = same.Value ? "=" : "!";
                    var dt = (lfi.LastWriteTimeUtc - rfi.LastWriteTimeUtc).TotalSeconds;
                    if (!SameTime(c.R, dt)) node["nw"] = dt > 0 ? "l" : "r";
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

    /// <summary>Timestamps match within the tolerance; optionally also when they differ by exactly 1 h (DST) or a whole number of hours (time zone).</summary>
    static bool SameTime(Rules r, double dtSeconds)
    {
        var d = Math.Abs(dtSeconds);
        if (d <= r.Tol) return true;
        if (r.Dst && Math.Abs(d - 3600) <= r.Tol) return true;
        if (r.Tz)
        {
            var h = Math.Round(d / 3600);
            if (h >= 1 && h <= 14 && Math.Abs(d - h * 3600) <= r.Tol) return true;
        }
        return false;
    }

    /// <summary>true/false when the quick tests decide; null when the contents have to be read.</summary>
    static bool? FilesSame(Ctx c, FileInfo l, FileInfo r)
    {
        var R = c.R;
        bool quick = true;
        if (R.Size && l.Length != r.Length) quick = false;
        if (quick && R.Time && !SameTime(R, (l.LastWriteTimeUtc - r.LastWriteTimeUtc).TotalSeconds)) quick = false;
        if (quick && R.Attr != 0 && ((l.Attributes ^ r.Attributes) & R.Attr) != 0) quick = false;
        // Without a content rule, a pair that only differs in size may still be a line-ending change: read it to find out.
        if (!R.Contents) return !quick && R.IgnoreEol && l.Length != r.Length ? null : quick;
        if (quick && R.SkipSame) return true;
        if (!quick && !R.Override) return R.IgnoreEol && l.Length != r.Length ? null : false;   // a size change may still be only a line-ending change
        if (R.Contents && !R.TextMode && !R.IgnoreEol && l.Length != r.Length) return false;
        return null;
    }

    static bool SameContents(Ctx c, FileInfo l, FileInfo r) =>
        c.R.TextMode ? SameText(l.FullName, r.FullName, c.Ct)
        : c.R.IgnoreEol ? SameBytesEol(l.FullName, r.FullName, c.Ct)
        : SameBytes(l.FullName, r.FullName, c.Ct);

    /// <summary>Runs the deferred content compares on several threads, then rebuilds every folder status bottom-up.</summary>
    static void ResolvePending(Ctx c)
    {
        if (c.Pending.Count == 0) return;
        var items = c.Pending.OrderByDescending(p => p.L.Length).ToArray();   // big files first: better load balance
        var same = new bool[items.Length];
        int threads = c.R.Threads > 0 ? c.R.Threads : Math.Min(Environment.ProcessorCount, 8);
        int done = 0;
        var gate = new object();
        Parallel.For(0, items.Length, new ParallelOptions { MaxDegreeOfParallelism = threads, CancellationToken = c.Ct }, i =>
        {
            same[i] = SameContents(c, items[i].L, items[i].R);
            int n = Interlocked.Increment(ref done);
            if (Environment.TickCount64 - Volatile.Read(ref c.LastReport) > 250)
                lock (gate)
                {
                    if (Environment.TickCount64 - c.LastReport <= 250) return;
                    c.LastReport = Environment.TickCount64;
                    c.Progress($"Comparing contents {n:N0} / {items.Length:N0} — {items[i].L.Name}");
                }
        });
        for (int i = 0; i < items.Length; i++) if (same[i]) items[i].Node["s"] = "=";
        foreach (var (node, kids, hasL, hasR) in c.Dirs) node["s"] = Summary(kids, hasL, hasR);
    }

    /// <summary>Same text, ignoring line-ending style and trailing spaces. Big files fall back to a byte compare.</summary>
    static bool SameText(string a, string b, CancellationToken ct)
    {
        try
        {
            var fa = new FileInfo(a); var fb = new FileInfo(b);
            if (fa.Length > (32L << 20) || fb.Length > (32L << 20)) return fa.Length == fb.Length && SameBytes(a, b, ct);
            using var ra = new StreamReader(new FileStream(a, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete), true);
            using var rb = new StreamReader(new FileStream(b, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete), true);
            while (true)
            {
                ct.ThrowIfCancellationRequested();
                var la = ra.ReadLine(); var lb = rb.ReadLine();
                if (la == null || lb == null) return la == null && lb == null;
                if (!string.Equals(la.TrimEnd(), lb.TrimEnd(), StringComparison.Ordinal)) return false;
            }
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    /// <summary>Byte compare that treats CRLF, LF and a lone CR as the same line ending. Files that look binary
    /// (a NUL in the first 8 KB, which also covers UTF-16) and very big files are compared byte for byte.</summary>
    public static bool SameBytesEol(string a, string b, CancellationToken ct)
    {
        try
        {
            using var fa = new FileStream(a, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16);
            using var fb = new FileStream(b, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16);
            if (fa.Length == fb.Length && SameBytes(a, b, ct)) return true;
            if (fa.Length > (256L << 20) || fb.Length > (256L << 20) || LooksBinary(fa) || LooksBinary(fb)) return false;
            var ra = new EolReader(fa); var rb = new EolReader(fb);
            int n = 0;
            while (true)
            {
                int x = ra.Next(), y = rb.Next();
                if (x != y) return false;
                if (x < 0) return true;
                if ((++n & 0xFFFF) == 0) ct.ThrowIfCancellationRequested();
            }
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    static bool LooksBinary(FileStream s)
    {
        var buf = new byte[8192];
        s.Position = 0;
        int n = s.Read(buf, 0, buf.Length);
        s.Position = 0;
        return buf.AsSpan(0, n).IndexOf((byte)0) >= 0;
    }

    /// <summary>Reads a stream with every CRLF and lone CR turned into LF.</summary>
    sealed class EolReader(Stream s)
    {
        readonly byte[] buf = new byte[1 << 16];
        int p, n;
        bool eof;

        int Raw()
        {
            if (p >= n)
            {
                if (eof) return -1;
                n = s.Read(buf, 0, buf.Length); p = 0;
                if (n == 0) { eof = true; return -1; }
            }
            return buf[p++];
        }

        public int Next()
        {
            int c = Raw();
            if (c != '\r') return c;
            int d = Raw();
            if (d != '\n' && d != -1) p--;   // not a CRLF pair: give the byte back
            return '\n';
        }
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
