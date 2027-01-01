using System.Windows;

namespace CompareData.App
{
    /// <summary>
    /// Title bar in the shared look: the main window before it is shown,
    /// every other window (dialogs, viewers) when it loads. Windows keeps a light title bar otherwise.
    /// </summary>
    internal static class DarkTitleBar
    {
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
            Techpara.Common.Wpf.TitleBar.Refresh(w);
        }
    }
}
