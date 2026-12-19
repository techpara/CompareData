using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;

namespace CompareData.App.Services;

/// <summary>
/// Git integration:
///   --git-register / --git-unregister   set up (or remove) "comparedata" as a global difftool and mergetool
///   --difftool LOCAL REMOTE             called by `git difftool`; blocks until the tab is closed
///   --mergetool LOCAL REMOTE BASE MERGED  called by `git mergetool`; blocks, exit 0 only if marked resolved
///   --compare-head path                 compares a file or folder with its version in HEAD (Explorer menu)
/// Git deletes its temp files as soon as the tool exits, so the difftool/mergetool process waits on a named event
/// that the page sets when the tab closes (see PageBridge "wait.done").
/// </summary>
public static class GitIntegration
{
    const string ToolName = "comparedata";

    static string ExeForGit => (Environment.ProcessPath ?? "CompareData.exe").Replace('\\', '/');

    // ---------- running git ----------
    static (int code, string output, string error) Run(string? dir, Stream? stdoutTo, params string[] args)
    {
        var psi = new ProcessStartInfo("git")
        {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        if (dir != null) { psi.ArgumentList.Add("-C"); psi.ArgumentList.Add(dir); }
        foreach (var a in args) psi.ArgumentList.Add(a);
        Process p;
        try { p = Process.Start(psi)!; }
        catch (System.ComponentModel.Win32Exception) { throw new Exception("Git was not found. Install Git for Windows and make sure `git` is on the PATH."); }
        using (p)
        {
            var err = p.StandardError.ReadToEndAsync();
            string text = "";
            if (stdoutTo != null) p.StandardOutput.BaseStream.CopyTo(stdoutTo);
            else text = p.StandardOutput.ReadToEnd();
            p.WaitForExit();
            return (p.ExitCode, text.Trim(), err.Result.Trim());
        }
    }

    static string Git(string? dir, params string[] args)
    {
        var (code, output, error) = Run(dir, null, args);
        if (code != 0) throw new Exception(error.Length > 0 ? error : "git " + string.Join(' ', args) + " failed (" + code + ")");
        return output;
    }

    // ---------- register as difftool / mergetool ----------
    public static bool IsRegistered
    {
        get
        {
            try { return Run(null, null, "config", "--global", "--get", $"mergetool.{ToolName}.cmd").code == 0; }
            catch { return false; }
        }
    }

    /// <summary>Adds the tool definitions. diff.tool / merge.tool are only set when unset (never overrides the user's choice); returns a note when skipped.</summary>
    public static string Register()
    {
        var exe = ExeForGit;
        void Set(string k, string v) => Git(null, "config", "--global", k, v);
        Set($"difftool.{ToolName}.cmd", $"\"{exe}\" --difftool \"$LOCAL\" \"$REMOTE\"");
        Set($"mergetool.{ToolName}.cmd", $"\"{exe}\" --mergetool \"$LOCAL\" \"$REMOTE\" \"$BASE\" \"$MERGED\"");
        Set($"mergetool.{ToolName}.trustExitCode", "true");
        var skipped = new List<string>();
        foreach (var (key, prompt) in new[] { ("diff.tool", "difftool.prompt"), ("merge.tool", "mergetool.prompt") })
        {
            var cur = Run(null, null, "config", "--global", "--get", key);
            if (cur.code != 0 || cur.output.Length == 0 || cur.output == ToolName) { Set(key, ToolName); Set(prompt, "false"); }
            else skipped.Add($"{key} is '{cur.output}'");
        }
        return skipped.Count == 0 ? "" : string.Join(", ", skipped) + " — kept. Use `git difftool -t comparedata` / `git mergetool -t comparedata`.";
    }

    public static void Unregister()
    {
        void Try(params string[] a) { try { Run(null, null, a); } catch { } }
        Try("config", "--global", "--remove-section", $"difftool.{ToolName}");
        Try("config", "--global", "--remove-section", $"mergetool.{ToolName}");
        foreach (var key in new[] { "diff.tool", "merge.tool" })
        {
            try
            {
                var cur = Run(null, null, "config", "--global", "--get", key);
                if (cur.output == ToolName) Run(null, null, "config", "--global", "--unset", key);
            }
            catch { }
        }
    }

    // ---------- difftool / mergetool ----------
    /// <summary>Git passes /dev/null (or nul) for the missing side of an added or deleted file: use an empty file instead.</summary>
    public static string RealSide(string p)
    {
        p = p.Trim().Trim('"');
        if (p.Length == 0 || p.Equals("/dev/null", StringComparison.OrdinalIgnoreCase) || p.Equals("nul", StringComparison.OrdinalIgnoreCase))
        {
            var f = Path.Combine(Cache("empty"), "(none)");
            if (!File.Exists(f)) File.WriteAllBytes(f, []);
            return f;
        }
        return Path.GetFullPath(p);
    }

    /// <summary>Mergetool: MERGED holds conflict markers, so seed it with LOCAL and let the user pull changes from REMOTE. Returns the original bytes to restore if the merge is abandoned.</summary>
    public static byte[]? SeedMerged(string local, string merged)
    {
        byte[]? original = File.Exists(merged) ? File.ReadAllBytes(merged) : null;
        if (File.Exists(local)) File.Copy(local, merged, true);
        return original;
    }

    public static void RestoreMerged(string merged, byte[]? original)
    {
        try { if (original != null) File.WriteAllBytes(merged, original); } catch { }
    }

    // ---------- compare with HEAD ----------
    /// <summary>Exports the HEAD version of a file (as a temp file) or folder (as a zip, shown as a read-only folder). Returns its path.</summary>
    public static string HeadVersion(string path)
    {
        bool isDir = Directory.Exists(path);
        if (!isDir && !File.Exists(path)) throw new FileNotFoundException("Not found: " + path);
        var dir = isDir ? path : Path.GetDirectoryName(path)!;
        var name = Path.GetFileName(path.TrimEnd('\\'));
        if (string.IsNullOrEmpty(name)) name = "root";
        string prefix;
        try { prefix = Git(dir, "rev-parse", "--show-prefix"); }
        catch (Exception ex) when (ex.Message.Contains("not a git repository", StringComparison.OrdinalIgnoreCase))
        { throw new Exception($"\"{path}\" is not inside a git repository."); }

        var cache = Path.Combine(Cache("head"), Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(path.ToLowerInvariant())))[..10]);
        Directory.CreateDirectory(cache);
        if (isDir)
        {
            var zip = Path.Combine(cache, name + " (HEAD).zip");
            Git(dir, "archive", "--format=zip", "-o", zip, "HEAD:" + prefix);
            return zip;
        }
        var target = Path.Combine(cache, name);
        if (File.Exists(target)) { File.SetAttributes(target, FileAttributes.Normal); File.Delete(target); }
        using (var fs = File.Create(target))
        {
            var (code, _, err) = Run(dir, fs, "show", $"HEAD:{prefix}{name}");
            if (code != 0)
            {
                fs.Dispose();
                try { File.Delete(target); } catch { }
                throw new Exception(err.Contains("exists on disk, but not in", StringComparison.OrdinalIgnoreCase) || err.Contains("does not exist", StringComparison.OrdinalIgnoreCase)
                    ? $"\"{name}\" is not in HEAD (new or untracked file)." : err);
            }
        }
        File.SetAttributes(target, FileAttributes.ReadOnly);
        return target;
    }

    static string Cache(string sub)
    {
        var d = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CompareData", sub);
        Directory.CreateDirectory(d);
        return d;
    }

    // ---------- waiting for the tab ----------
    public static string DoneName(string id) => @"Local\CompareData.Wait." + id;
    public static string OkName(string id) => @"Local\CompareData.Wait.Ok." + id;

    /// <summary>The page reports the tab closed. ok = resolved / accepted.</summary>
    public static void SignalDone(string id, bool ok)
    {
        try
        {
            if (ok) { using var o = EventWaitHandle.OpenExisting(OkName(id)); o.Set(); }
            using var d = EventWaitHandle.OpenExisting(DoneName(id)); d.Set();
        }
        catch (WaitHandleCannotBeOpenedException) { }
    }
}
