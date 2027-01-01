using System.ComponentModel;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using CompareData.App.Bridge;
using CompareData.App.Services;

namespace CompareData.App;

public partial class MainWindow : Window
{
    /// <summary>Virtual host the wwwroot folder is served from.</summary>
    public const string Host = "comparedata.local";

    PageBridge? _bridge;
    readonly List<string> _pending = [];
    bool _pageReady;
    WindowState _restoreState = WindowState.Normal;
    public bool AllowClose { get; set; }
    System.Windows.Threading.DispatcherTimer? _closeTimer;

    void ForceClose(object? s, EventArgs e) { _closeTimer?.Stop(); AllowClose = true; Close(); }

    /// <summary>The page's answer to "closing": close now, or stay open (user cancelled).</summary>
    public void CloseAnswer(bool close)
    {
        _closeTimer?.Stop();
        if (close) { AllowClose = true; Close(); }
    }

    public MainWindow()
    {
        InitializeComponent();
        DarkTitleBar.Install(this);
        AppIconService.Attach(this);
        WindowPlacement.Restore(this);
        if (WindowState != WindowState.Minimized) _restoreState = WindowState;
        StateChanged += (_, _) => { if (WindowState != WindowState.Minimized) _restoreState = WindowState; };
        Loaded += async (_, _) => await InitWebAsync();
    }

    /// <summary>A request from the command line or another start ({type:'open'|'show'|'left'}); sent once the page is ready.</summary>
    public void Queue(string json)
    {
        if (_pageReady && _bridge != null) _bridge.Event("request", JsonNode.Parse(json));
        else _pending.Add(json);
    }

    public void PageReady()
    {
        _pageReady = true;
        foreach (var j in _pending) _bridge?.Event("request", JsonNode.Parse(j));
        _pending.Clear();
    }

    async Task InitWebAsync()
    {
        string root;
        try { root = UnpackWebRoot(); }
        catch (Exception ex) { ShowError("Could not unpack the CompareData page: " + ex.Message); return; }
        Web.DefaultBackgroundColor = System.Drawing.ColorTranslator.FromHtml(new Techpara.Common.ThemeFile().Load().Colour("Ground"));
        try
        {
            var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CompareData", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, data);
            await Web.EnsureCoreWebView2Async(env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowError("CompareData needs the Microsoft Edge WebView2 Runtime (normally part of Windows 10/11).");
            return;
        }
        catch (Exception ex) { ShowError("Could not start the web view: " + ex.Message); return; }

        var core = Web.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;     // the page has its own menus
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;  // F5 / Ctrl+R / Ctrl+F belong to the page
        core.Settings.IsZoomControlEnabled = false;
        core.SetVirtualHostNameToFolderMapping(Host, root, CoreWebView2HostResourceAccessKind.Allow);

        _bridge = new PageBridge(this, core);
        core.NewWindowRequested += (_, a) => { a.Handled = true; FileOps.OpenPath(a.Uri); };
        core.NavigationStarting += (_, a) =>
        {
            if (a.Uri.StartsWith($"https://{Host}/", StringComparison.OrdinalIgnoreCase) || a.Uri.StartsWith("about:", StringComparison.OrdinalIgnoreCase)) return;
            a.Cancel = true;   // e.g. a file dropped outside a drop zone
        };
        core.NavigationCompleted += (_, a) =>
        {
            if (!a.IsSuccess && a.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                ShowError("Could not load the CompareData page (" + a.WebErrorStatus + "). Restart CompareData.");
        };
        core.ProcessFailed += (_, a) => { if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) ShowError("The web view stopped — restart CompareData."); };
        await core.AddScriptToExecuteOnDocumentCreatedAsync(SharedLook.PageScript());
        core.Navigate($"https://{Host}/index.html");
    }

    static string UnpackWebRoot()
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CompareData", "wwwroot");
        Directory.CreateDirectory(dir);
        var asm = typeof(MainWindow).Assembly;
        foreach (var name in asm.GetManifestResourceNames())
        {
            if (!name.StartsWith("wwwroot/", StringComparison.Ordinal)) continue;
            var target = Path.Combine(dir, name["wwwroot/".Length..].Replace('/', '\\'));
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            using var src = asm.GetManifestResourceStream(name)!;
            using var dst = File.Create(target);
            src.CopyTo(dst);
        }
        if (!File.Exists(Path.Combine(dir, "index.html"))) throw new FileNotFoundException("index.html is not embedded in CompareData.exe — run build.cmd again.");
        return dir;
    }

    void ShowError(string text)
    {
        Status.Text = text;
        Web.Visibility = Visibility.Collapsed;
    }

    public void BringToFront()
    {
        if (!IsVisible) Show();
        if (WindowState == WindowState.Minimized) WindowState = _restoreState;
        Activate();
        Topmost = true; Topmost = false;
        Focus();
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        WindowPlacement.Save(this);
        // Unsaved text edits: let the page ask first.
        if (!AllowClose && _pageReady && _bridge != null)
        {
            e.Cancel = true;
            _bridge.Event("closing", null);
            // If the page doesn't answer (stuck), close anyway.
            _closeTimer ??= new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
            _closeTimer.Tick -= ForceClose; _closeTimer.Tick += ForceClose;
            _closeTimer.Start();
            return;
        }
        base.OnClosing(e);
    }

    protected override void OnClosed(EventArgs e)
    {
        _bridge?.Dispose();
        base.OnClosed(e);
        Application.Current.Shutdown();
    }
}
