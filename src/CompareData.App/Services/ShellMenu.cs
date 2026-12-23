using Microsoft.Win32;

namespace CompareData.App.Services;

/// <summary>
/// Explorer right-click menu, per user (HKCU\Software\Classes, no admin needed):
///   "Select Left Side to Compare"   on files and folders (one item selected), drives, and a folder's empty background
///                                   ("Select Left Folder for Compare" there: it picks the open folder)
///   "Compare to 'name'"             only while a left side is picked, and only on the same kind (file or folder)
///   "Compare Selected"              on files and folders; with two selected it compares them right away
/// The "Compare to" verb is added and removed as the left side changes, so its label shows the picked name.
/// Windows 11 shows these under "Show more options" (Shift+F10); Directory Opus shows them directly.
/// </summary>
public static class ShellMenu
{
    const string Prefix = "CompareData.";
    const string SelectLeft = Prefix + "1SelectLeft";
    const string CompareTo = Prefix + "2CompareTo";
    const string CompareSel = Prefix + "3CompareSelected";
    const string CompareHead = Prefix + "4CompareHead";
    static readonly string[] HeadClasses = ["*", "Directory", Background];
    // Where each verb appears. Directory\Background = right-click on empty space inside a folder.
    const string Background = @"Directory\Background";
    static readonly string[] Classes = ["*", "Directory", "Drive", Background];
    static readonly string[] SelectClasses = ["*", "Directory", "Drive", Background];
    static readonly string[] SelectedClasses = ["*", "Directory", "Drive"];
    static readonly string[] DirClasses = ["Directory", "Drive", Background];

    static string Exe => Environment.ProcessPath ?? "CompareData.exe";

    /// <summary>Installed = any CompareData verb exists (Select Left may be hidden on purpose).</summary>
    public static bool IsRegistered
    {
        get
        {
            foreach (var v in new[] { SelectLeft, CompareSel, CompareTo })
            {
                using var k = Registry.CurrentUser.OpenSubKey($@"Software\Classes\Directory\shell\{v}\command");
                if (k != null) return true;
            }
            return false;
        }
    }

    /// <summary>Adds the menu items switched on in Options → Startup → Explorer Integration.</summary>
    public static void Register()
    {
        foreach (var c in Classes) { Delete(c, CompareSel); Delete(c, CompareHead); }
        if (Store.Flag("menuCompareSelected", true))
            foreach (var c in SelectedClasses) SetVerb(c, CompareSel, "Compare Selected", "--compare-selected", "Document");
        if (Store.Flag("menuCompareHead", true))
            foreach (var c in HeadClasses) SetVerb(c, CompareHead, "Compare with HEAD (git)", "--compare-head", "Single");
        // The "is it installed" marker lives on this key, so always write it, then Refresh hides it if wanted.
        foreach (var c in SelectClasses) SetVerb(c, SelectLeft, SelectLabel(c), "--select-left", "Single", IconFile("left.ico"));
        Refresh();
    }

    static void Delete(string cls, string verb)
    {
        try { Registry.CurrentUser.DeleteSubKeyTree($@"Software\Classes\{cls}\shell\{verb}", false); } catch { }
    }

    public static void Unregister()
    {
        foreach (var c in Classes)
            foreach (var v in new[] { SelectLeft, CompareTo, CompareSel, CompareHead })
                try { Registry.CurrentUser.DeleteSubKeyTree($@"Software\Classes\{c}\shell\{v}", false); } catch { }
    }

    /// <summary>Re-creates "Compare to 'X'" for the current left side (or removes it).</summary>
    public static void Refresh()
    {
        try
        {
            bool installed = IsRegistered;
            foreach (var c in Classes) Delete(c, CompareTo);
            if (!installed || !Store.ContextMenuEnabled) return;
            var left = LeftSide.Get();
            // "Select Left": shown unless switched off, or hidden while a left side is saved.
            bool showSelect = Store.Flag("menuSelectLeft", true) && !(left != null && Store.Flag("hideSelectLeftWhenSaved", false));
            foreach (var c in SelectClasses)
            {
                if (showSelect) SetVerb(c, SelectLeft, SelectLabel(c), "--select-left", "Single", IconFile("left.ico"));
                else Delete(c, SelectLeft);
            }
            if (left == null || !Store.Flag("menuCompareTo", true)) return;
            var name = Path.GetFileName(left.Path.TrimEnd('\\'));
            if (string.IsNullOrEmpty(name)) name = left.Path;
            if (name.Length > 40) name = name[..37] + "…";
            foreach (var c in left.IsDir ? DirClasses : ["*"])
                SetVerb(c, CompareTo, $"Compare to '{name.Replace("&", "&&")}'", "--compare-to", "Single");
        }
        catch { }
    }

    static string SelectLabel(string cls) => cls == Background ? "Select Left Folder for Compare" : "Select Left Side to Compare";

    /// <summary>
    /// Unpacks an embedded menu icon to %LocalAppData%\CompareData\icons and returns its path,
    /// or null (then the verb uses the app icon) if that fails.
    /// </summary>
    static string? IconFile(string name)
    {
        try
        {
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CompareData", "icons");
            var path = Path.Combine(dir, name);
            using var src = typeof(ShellMenu).Assembly.GetManifestResourceStream("icons/" + name);
            if (src == null) return null;
            if (!File.Exists(path) || new FileInfo(path).Length != src.Length)
            {
                Directory.CreateDirectory(dir);
                using var dst = File.Create(path);
                src.CopyTo(dst);
            }
            return path;
        }
        catch { return null; }
    }

    static void SetVerb(string cls, string verb, string label, string arg, string multi, string? icon = null)
    {
        // The background gets the open folder as %V. Drives and backgrounds can be a root like D:\ whose trailing
        // backslash would escape the closing quote, so add "\." (D:\\. = D:\); the app normalizes the path.
        var target = cls == Background ? @"%V\." : cls == "Drive" ? @"%1\." : "%1";
        using var k = Registry.CurrentUser.CreateSubKey($@"Software\Classes\{cls}\shell\{verb}");
        k.SetValue("MUIVerb", label);
        var appIco = icon == null ? AppIconService.IcoPath() : null;   // the picked app icon (Options → Appearance)
        k.SetValue("Icon", icon != null ? $"\"{icon}\"" : appIco != null ? $"\"{appIco}\"" : $"\"{Exe}\",0");
        k.SetValue("MultiSelectModel", multi);
        using var cmd = k.CreateSubKey("command");
        cmd.SetValue("", $"\"{Exe}\" {arg} \"{target}\"");
    }
}
