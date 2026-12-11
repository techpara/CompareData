using System.Text.Json;
using System.Windows;

namespace CompareData.App.Services;

/// <summary>Remembers window size and position in %AppData%\CompareData\window.json.</summary>
public static class WindowPlacement
{
    record Saved(double Left, double Top, double Width, double Height, bool Maximized);

    static string FilePath => Path.Combine(Store.Dir, "window.json");

    public static void Restore(Window w)
    {
        try
        {
            if (!File.Exists(FilePath)) return;
            var s = JsonSerializer.Deserialize<Saved>(File.ReadAllText(FilePath));
            if (s == null || s.Width < 300 || s.Height < 200) return;
            var vl = SystemParameters.VirtualScreenLeft; var vt = SystemParameters.VirtualScreenTop;
            var vw = SystemParameters.VirtualScreenWidth; var vh = SystemParameters.VirtualScreenHeight;
            if (s.Left + 100 > vl + vw || s.Top + 50 > vt + vh || s.Left + s.Width < vl + 100 || s.Top < vt - 20) return;
            w.WindowStartupLocation = WindowStartupLocation.Manual;
            w.Left = s.Left; w.Top = s.Top; w.Width = s.Width; w.Height = s.Height;
            if (s.Maximized) w.WindowState = WindowState.Maximized;
        }
        catch { }
    }

    public static void Save(Window w)
    {
        try
        {
            var r = w.WindowState == WindowState.Normal ? new Rect(w.Left, w.Top, w.Width, w.Height) : w.RestoreBounds;
            if (r.IsEmpty || r.Width < 300) return;
            File.WriteAllText(FilePath, JsonSerializer.Serialize(new Saved(r.Left, r.Top, r.Width, r.Height, w.WindowState == WindowState.Maximized)));
        }
        catch { }
    }
}
