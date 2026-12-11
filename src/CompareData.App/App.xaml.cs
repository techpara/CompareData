using System.Windows;
using CompareData.App.Services;

namespace CompareData.App;

public partial class App : Application
{
    SingleInstance? _single;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        System.Text.Json.Nodes.JsonObject? request;
        try { request = CommandLine.Handle(e.Args); }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "CompareData", MessageBoxButton.OK, MessageBoxImage.Error);
            Shutdown();
            return;
        }
        if (request == null) { Shutdown(); return; }   // e.g. --select-left: nothing to show

        // Hand the request to a running window, or become that window.
        var json = request.ToJsonString();
        for (int attempt = 0; attempt < 3 && _single == null; attempt++)
        {
            _single = SingleInstance.TryAcquire();
            if (_single != null) break;
            if (SingleInstance.TrySend(json)) { Shutdown(); return; }
        }
        if (_single == null) { Shutdown(); return; }

        // Keep the Explorer menu pointing at this exe (it may have been moved or rebuilt).
        try { if (Store.ContextMenuEnabled) ShellMenu.Register(); else ShellMenu.Unregister(); } catch { }

        DispatcherUnhandledException += (_, ex) =>
        {
            MessageBox.Show(ex.Exception.Message, "CompareData", MessageBoxButton.OK, MessageBoxImage.Error);
            ex.Handled = true;
        };

        var window = new MainWindow();
        MainWindow = window;
        window.Queue(json);
        _single.MessageReceived += msg => Dispatcher.BeginInvoke(() => { window.Queue(msg); window.BringToFront(); });
        window.Show();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _single?.Dispose();
        base.OnExit(e);
    }
}
