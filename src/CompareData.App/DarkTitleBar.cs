using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace CompareData.App
{
    /// <summary>
    /// Dark title bar (Windows 10 1809+/11) for a dark-themed app: the main window before it is shown,
    /// every other window (dialogs, viewers) when it loads. Windows keeps a light title bar otherwise.
    /// </summary>
    internal static class DarkTitleBar
    {
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
        private static bool _installed;

        public static void Install(Window main)
        {
            main.SourceInitialized += (_, __) => Apply(main);
            if (_installed) return;
            _installed = true;
            EventManager.RegisterClassHandler(typeof(Window), FrameworkElement.LoadedEvent,
                new RoutedEventHandler((s, e) => { if (s is Window w) Apply(w); }));
        }

        public static void Apply(Window w)
        {
            try
            {
                var h = new WindowInteropHelper(w).Handle;
                if (h == IntPtr.Zero) return;
                int on = 1;
                if (DwmSetWindowAttribute(h, 20, ref on, sizeof(int)) != 0) DwmSetWindowAttribute(h, 19, ref on, sizeof(int));
            }
            catch { }
        }
    }
}
