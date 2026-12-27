using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace CompareData.App
{
    /// <summary>
    /// Window/taskbar icon choice (6 designs in Resources/Icons). Attach(window) in the MainWindow constructor;
    /// the picker opens from the title-bar menu ("Settings...") or Ctrl+Shift+I. The choice is remembered per user.
    /// The .exe file icon in Explorer is baked at build time (app.ico) and does not change.
    /// </summary>
    internal static class AppIconService
    {
        public const int Count = 6;
        public static readonly string[] Names = { "Original", "Sunset", "Forest", "Violet", "Rose", "Graphite" };

        private const int WM_SYSCOMMAND = 0x0112;
        private const int MenuId = 0xA010;
        private const int MF_SEPARATOR = 0x800;

        [DllImport("user32.dll")] private static extern IntPtr GetSystemMenu(IntPtr hWnd, bool bRevert);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool AppendMenu(IntPtr hMenu, int flags, int id, string text);

        private static string FilePath => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CompareData", "appicon.txt");

        public static int Current
        {
            get
            {
                try { if (int.TryParse(File.ReadAllText(FilePath).Trim(), out var n) && n >= 1 && n <= Count) return n; } catch { }
                return 1;
            }
        }

        public static BitmapImage Load(int n) =>
            new BitmapImage(new Uri("pack://application:,,,/Resources/Icons/icon" + n + ".png", UriKind.Absolute));

        /// <summary>Remembers the choice and applies it to the window.</summary>
        public static bool Set(Window w, int n)
        {
            if (n < 1 || n > Count) return false;
            bool changed = n != Current;
            try { Directory.CreateDirectory(Path.GetDirectoryName(FilePath)); File.WriteAllText(FilePath, n.ToString()); } catch { }
            Apply(w, n);
            // Explorer's menu entries carry the icon, so rewrite them with the new one.
            if (changed)
                System.Threading.Tasks.Task.Run(() => { try { if (Services.ShellMenu.IsRegistered) Services.ShellMenu.Register(); } catch { } });
            return changed;
        }

        private static readonly string?[] _uris = new string?[Count + 1];

        /// <summary>The icon as a data: URI (cached), for pages that draw their own picker. Null if the resource is missing.</summary>
        public static string? DataUri(int n)
        {
            if (n < 1 || n > Count) return null;
            lock (_uris)
            {
                if (_uris[n] != null) return _uris[n];
                try
                {
                    var info = Application.GetResourceStream(new Uri("pack://application:,,,/Resources/Icons/icon" + n + ".png", UriKind.Absolute));
                    if (info == null) return null;
                    using (var ms = new MemoryStream())
                    {
                        info.Stream.CopyTo(ms);
                        return _uris[n] = "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
                    }
                }
                catch { return null; }
            }
        }

        /// <summary>
        /// The chosen icon as a .ico file (a 256 px PNG inside an ICO container) under %LocalAppData%\CompareData\icons,
        /// for Explorer's right-click menu. The file name carries the number so Explorer never shows a cached older icon.
        /// Returns null if it cannot be written (callers then fall back to the exe's own icon).
        /// </summary>
        public static string? IcoPath()
        {
            try
            {
                int n = Current;
                var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CompareData", "icons");
                var path = Path.Combine(dir, "app-" + n + ".ico");
                if (File.Exists(path)) return path;
                byte[] png;
                using (var ms = new MemoryStream())
                {
                    Application.GetResourceStream(new Uri("pack://application:,,,/Resources/Icons/icon" + n + ".png", UriKind.Absolute)).Stream.CopyTo(ms);
                    png = ms.ToArray();
                }
                // PNG IHDR: width at byte 16, height at byte 20 (big-endian). ICO uses 0 for 256.
                int w = 256, h = 256;
                if (png.Length > 24)
                {
                    w = (png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19];
                    h = (png[20] << 24) | (png[21] << 16) | (png[22] << 8) | png[23];
                }
                Directory.CreateDirectory(dir);
                var tmp = path + "." + Environment.ProcessId + ".tmp";
                using (var bw = new BinaryWriter(File.Create(tmp)))
                {
                    bw.Write((short)0); bw.Write((short)1); bw.Write((short)1);      // ICONDIR: reserved, type icon, 1 image
                    bw.Write((byte)(w >= 256 ? 0 : w)); bw.Write((byte)(h >= 256 ? 0 : h)); // size (0 = 256)
                    bw.Write((byte)0); bw.Write((byte)0);                            // no palette, reserved
                    bw.Write((short)1); bw.Write((short)32);                         // planes, bits per pixel
                    bw.Write(png.Length); bw.Write(22);                              // image size, offset
                    bw.Write(png);
                }
                File.Move(tmp, path, true);
                return path;
            }
            catch { return null; }
        }

        public static void Apply(Window w, int n)
        {
            try { w.Icon = Load(n); } catch { }
        }

        public static void Attach(Window w)
        {
            try
            {
                Apply(w, Current);
                w.SourceInitialized += (_, __) =>
                {
                    var src = (HwndSource)PresentationSource.FromVisual(w);
                    var menu = GetSystemMenu(src.Handle, false);
                    AppendMenu(menu, MF_SEPARATOR, 0, null);
                    AppendMenu(menu, 0, MenuId, "Settings...");
                    src.AddHook((IntPtr h, int msg, IntPtr wp, IntPtr lp, ref bool handled) =>
                    {
                        if (msg == WM_SYSCOMMAND && ((int)wp & 0xFFF0) == MenuId) { handled = true; ShowSettings(w); }
                        return IntPtr.Zero;
                    });
                };
                w.PreviewKeyDown += (_, e) =>
                {
                    if (e.Key == Key.I && Keyboard.Modifiers == (ModifierKeys.Control | ModifierKeys.Shift)) { e.Handled = true; ShowSettings(w); }
                };
            }
            catch { }
        }

        public static void ShowSettings(Window owner)
        {
            var bg = new SolidColorBrush(Color.FromRgb(0x1E, 0x1E, 0x22));
            var tile = new SolidColorBrush(Color.FromRgb(0x2B, 0x2B, 0x30));
            var accent = new SolidColorBrush(Color.FromRgb(0x4D, 0xA3, 0xFF));
            var grid = new UniformGrid { Columns = 3 };
            var dlg = new Window
            {
                Title = "Settings", Owner = owner, WindowStartupLocation = WindowStartupLocation.CenterOwner,
                SizeToContent = SizeToContent.WidthAndHeight, ResizeMode = ResizeMode.NoResize,
                Background = bg, Foreground = Brushes.White, ShowInTaskbar = false
            };
            for (int i = 1; i <= Count; i++)
            {
                int n = i;
                var panel = new StackPanel();
                var img = new Image { Source = Load(n), Width = 96, Height = 96 };
                RenderOptions.SetBitmapScalingMode(img, BitmapScalingMode.HighQuality);
                panel.Children.Add(img);
                panel.Children.Add(new TextBlock { Text = Names[n - 1], HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 6, 0, 0), Foreground = Brushes.White });
                var b = new Button
                {
                    Content = panel, Margin = new Thickness(4), Padding = new Thickness(8), Background = tile,
                    BorderBrush = n == Current ? accent : Brushes.Transparent, BorderThickness = new Thickness(2), Foreground = Brushes.White
                };
                b.Click += (_, __) =>
                {
                    Set(owner, n);
                    foreach (var other in grid.Children.OfType<Button>()) other.BorderBrush = Brushes.Transparent;
                    b.BorderBrush = accent;
                };
                grid.Children.Add(b);
            }
            var close = new Button { Content = "Close", IsCancel = true, Padding = new Thickness(16, 5, 16, 5), HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 10, 0, 0) };
            var root = new StackPanel { Margin = new Thickness(16) };
            root.Children.Add(new TextBlock { Text = "App icon", FontSize = 16, FontWeight = FontWeights.SemiBold, Foreground = Brushes.White });
            root.Children.Add(new TextBlock { Text = "Pick an icon for the window and taskbar. The .exe file icon in Explorer stays as built.", Foreground = Brushes.Gray, Margin = new Thickness(0, 2, 0, 10) });
            root.Children.Add(grid);
            root.Children.Add(close);
            dlg.Content = root;
            dlg.ShowDialog();
        }
    }
}
