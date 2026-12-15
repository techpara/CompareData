using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using CompareData.App.Services;

namespace CompareData.App.Bridge;

/// <summary>
/// Messages between the page and the app. The page sends { id, method, args } (args is an object) and gets back
/// { id, ok, result | error }. The app also sends { event, data } (requests from the command line, progress, drops).
/// Files dropped on the page arrive via postMessageWithAdditionalObjects so their real paths are known.
/// </summary>
public sealed class PageBridge : IDisposable
{
    readonly MainWindow _win;
    readonly CoreWebView2 _web;
    readonly ConcurrentDictionary<string, CancellationTokenSource> _jobs = new();

    public PageBridge(MainWindow win, CoreWebView2 web)
    {
        _win = win;
        _web = web;
        web.WebMessageReceived += OnMessage;
    }

    public void Event(string name, JsonNode? data) => Post(new JsonObject { ["event"] = name, ["data"] = data });

    void Post(JsonObject msg)
    {
        var json = msg.ToJsonString();
        if (_win.Dispatcher.CheckAccess()) Send(json);
        else _win.Dispatcher.BeginInvoke(() => Send(json));
    }

    void Send(string json)
    {
        try { _web.PostWebMessageAsJson(json); } catch { }
    }

    async void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith($"https://{MainWindow.Host}/", StringComparison.OrdinalIgnoreCase)) return;
        JsonNode? node;
        try { node = JsonNode.Parse(e.WebMessageAsJson); } catch { return; }
        if (node is not JsonObject msg) return;

        // Dropped files: { drop: 'target-id' } plus the File objects.
        if (msg["drop"] is JsonNode dropTarget)
        {
            var paths = new JsonArray();
            try
            {
                if (e.AdditionalObjects != null)
                    foreach (var o in e.AdditionalObjects)
                        if (o is CoreWebView2File f && !string.IsNullOrEmpty(f.Path)) paths.Add(f.Path);
            }
            catch { }
            Event("drop", new JsonObject { ["target"] = dropTarget.DeepClone(), ["paths"] = paths });
            return;
        }

        int id = 0;
        try { id = (int?)msg["id"] ?? 0; } catch { return; }
        string method; try { method = (string?)msg["method"] ?? ""; } catch { return; }
        var args = msg["args"] as JsonObject ?? new JsonObject();
        var reply = new JsonObject { ["id"] = id };
        try
        {
            reply["result"] = await Handle(method, args);
            reply["ok"] = true;
        }
        catch (OperationCanceledException)
        {
            reply["ok"] = false;
            reply["error"] = "Cancelled";
        }
        catch (Exception ex)
        {
            reply["ok"] = false;
            reply["error"] = ex.Message;
        }
        Post(reply);
    }

    async Task<JsonNode?> Handle(string method, JsonObject a)
    {
        string S(string k) => (string?)a[k] ?? "";
        bool B(string k) => a[k] is JsonValue v && v.TryGetValue<bool>(out var b) && b;
        long L(string k) => a[k] is JsonValue v && v.TryGetValue<double>(out var d) ? (long)d : 0;

        switch (method)
        {
            case "ready": _win.PageReady(); return null;
            case "closeAnswer": _win.CloseAnswer(B("close")); return null;
            case "setTitle": _win.Title = S("title"); return null;

            case "store.get": return Store.Read(S("name"));
            case "store.set": { var n = S("name"); var t = S("text"); await Task.Run(() => Store.Write(n, t)); return null; }

            case "menu.state":
            {
                var left = LeftSide.Get();
                return new JsonObject
                {
                    ["registered"] = ShellMenu.IsRegistered,
                    ["left"] = left == null ? null : new JsonObject { ["path"] = left.Path, ["isDir"] = left.IsDir, ["time"] = left.Time },
                };
            }
            case "menu.set": if (B("on")) ShellMenu.Register(); else ShellMenu.Unregister(); return null;
            case "left.set": LeftSide.Set(S("path")); return null;
            case "left.clear": LeftSide.Clear(); return null;

            case "info": { var arr = a["paths"] as JsonArray ?? []; var ps = arr.Select(x => (string?)x ?? "").ToList(); return await Task.Run(() => FileOps.Info(ps)); }
            case "list": { var p = S("path"); return await Task.Run(() => FileOps.List(p)); }

            case "folders.compare":
            {
                var job = S("job");
                var cts = new CancellationTokenSource();
                if (!string.IsNullOrEmpty(job)) _jobs[job] = cts;
                var opts = new FolderCompare.Options(
                    S("left"), S("right"), S("mode"),
                    (a["excludes"] as JsonArray ?? []).Select(x => (string?)x ?? "").Where(x => x.Trim().Length > 0).ToList(),
                    B("skipHidden"), a["rules"] as JsonObject);
                try
                {
                    return await Task.Run(() => FolderCompare.Run(opts, cts.Token,
                        text => Event("progress", new JsonObject { ["job"] = job, ["text"] = text })));
                }
                finally { _jobs.TryRemove(job, out _); }
            }
            case "cancel": if (_jobs.TryGetValue(S("job"), out var c)) c.Cancel(); return null;

            case "xlsx.read": { var p = S("path"); return await Task.Run(() => XlsxReader.Read(p)); }
            case "text.read": { var p = S("path"); return await Task.Run(() => FileOps.ReadText(p)); }
            case "text.save":
            {
                var p = S("path"); var t = S("text"); var enc = S("encoding"); var bom = B("bom"); var eol = S("eol");
                var bk = Backup(a);
                return await Task.Run(() => { if (bk != null) FileOps.Backup(p, bk.Value.style, bk.Value.folder); return FileOps.SaveText(p, t, enc, bom, eol); });
            }
            case "image.read": { var p = S("path"); return await Task.Run(() => FileOps.ReadImage(p)); }
            case "bytes.read": { var p = S("path"); var off = L("offset"); var n = (int)L("count"); return await Task.Run(() => FileOps.ReadBytes(p, off, n)); }
            case "bytes.diff":
            {
                var l = S("left"); var r = S("right");
                return await Task.Run(() => FileOps.ByteRanges(l, r));
            }

            case "copy": { var s = S("src"); var d = S("dst"); var bk = Backup(a); await Task.Run(() => FileOps.Copy(s, d, bk)); return null; }
            case "openWithCmd": FileOps.RunCommand(S("cmd"), S("path")); return null;
            case "recycle": { var p = S("path"); await Task.Run(() => FileOps.Recycle(p)); return null; }
            case "reveal": FileOps.Reveal(S("path")); return null;
            case "open": FileOps.OpenPath(S("path")); return null;
            case "openWith": FileOps.OpenWith(S("path")); return null;
            case "rename": { var p = S("path"); var n = S("name"); return await Task.Run(() => FileOps.Rename(p, n)); }
            case "attrs.get": { var p = S("path"); return await Task.Run(() => FileOps.GetAttrs(p)); }
            case "attrs.set":
            {
                var p = S("path"); bool? F(string k) => a[k] is JsonValue v && v.TryGetValue<bool>(out var x) ? x : null;
                var ro = F("readOnly"); var hi = F("hidden"); var sy = F("system"); var ar = F("archive"); var rec = B("recurse");
                await Task.Run(() => FileOps.SetAttrs(p, ro, hi, sy, ar, rec)); return null;
            }
            case "touch": { var p = S("path"); var t = L("time"); var rec = B("recurse"); await Task.Run(() => FileOps.Touch(p, t, rec)); return null; }
            case "mkdir": { var p = S("path"); await Task.Run(() => FileOps.NewFolder(p)); return null; }
            case "sameContent": { var l = S("left"); var r = S("right"); return await Task.Run(() => FileOps.SameContent(l, r)); }
            case "properties": FileOps.Properties(S("path")); return null;
            case "cmdHere": FileOps.CommandPrompt(S("path")); return null;

            case "pickFile": return PickFile(S("initial"));
            case "pickFolder": return PickFolder(S("initial"));
            case "pickSaveFile": return PickSaveFile(S("initial"));
            case "clip.get": return Clipboard.ContainsText() ? Clipboard.GetText() : "";
            case "clip.set": Clipboard.SetText(S("text")); return null;
            case "log.write": { var lp = S("path"); var lt = S("text"); var ap = B("append"); await Task.Run(() => { var dir = Path.GetDirectoryName(lp); if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir); if (ap) File.AppendAllText(lp, lt); else File.WriteAllText(lp, lt); }); return null; }
            case "temp.write": { var n = S("name"); var t = S("text"); return await Task.Run(() => FileOps.WriteTemp(n, t)); }
        }
        throw new InvalidOperationException("Unknown method: " + method);
    }

    static (string style, string folder)? Backup(JsonObject a)
    {
        if (a["backup"] is not JsonObject b) return null;
        return ((string?)b["style"] ?? "~ext", (string?)b["folder"] ?? "");
    }

    string? PickFile(string initial)
    {
        var d = new Microsoft.Win32.OpenFileDialog { CheckFileExists = true };
        var dir = FileOps.ExistingDir(initial);
        if (dir != null) d.InitialDirectory = dir;
        return d.ShowDialog(_win) == true ? d.FileName : null;
    }

    string? PickSaveFile(string initial)
    {
        var d = new Microsoft.Win32.SaveFileDialog { OverwritePrompt = true, FileName = Path.GetFileName(initial) };
        var dir = FileOps.ExistingDir(initial);
        if (dir != null) d.InitialDirectory = dir;
        return d.ShowDialog(_win) == true ? d.FileName : null;
    }

    string? PickFolder(string initial)
    {
        var d = new Microsoft.Win32.OpenFolderDialog();
        var dir = FileOps.ExistingDir(initial);
        if (dir != null) d.InitialDirectory = dir;
        return d.ShowDialog(_win) == true ? d.FolderName : null;
    }

    public void Dispose()
    {
        foreach (var c in _jobs.Values) c.Cancel();
    }
}
