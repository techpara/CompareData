using System.Collections.Concurrent;
using System.Formats.Tar;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using SharpCompress.Archives;

namespace CompareData.App.Bridge;

/// <summary>
/// Archives as virtual folders. A path such as C:\x\a.zip\docs\b.txt (or a.zip itself, for a folder compare) is mapped to
/// a cache folder where the archive was unpacked once (keyed by path + size + modified time). Everything else in the app
/// then works on real files. The cache is read-only by design: writes into an archive are refused.
/// zip/tar/gz use the framework; 7z, rar, bz2 and xz go through SharpCompress. Detection is by header bytes, so a .docx
/// or .xlsx (which are zips) can be opened the same way.
/// </summary>
public static class Archives
{
    static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CompareData", "archives");
    const long MaxTotal = 8L << 30;      // refuse to unpack more than 8 GB (zip bombs)
    const int MaxDepth = 8;              // archives inside archives
    static readonly ConcurrentDictionary<string, object> Locks = new();
    static int _swept;

    /// <summary>Extensions that open as a folder by default. Others (docx, xlsx...) open as folders only when asked, or by path.</summary>
    static readonly HashSet<string> FolderExts = new(StringComparer.OrdinalIgnoreCase)
    {
        ".zip", ".7z", ".rar", ".tar", ".tgz", ".tbz2", ".tbz", ".txz", ".jar", ".war", ".ear", ".apk", ".nupkg", ".vsix", ".whl", ".epub", ".aar",
    };

    static bool NameLooksLikeArchive(string p)
    {
        var n = Path.GetFileName(p);
        if (n.EndsWith(".tar.gz", StringComparison.OrdinalIgnoreCase) || n.EndsWith(".tar.bz2", StringComparison.OrdinalIgnoreCase) || n.EndsWith(".tar.xz", StringComparison.OrdinalIgnoreCase)) return true;
        return FolderExts.Contains(Path.GetExtension(n));
    }

    static string Norm(string p) => p.Replace('/', '\\');

    /// <summary>Header-based type: zip, 7z, rar, tar, gz, bz2, xz, or null when it's not an archive.</summary>
    public static string? Sniff(string path)
    {
        try
        {
            using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 512);
            var b = new byte[512];
            int n = f.ReadAtLeast(b, b.Length, false);
            if (n >= 4 && b[0] == 'P' && b[1] == 'K' && (b[2] == 3 || b[2] == 5) && (b[3] == 4 || b[3] == 6)) return "zip";
            if (n >= 6 && b[0] == '7' && b[1] == 'z' && b[2] == 0xBC && b[3] == 0xAF && b[4] == 0x27 && b[5] == 0x1C) return "7z";
            if (n >= 7 && b[0] == 'R' && b[1] == 'a' && b[2] == 'r' && b[3] == '!' && b[4] == 0x1A && b[5] == 7) return "rar";
            if (n >= 2 && b[0] == 0x1F && b[1] == 0x8B) return "gz";
            if (n >= 3 && b[0] == 'B' && b[1] == 'Z' && b[2] == 'h') return "bz2";
            if (n >= 6 && b[0] == 0xFD && b[1] == '7' && b[2] == 'z' && b[3] == 'X' && b[4] == 'Z' && b[5] == 0) return "xz";
            if (n >= 262 && b[257] == 'u' && b[258] == 's' && b[259] == 't' && b[260] == 'a' && b[261] == 'r') return "tar";
            return null;
        }
        catch { return null; }
    }

    /// <summary>The file at the end of a path is an archive that should show as a folder (by extension, then confirmed by header).</summary>
    public static bool IsFolderArchive(string path)
    {
        try { return NameLooksLikeArchive(path) && File.Exists(path) && Sniff(path) != null; }
        catch { return false; }
    }

    /// <summary>Finds the archive file a path points into: the existing file, and the part after it. Null when the path is real or doesn't enter an archive.</summary>
    static (string archive, string tail)? SplitInside(string path)
    {
        var a = Norm(path).TrimEnd('\\');
        if (a.Length == 0 || File.Exists(a) || Directory.Exists(a)) return null;
        var tail = new List<string>();
        while (true)
        {
            var parent = Path.GetDirectoryName(a);
            if (string.IsNullOrEmpty(parent) || parent == a) return null;
            tail.Insert(0, Path.GetFileName(a));
            a = parent;
            if (File.Exists(a)) return Sniff(a) != null ? (a, string.Join('\\', tail)) : null;
            if (Directory.Exists(a)) return null;
        }
    }

    /// <summary>True when the path lies inside an archive (so it can't be written to).</summary>
    public static bool IsInside(string path)
    {
        try { return !string.IsNullOrWhiteSpace(path) && SplitInside(path) != null; }
        catch { return false; }
    }

    /// <summary>The real file to show in Explorer for a path inside an archive: the outermost archive. Other paths come back unchanged.</summary>
    public static string Outer(string path)
    {
        var cur = path;
        for (int i = 0; i < MaxDepth; i++)
        {
            var s = SplitInside(cur);
            if (s == null) return cur;
            cur = s.Value.archive;
        }
        return cur;
    }

    public static void ThrowIfInside(string path, string what = "change")
    {
        if (IsInside(path)) throw new IOException($"Archives are read-only here: can't {what} items inside an archive. Copy them out first.");
    }

    /// <summary>
    /// Maps a path to something on disk. Paths inside an archive unpack it first. With wantDir, an archive file
    /// itself becomes its unpacked folder (a folder compare of a.zip). Real paths come back unchanged.
    /// </summary>
    public static string Resolve(string path, bool wantDir, Action<string>? progress = null, CancellationToken ct = default, List<string>? notes = null)
    {
        if (string.IsNullOrWhiteSpace(path)) return path;
        var cur = Norm(path);
        for (int i = 0; i < MaxDepth; i++)
        {
            if (Directory.Exists(cur)) return cur;
            if (File.Exists(cur)) return wantDir && Sniff(cur) != null ? Extract(cur, progress, ct, notes) : cur;
            var s = SplitInside(cur);
            if (s == null) return cur;
            var root = Extract(s.Value.archive, progress, ct, notes);
            cur = Path.Combine(root, s.Value.tail);
        }
        return cur;
    }

    /// <summary>Like FileOps.Info, but a path inside an archive reports the unpacked item under its own name, and an archive file reports as a folder.</summary>
    public static JsonArray Info(List<string> paths)
    {
        var arr = new JsonArray();
        foreach (var p in paths)
        {
            JsonObject o;
            try
            {
                if (IsFolderArchive(p))
                {
                    var fi = new FileInfo(p);
                    o = new JsonObject { ["path"] = p, ["exists"] = true, ["isDir"] = true, ["archive"] = true, ["size"] = fi.Length, ["mtime"] = new DateTimeOffset(fi.LastWriteTimeUtc).ToUnixTimeMilliseconds() };
                }
                else
                {
                    var real = Resolve(p, false);
                    o = (JsonObject)FileOps.Info([real])[0]!.DeepClone();
                    o["path"] = p;
                }
            }
            catch (Exception ex) { o = new JsonObject { ["path"] = p, ["exists"] = false, ["error"] = ex.Message }; }
            arr.Add(o);
        }
        return arr;
    }

    // ---------- unpacking ----------

    static string Key(FileInfo f)
    {
        var s = f.FullName.ToLowerInvariant() + "|" + f.Length + "|" + f.LastWriteTimeUtc.Ticks;
        return Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(s)))[..20].ToLowerInvariant();
    }

    static string Extract(string archivePath, Action<string>? progress, CancellationToken ct, List<string>? notes)
    {
        var fi = new FileInfo(archivePath);
        var key = Key(fi);
        var dir = Path.Combine(Root, key);
        var notesFile = dir + ".notes";
        lock (Locks.GetOrAdd(key, _ => new object()))
        {
            if (!Directory.Exists(dir))
            {
                Directory.CreateDirectory(Root);
                var tmp = dir + ".tmp";
                if (Directory.Exists(tmp)) Directory.Delete(tmp, true);
                Directory.CreateDirectory(tmp);
                var skipped = new List<string>();
                try
                {
                    progress?.Invoke("Opening " + fi.Name + "…");
                    var kind = Sniff(archivePath) ?? throw new IOException("Not a supported archive: " + fi.Name);
                    var ex = new Unpacker(tmp, fi.Name, progress, ct, skipped);
                    if (kind == "zip") UnpackZip(archivePath, ex);
                    else if (kind == "tar") { using var fs = OpenRead(archivePath); UnpackTar(fs, ex); }
                    else if (kind == "gz") UnpackGzip(archivePath, ex);
                    else UnpackOther(archivePath, ex);
                    Directory.Move(tmp, dir);
                    if (skipped.Count > 0) File.WriteAllLines(notesFile, skipped);
                }
                catch
                {
                    try { Directory.Delete(tmp, true); } catch { }
                    throw;
                }
            }
            try { Directory.SetLastWriteTimeUtc(dir, DateTime.UtcNow); } catch { }
        }
        if (notes != null && File.Exists(notesFile))
        {
            try { var l = File.ReadAllLines(notesFile); notes.Add($"{fi.Name}: {l.Length} item(s) could not be unpacked (e.g. {l[0]})"); } catch { }
        }
        Sweep();
        return dir;
    }

    static FileStream OpenRead(string p) => new(p, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16);

    /// <summary>Safe writer: every entry lands inside the target folder (no ../ escapes), the total size is capped, bad names are skipped and counted.</summary>
    sealed class Unpacker(string root, string label, Action<string>? progress, CancellationToken ct, List<string> skipped)
    {
        readonly string _root = Path.GetFullPath(root).TrimEnd('\\') + "\\";
        long _total; int _count; long _last = Environment.TickCount64;

        public string? Dest(string entryName)
        {
            try
            {
                var name = entryName.Replace('/', '\\').TrimStart('\\');
                if (name.Length == 0) return null;
                var full = Path.GetFullPath(Path.Combine(_root, name));
                if (!full.StartsWith(_root, StringComparison.OrdinalIgnoreCase)) { skipped.Add(entryName); return null; }
                return full;
            }
            catch { skipped.Add(entryName); return null; }
        }

        public void Dir(string entryName)
        {
            var d = Dest(entryName);
            if (d == null) return;
            try { Directory.CreateDirectory(d); } catch { skipped.Add(entryName); }
        }

        /// <summary>Write a file entry from a stream (or null to skip it).</summary>
        public void File(string entryName, long size, DateTime? modifiedUtc, Func<Stream> open)
        {
            ct.ThrowIfCancellationRequested();
            var d = Dest(entryName);
            if (d == null) return;
            _total += Math.Max(0, size);
            if (_total > MaxTotal) throw new IOException($"{label} unpacks to more than {MaxTotal >> 30} GB: not opened.");
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(d)!);
                using (var src = open())
                using (var dst = new FileStream(d, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16))
                    src.CopyTo(dst);
                if (modifiedUtc is DateTime t && t.Year > 1601) System.IO.File.SetLastWriteTimeUtc(d, t);
            }
            catch (OperationCanceledException) { throw; }
            catch (IOException e) when (e.Message.Contains("not opened")) { throw; }
            catch { skipped.Add(entryName); try { System.IO.File.Delete(d); } catch { } }
            _count++;
            if (progress != null && Environment.TickCount64 - _last > 250) { _last = Environment.TickCount64; progress($"Unpacking {label}: {_count:N0} files"); }
        }
    }

    static void UnpackZip(string path, Unpacker u)
    {
        using var z = ZipFile.OpenRead(path);
        foreach (var e in z.Entries)
        {
            if (e.FullName.EndsWith('/') || e.FullName.EndsWith('\\')) { u.Dir(e.FullName); continue; }
            u.File(e.FullName, e.Length, e.LastWriteTime.UtcDateTime, () => e.Open());
        }
    }

    static void UnpackTar(Stream s, Unpacker u)
    {
        using var r = new TarReader(s, leaveOpen: true);
        TarEntry? e;
        while ((e = r.GetNextEntry(copyData: false)) != null)
        {
            if (e.EntryType == TarEntryType.Directory) { u.Dir(e.Name); continue; }
            if (e.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile or TarEntryType.ContiguousFile) || e.DataStream == null) continue;   // links, devices: skipped
            var ds = e.DataStream;
            u.File(e.Name, e.Length, e.ModificationTime.UtcDateTime, () => ds);
        }
    }

    static void UnpackGzip(string path, Unpacker u)
    {
        // .tar.gz when the unzipped data is a tar; otherwise a single compressed file.
        bool tar = false;
        using (var probe = new GZipStream(OpenRead(path), CompressionMode.Decompress))
        {
            var b = new byte[512];
            int n = probe.ReadAtLeast(b, b.Length, false);
            tar = n >= 262 && b[257] == 'u' && b[258] == 's' && b[259] == 't' && b[260] == 'a' && b[261] == 'r';
        }
        using var gz = new GZipStream(OpenRead(path), CompressionMode.Decompress);
        if (tar) { UnpackTar(gz, u); return; }
        var name = Path.GetFileName(path);
        name = name.EndsWith(".gz", StringComparison.OrdinalIgnoreCase) ? name[..^3] : name + ".out";
        u.File(name, 0, System.IO.File.GetLastWriteTimeUtc(path), () => gz);
    }

    /// <summary>7z, rar, bz2, xz (and tars inside them).</summary>
    static void UnpackOther(string path, Unpacker u)
    {
        using var arc = ArchiveFactory.OpenArchive(path);
        // A .tar.bz2 / .tar.xz opens as a single compressed stream holding one tar.
        var entries = arc.Entries.ToList();
        if (entries.Count == 1 && !entries[0].IsDirectory && (entries[0].Key ?? "").EndsWith(".tar", StringComparison.OrdinalIgnoreCase))
        {
            using var es = entries[0].OpenEntryStream();
            UnpackTar(es, u);
            return;
        }
        foreach (var e in entries)
        {
            var key = e.Key ?? "";
            if (e.IsDirectory) { u.Dir(key); continue; }
            u.File(key, e.Size, e.LastModifiedTime?.ToUniversalTime(), () => e.OpenEntryStream());
        }
    }

    /// <summary>Once per run, drop unpacked archives nobody has opened for 3 days.</summary>
    static void Sweep()
    {
        if (Interlocked.Exchange(ref _swept, 1) != 0) return;
        Task.Run(() =>
        {
            try
            {
                var cutoff = DateTime.UtcNow.AddDays(-3);
                foreach (var d in Directory.EnumerateDirectories(Root))
                {
                    try
                    {
                        if (Directory.GetLastWriteTimeUtc(d) >= cutoff) continue;
                        Directory.Delete(d, true);
                        var n = d + ".notes"; if (System.IO.File.Exists(n)) System.IO.File.Delete(n);
                    }
                    catch { }
                }
            }
            catch { }
        });
    }
}
