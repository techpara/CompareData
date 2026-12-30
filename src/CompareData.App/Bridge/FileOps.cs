using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Windows.Media.Imaging;

namespace CompareData.App.Bridge;

/// <summary>File reading/writing and shell actions for the page.</summary>
public static class FileOps
{
    const long MaxText = 64L * 1024 * 1024;

    static FileStream OpenRead(string p) => new(p, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16);

    static long Ms(DateTime utc) => new DateTimeOffset(utc).ToUnixTimeMilliseconds();

    public static string? ExistingDir(string p)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(p)) return null;
            if (Directory.Exists(p)) return p;
            var d = Path.GetDirectoryName(p);
            return d != null && Directory.Exists(d) ? d : null;
        }
        catch { return null; }
    }

    public static JsonArray Info(List<string> paths)
    {
        var arr = new JsonArray();
        foreach (var p in paths)
        {
            var o = new JsonObject { ["path"] = p };
            try
            {
                if (Directory.Exists(p)) { o["exists"] = true; o["isDir"] = true; o["mtime"] = Ms(Directory.GetLastWriteTimeUtc(p)); }
                else if (File.Exists(p))
                {
                    var fi = new FileInfo(p);
                    o["exists"] = true; o["isDir"] = false; o["size"] = fi.Length; o["mtime"] = Ms(fi.LastWriteTimeUtc);
                    o["binary"] = LooksBinary(p);
                }
                else o["exists"] = false;
            }
            catch { o["exists"] = false; }
            arr.Add(o);
        }
        return arr;
    }

    /// <summary>Folder listing for the path box suggestions.</summary>
    public static JsonArray List(string path)
    {
        var arr = new JsonArray();
        try
        {
            foreach (var d in Directory.EnumerateDirectories(path).Take(400)) arr.Add(d);
        }
        catch { }
        return arr;
    }

    static bool LooksBinary(string p)
    {
        try
        {
            using var f = OpenRead(p);
            var buf = new byte[8000];
            int n = f.ReadAtLeast(buf, buf.Length, false);
            if (n >= 2 && ((buf[0] == 0xFF && buf[1] == 0xFE) || (buf[0] == 0xFE && buf[1] == 0xFF))) return false;
            return buf.AsSpan(0, n).Contains((byte)0);
        }
        catch { return false; }
    }

    public static bool IsPdf(string path)
    {
        try
        {
            using var f = OpenRead(path);
            var b = new byte[1024];
            int n = f.ReadAtLeast(b, b.Length, false);
            return b.AsSpan(0, n).IndexOf("%PDF-"u8) >= 0;
        }
        catch { return false; }
    }

    /// <summary>Text of a PDF, one block per page, read-only. Lines follow the PDF's own text layout.</summary>
    static JsonObject ReadPdf(FileInfo fi)
    {
        var sb = new StringBuilder();
        using (var doc = UglyToad.PdfPig.PdfDocument.Open(fi.FullName))
        {
            foreach (var page in doc.GetPages())
            {
                sb.Append("===== Page ").Append(page.Number).Append(" =====\n");
                var words = page.GetWords().ToList();
                foreach (var line in words.GroupBy(w => Math.Round(w.BoundingBox.Bottom / 3.0)).OrderByDescending(g => g.Key))
                    sb.Append(string.Join(" ", line.OrderBy(w => w.BoundingBox.Left).Select(w => w.Text))).Append('\n');
            }
        }
        return new JsonObject
        {
            ["text"] = sb.ToString(), ["encoding"] = "utf-8", ["bom"] = false, ["eol"] = "UNIX", ["mixed"] = false,
            ["size"] = fi.Length, ["mtime"] = Ms(fi.LastWriteTimeUtc), ["binary"] = false, ["pdf"] = true,
        };
    }

    public static JsonObject ReadText(string path)
    {
        var fi = new FileInfo(path);
        if (!fi.Exists) throw new FileNotFoundException("File not found: " + path);
        if (path.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase) && IsPdf(path)) return ReadPdf(fi);
        if (fi.Length > MaxText) throw new IOException($"File is too big for text compare ({fi.Length / 1048576} MB). Use Hex Compare.");
        byte[] bytes;
        using (var f = OpenRead(path)) { bytes = new byte[f.Length]; f.ReadExactly(bytes); }

        string enc; bool bom = false; string text;
        if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF) { enc = "utf-8"; bom = true; text = Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3); }
        else if (bytes.Length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE) { enc = "utf-16le"; bom = true; text = Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2); }
        else if (bytes.Length >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF) { enc = "utf-16be"; bom = true; text = Encoding.BigEndianUnicode.GetString(bytes, 2, bytes.Length - 2); }
        else
        {
            try { text = new UTF8Encoding(false, true).GetString(bytes); enc = "utf-8"; }
            catch (DecoderFallbackException) { text = Ansi.GetString(bytes); enc = "ansi"; }
        }
        int crlf = 0, lf = 0, cr = 0;
        for (int i = 0; i < text.Length; i++)
        {
            if (text[i] == '\r') { if (i + 1 < text.Length && text[i + 1] == '\n') { crlf++; i++; } else cr++; }
            else if (text[i] == '\n') lf++;
        }
        string eol = crlf >= lf && crlf >= cr ? (crlf == 0 && lf == 0 ? "PC" : "PC") : lf >= cr ? "UNIX" : "MAC";
        bool mixed = (crlf > 0 ? 1 : 0) + (lf > 0 ? 1 : 0) + (cr > 0 ? 1 : 0) > 1;
        return new JsonObject
        {
            ["text"] = text, ["encoding"] = enc, ["bom"] = bom, ["eol"] = eol, ["mixed"] = mixed,
            ["size"] = fi.Length, ["mtime"] = Ms(fi.LastWriteTimeUtc),
            ["binary"] = !bom && bytes.AsSpan(0, Math.Min(bytes.Length, 8000)).Contains((byte)0),
        };
    }

    static Encoding? _ansi;
    static Encoding Ansi
    {
        get
        {
            if (_ansi != null) return _ansi;
            try { Encoding.RegisterProvider(CodePagesEncodingProvider.Instance); _ansi = Encoding.GetEncoding(1252); }
            catch { _ansi = Encoding.Latin1; }
            return _ansi;
        }
    }

    /// <summary>Saves text the page sends with '\n' line ends, in the file's own encoding and line ends.</summary>
    public static JsonObject SaveText(string path, string text, string enc, bool bom, string eol)
    {
        var nl = eol switch { "UNIX" => "\n", "MAC" => "\r", _ => "\r\n" };
        if (nl != "\n") text = text.Replace("\n", nl);
        Encoding e = enc switch
        {
            "utf-16le" => new UnicodeEncoding(false, bom),
            "utf-16be" => new UnicodeEncoding(true, bom),
            "ansi" => Ansi,
            _ => new UTF8Encoding(bom),
        };
        var dir = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        if (File.Exists(path)) File.SetAttributes(path, File.GetAttributes(path) & ~FileAttributes.ReadOnly);
        File.WriteAllText(path, text, e);
        var fi = new FileInfo(path);
        return new JsonObject { ["size"] = fi.Length, ["mtime"] = Ms(fi.LastWriteTimeUtc) };
    }

    static readonly Dictionary<string, string> Native = new(StringComparer.OrdinalIgnoreCase)
    {
        [".png"] = "image/png", [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg", [".jfif"] = "image/jpeg",
        [".gif"] = "image/gif", [".bmp"] = "image/bmp", [".webp"] = "image/webp", [".ico"] = "image/x-icon",
        [".svg"] = "image/svg+xml", [".avif"] = "image/avif",
    };

    /// <summary>Image as a data URL. Formats the web view can't show (TIFF, HEIC, …) go through Windows' codecs to PNG.</summary>
    public static JsonObject ReadImage(string path)
    {
        var fi = new FileInfo(path);
        if (!fi.Exists) throw new FileNotFoundException("File not found: " + path);
        var ext = fi.Extension;
        var o = new JsonObject { ["size"] = fi.Length, ["mtime"] = Ms(fi.LastWriteTimeUtc), ["format"] = ext.TrimStart('.').ToUpperInvariant() };
        if (Native.TryGetValue(ext, out var mime))
        {
            o["url"] = $"data:{mime};base64," + Convert.ToBase64String(File.ReadAllBytes(path));
            return o;
        }
        using var s = OpenRead(path);
        var dec = BitmapDecoder.Create(s, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
        var frame = dec.Frames[0];
        var enc = new PngBitmapEncoder();
        enc.Frames.Add(BitmapFrame.Create(frame));
        using var ms = new MemoryStream();
        enc.Save(ms);
        o["url"] = "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
        o["converted"] = true;
        return o;
    }

    public static JsonObject ReadBytes(string path, long offset, int count)
    {
        count = Math.Clamp(count, 0, 4 << 20);
        using var f = OpenRead(path);
        var size = f.Length;
        if (offset >= size) return new JsonObject { ["size"] = size, ["data"] = "" };
        f.Position = offset;
        var buf = new byte[(int)Math.Min(count, size - offset)];
        int n = f.ReadAtLeast(buf, buf.Length, false);
        return new JsonObject { ["size"] = size, ["data"] = Convert.ToBase64String(buf, 0, n) };
    }

    /// <summary>Ranges [start, length] where the two files' bytes differ (position by position), capped.</summary>
    public static JsonObject ByteRanges(string left, string right)
    {
        const int Cap = 100_000;
        var ranges = new JsonArray();
        long diffBytes = 0;
        using var a = OpenRead(left);
        using var b = OpenRead(right);
        long la = a.Length, lb = b.Length, common = Math.Min(la, lb);
        var ba = new byte[1 << 20]; var bb = new byte[1 << 20];
        long pos = 0, start = -1;
        bool capped = false;
        while (pos < common)
        {
            int want = (int)Math.Min(ba.Length, common - pos);
            int na = a.ReadAtLeast(ba, want, false); int nb = b.ReadAtLeast(bb, want, false);
            int n = Math.Min(na, nb);
            if (n == 0) break;
            if (start < 0 && ba.AsSpan(0, n).SequenceEqual(bb.AsSpan(0, n))) { pos += n; continue; }
            for (int i = 0; i < n; i++)
            {
                bool d = ba[i] != bb[i];
                if (d) { diffBytes++; if (start < 0) start = pos + i; }
                else if (start >= 0)
                {
                    if (ranges.Count < Cap) ranges.Add(new JsonArray(start, pos + i - start)); else capped = true;
                    start = -1;
                }
            }
            pos += n;
        }
        if (start >= 0) { if (ranges.Count < Cap) ranges.Add(new JsonArray(start, common - start)); else capped = true; }
        if (la != lb)
        {
            diffBytes += Math.Abs(la - lb);
            if (ranges.Count < Cap) ranges.Add(new JsonArray(common, Math.Abs(la - lb))); else capped = true;
        }
        return new JsonObject { ["ranges"] = ranges, ["lsize"] = la, ["rsize"] = lb, ["diffBytes"] = diffBytes, ["capped"] = capped };
    }

    /// <summary>
    /// Copy of path before it is overwritten. Styles for abc.txt: ~ext abc.~txt, ext~ abc.txt~, ext.bak abc.txt.bak,
    /// ~name ~abc.txt, bak abc.bak, bak.ext abc.bak.txt, folder = folder\abc.txt.
    /// </summary>
    public static void Backup(string path, string style, string folder)
    {
        if (!File.Exists(path)) return;
        var dir = Path.GetDirectoryName(path) ?? "";
        var name = Path.GetFileName(path);
        var stem = Path.GetFileNameWithoutExtension(path);
        var ext = Path.GetExtension(path);              // ".txt"
        var e = ext.TrimStart('.');
        string target = style switch
        {
            "ext~" => Path.Combine(dir, name + "~"),
            "ext.bak" => Path.Combine(dir, name + ".bak"),
            "~name" => Path.Combine(dir, "~" + name),
            "bak" => Path.Combine(dir, stem + ".bak"),
            "bak.ext" => Path.Combine(dir, stem + ".bak" + ext),
            "folder" when !string.IsNullOrWhiteSpace(folder) => Path.Combine(folder, name),
            _ => Path.Combine(dir, stem + (e.Length > 0 ? ".~" + e : ".~")),
        };
        var tdir = Path.GetDirectoryName(target);
        if (!string.IsNullOrEmpty(tdir)) Directory.CreateDirectory(tdir);
        if (File.Exists(target)) File.SetAttributes(target, File.GetAttributes(target) & ~FileAttributes.ReadOnly);
        File.Copy(path, target, true);
    }

    /// <summary>Copies a file or a whole folder to dst (overwrites, keeps modified times).</summary>
    public static void Copy(string src, string dst, (string style, string folder)? backup = null)
    {
        if (Directory.Exists(src))
        {
            var s0 = Path.GetFullPath(src).TrimEnd('\\') + "\\";
            var d0 = Path.GetFullPath(dst).TrimEnd('\\') + "\\";
            if (d0.StartsWith(s0, StringComparison.OrdinalIgnoreCase))
                throw new IOException("Cannot copy a folder into itself: " + src);
            if (File.Exists(dst)) throw new IOException("A file with the same name exists: " + dst);
            Directory.CreateDirectory(dst);
            foreach (var f in Directory.EnumerateFiles(src)) Copy(f, Path.Combine(dst, Path.GetFileName(f)), backup);
            foreach (var d in Directory.EnumerateDirectories(src)) Copy(d, Path.Combine(dst, Path.GetFileName(d)), backup);
            return;
        }
        if (backup is { } b && File.Exists(dst)) Backup(dst, b.style, b.folder);
        if (!File.Exists(src)) throw new FileNotFoundException("Not found: " + src);
        var dir = Path.GetDirectoryName(dst);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        if (File.Exists(dst)) File.SetAttributes(dst, File.GetAttributes(dst) & ~FileAttributes.ReadOnly);
        File.Copy(src, dst, true);
    }

    // ---- Recycle Bin ----
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct SHFILEOPSTRUCT
    {
        public IntPtr hwnd;
        public uint wFunc;
        public string pFrom;
        public string? pTo;
        public ushort fFlags;
        public int fAnyOperationsAborted;
        public IntPtr hNameMappings;
        public string? lpszProgressTitle;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHFileOperation(ref SHFILEOPSTRUCT op);

    public static void Recycle(string path)
    {
        if (!File.Exists(path) && !Directory.Exists(path)) throw new FileNotFoundException("Not found: " + path);
        const uint FO_DELETE = 3;
        const ushort FOF_SILENT = 0x4, FOF_NOCONFIRMATION = 0x10, FOF_ALLOWUNDO = 0x40, FOF_NOERRORUI = 0x400;
        var op = new SHFILEOPSTRUCT
        {
            wFunc = FO_DELETE,
            pFrom = Path.GetFullPath(path) + "\0\0",
            fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI,
        };
        int r = SHFileOperation(ref op);
        if (r != 0 || op.fAnyOperationsAborted != 0) throw new IOException($"Could not move to the Recycle Bin (code {r}).");
    }

    public static void Reveal(string path)
    {
        if (File.Exists(path) || Directory.Exists(path)) Process.Start("explorer.exe", $"/select,\"{path}\"");
        else if (ExistingDir(path) is string d) Process.Start("explorer.exe", $"\"{d}\"");
    }

    public static void OpenPath(string path)
    {
        try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); } catch { }
    }

    /// <summary>Runs an "Open With" command line; %1 is the file (appended in quotes when missing).</summary>
    public static void RunCommand(string cmd, string path)
    {
        cmd = cmd.Trim();
        if (cmd.Length == 0) throw new ArgumentException("Empty command line");
        cmd = cmd.Contains("%1") ? cmd.Replace("%1", '"' + path + '"') : cmd + $" \"{path}\"";
        string exe, args;
        if (cmd.StartsWith('"'))
        {
            int q = cmd.IndexOf('"', 1);
            if (q < 0) { exe = cmd.Trim('"'); args = ""; }
            else { exe = cmd[1..q]; args = cmd[(q + 1)..].Trim(); }
        }
        else
        {
            int sp = cmd.IndexOf(' ');
            exe = sp < 0 ? cmd : cmd[..sp];
            args = sp < 0 ? "" : cmd[(sp + 1)..].Trim();
        }
        Process.Start(new ProcessStartInfo(Environment.ExpandEnvironmentVariables(exe), args) { UseShellExecute = true });
    }

    public static void OpenWith(string path)
    {
        try { Process.Start("rundll32.exe", $"shell32.dll,OpenAs_RunDLL \"{path}\""); } catch { }
    }

    // ---- Folder compare row actions ----
    public static string Rename(string path, string newName)
    {
        newName = newName.Trim();
        if (newName.Length == 0 || newName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) throw new ArgumentException("Invalid name: " + newName);
        var dir = Path.GetDirectoryName(path) ?? throw new ArgumentException("No parent folder");
        var dst = Path.Combine(dir, newName);
        if (string.Equals(dst, path, StringComparison.Ordinal)) return dst;
        bool caseOnly = string.Equals(dst, path, StringComparison.OrdinalIgnoreCase);
        if (!caseOnly && (File.Exists(dst) || Directory.Exists(dst))) throw new IOException("Already exists: " + newName);
        if (Directory.Exists(path))
        {
            if (caseOnly) { var tmp = path + ".~ren" + Environment.TickCount; Directory.Move(path, tmp); Directory.Move(tmp, dst); }
            else Directory.Move(path, dst);
        }
        else File.Move(path, dst);
        return dst;
    }

    public static JsonObject GetAttrs(string path)
    {
        var a = File.GetAttributes(path);
        return new JsonObject
        {
            ["readOnly"] = a.HasFlag(FileAttributes.ReadOnly), ["hidden"] = a.HasFlag(FileAttributes.Hidden),
            ["system"] = a.HasFlag(FileAttributes.System), ["archive"] = a.HasFlag(FileAttributes.Archive),
            ["time"] = Ms(File.GetLastWriteTimeUtc(path)), ["dir"] = a.HasFlag(FileAttributes.Directory),
        };
    }

    /// <summary>Sets or clears attributes. Each flag is true (set), false (clear) or null (leave).</summary>
    public static void SetAttrs(string path, bool? ro, bool? hidden, bool? system, bool? archive, bool recurse)
    {
        void One(string p)
        {
            var a = File.GetAttributes(p);
            FileAttributes Flag(FileAttributes cur, FileAttributes f, bool? on) => on == null ? cur : on.Value ? cur | f : cur & ~f;
            a = Flag(a, FileAttributes.ReadOnly, ro); a = Flag(a, FileAttributes.Hidden, hidden);
            a = Flag(a, FileAttributes.System, system); a = Flag(a, FileAttributes.Archive, archive);
            File.SetAttributes(p, a);
        }
        One(path);
        if (recurse && Directory.Exists(path))
            foreach (var e in Directory.EnumerateFileSystemEntries(path, "*", SearchOption.AllDirectories)) One(e);
    }

    /// <summary>Sets the modified time (UTC ms) of a file, or of a folder and optionally everything inside it.</summary>
    public static void Touch(string path, long utcMs, bool recurse)
    {
        var t = DateTimeOffset.FromUnixTimeMilliseconds(utcMs).UtcDateTime;
        void One(string p)
        {
            if (Directory.Exists(p)) { Directory.SetLastWriteTimeUtc(p, t); return; }
            var a = File.GetAttributes(p);
            bool ro = a.HasFlag(FileAttributes.ReadOnly);
            if (ro) File.SetAttributes(p, a & ~FileAttributes.ReadOnly);
            File.SetLastWriteTimeUtc(p, t);
            if (ro) File.SetAttributes(p, a);
        }
        if (recurse && Directory.Exists(path))
            foreach (var e in Directory.EnumerateFileSystemEntries(path, "*", SearchOption.AllDirectories)) One(e);
        One(path);
    }

    public static void NewFolder(string path)
    {
        if (File.Exists(path) || Directory.Exists(path)) throw new IOException("Already exists: " + path);
        Directory.CreateDirectory(path);
    }

    /// <summary>Byte-for-byte compare of two files; with ignoreEol, text files that differ only in line endings are the same.</summary>
    public static bool SameContent(string a, string b, bool ignoreEol = false)
    {
        var fa = new FileInfo(a); var fb = new FileInfo(b);
        if (!fa.Exists || !fb.Exists) throw new FileNotFoundException("Not found: " + (fa.Exists ? b : a));
        if (ignoreEol) return FolderCompare.SameBytesEol(a, b, CancellationToken.None);
        return fa.Length == fb.Length && FolderCompare.SameBytes(a, b, CancellationToken.None);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern bool SHObjectProperties(IntPtr hwnd, uint shopObjectType, string pszObjectName, string? pszPropertyPage);

    public static void Properties(string path)
    {
        const uint SHOP_FILEPATH = 2;
        SHObjectProperties(IntPtr.Zero, SHOP_FILEPATH, path, null);
    }

    public static void CommandPrompt(string path)
    {
        var dir = Directory.Exists(path) ? path : ExistingDir(path) ?? Path.GetDirectoryName(path);
        if (dir == null) return;
        Process.Start(new ProcessStartInfo("cmd.exe") { WorkingDirectory = dir, UseShellExecute = true });
    }

    /// <summary>Writes text to %TEMP%\CompareData\name (for clipboard and selection compares) and returns the path.</summary>
    public static string WriteTemp(string name, string text)
    {
        var dir = Path.Combine(Path.GetTempPath(), "CompareData");
        Directory.CreateDirectory(dir);
        foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        if (name.Length == 0) name = "text.txt";
        var path = Path.Combine(dir, name);
        File.WriteAllText(path, text, new UTF8Encoding(false));
        return path;
    }
}
