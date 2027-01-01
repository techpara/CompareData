using System.Windows;
using CompareData.App.Services;

namespace CompareData.App;

public partial class App : Application
{
    SingleInstance? _single;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        Techpara.Common.Wpf.AppTheme.ApplySaved(this);

        System.Text.Json.Nodes.JsonObject? request;
        try { request = CommandLine.Handle(e.Args); }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "CompareData", MessageBoxButton.OK, MessageBoxImage.Error);
            Shutdown();
            return;
        }
        if (request == null) { Shutdown(); return; }   // e.g. --select-left: nothing to show

        // git difftool/mergetool: this process must stay alive until the tab is closed (git removes its temp files
        // when we exit), so it never becomes the window itself: it hands the request over (starting a window if none
        // runs) and waits. A relaunched window (--request) just shows the request.
        var json = request.ToJsonString();
        var waitId = e.Args.Length > 0 && e.Args[0] == "--request" ? null : (string?)request["wait"];
        if (waitId != null) { WaitForTab(waitId, json); return; }

        // Hand the request to a running window, or become that window.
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

    void WaitForTab(string id, string json)
    {
        using var done = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.ManualReset, GitIntegration.DoneName(id));
        using var ok = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.ManualReset, GitIntegration.OkName(id));
        bool delivered = SingleInstance.TrySend(json, 1500);
        if (!delivered)
        {
            // No window yet: start one that opens the request (it wins the single-instance mutex).
            try
            {
                var psi = new System.Diagnostics.ProcessStartInfo(Environment.ProcessPath!) { UseShellExecute = false };
                psi.ArgumentList.Add("--request");
                psi.ArgumentList.Add(Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(json)));
                System.Diagnostics.Process.Start(psi)?.Dispose();
            }
            catch (Exception ex) { MessageBox.Show(ex.Message, "CompareData", MessageBoxButton.OK, MessageBoxImage.Error); }
        }
        // Wait for the page to report the tab closed. If the window goes away (closed, crashed) stop waiting.
        var start = Environment.TickCount64;
        bool seen = false, finished = false;
        while (!(finished = done.WaitOne(500)))
        {
            if (SingleInstance.IsRunning) seen = true;
            else if (seen || Environment.TickCount64 - start > 30000) break;
        }
        bool resolved = finished && ok.WaitOne(0);
        bool merge = CommandLine.MergedPath != null;
        if (merge && !resolved) GitIntegration.RestoreMerged(CommandLine.MergedPath!, CommandLine.MergedOriginal);
        // Diff: always 0. Merge: 0 only when the user marked it resolved (mergetool.comparedata.trustExitCode).
        Shutdown(merge && !resolved ? 1 : 0);
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _single?.Dispose();
        base.OnExit(e);
    }
}
