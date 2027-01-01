# CompareData — notes for Claude

Beyond Compare–style compare tool. Its structure copies ProjectHub: .NET 10 WPF with WebView2, and `build.cmd` produces a single exe in `dist\`.

## Layout
- `src/CompareData.App/` is the only project.
  - `App.xaml.cs`: parses the command line (`Services/CommandLine.cs`) and enforces a single instance (mutex plus named pipe `CompareData.v1.<user>.pipe`). A second start sends its request as JSON over the pipe and exits.
  - `MainWindow.xaml.cs`: hosts WebView2. It unpacks the embedded `wwwroot/**` to `%LocalAppData%\CompareData\wwwroot` and serves it at `https://comparedata.local/`. It queues requests until the page calls `ready`. On close it asks the page first through the `closing` event, which handles unsaved edits; if the page doesn't answer within 3 s, it force-closes.
  - `Bridge/PageBridge.cs`: RPC. The page sends `{id, method, args}` and gets back `{id, ok, result|error}`. The app pushes events as `{event, data}` (`request`, `progress`, `drop`, `closing`).
  - `Bridge/FolderCompare.cs`: the recursive compare job (rules quick/size/content, exclude patterns, progress, cancel).
  - `Bridge/Archives.cs`: archives as virtual folders. `PageBridge` maps every incoming path through `Archives.Resolve` (unpacks to a cache keyed by path+size+mtime), so the page keeps using paths like `a.zip\sub\f.txt`. Writes inside archives are refused (`ThrowIfInside`). zip/tar/gz are framework code, 7z/rar/bz2/xz use SharpCompress. Type is sniffed from header bytes.
  - `Bridge/FileOps.cs`: text read/save (keeps encoding and EOL), backups, image read (non-browser formats converted to PNG), byte ranges, copy, recycle, open with.
  - `Services/ShellMenu.cs`: Explorer verbs under HKCU. `Refresh()` rewrites the dynamic "Compare to 'x'" verb whenever the left side changes (`Services/LeftSide.cs`, `left.json`).
  - `Services/GitIntegration.cs`: `--git-register` sets the global git config for difftool/mergetool "comparedata"; `--compare-head` exports the HEAD version (temp file, or `git archive` zip for folders). `--difftool`/`--mergetool` requests carry a `wait` id: that process never becomes the window, it hands the request over (or relaunches itself with `--request <base64>`) and blocks on a named event that the page sets via `wait.done` when the tab closes. Mergetool is three-way (`--merge LEFT RIGHT BASE [OUT]` opens the same view): left = LOCAL, right = REMOTE, base = BASE, output = MERGED, which only the page writes (`ReadOriginal` keeps the conflicted bytes to restore if the merge is abandoned); exit 0 only if the user confirms "resolved".
  - `Services/Store.cs`: `settings.json` and `sessions.json` in `%AppData%\CompareData`. The page owns their content. C# only reads a few flags (contextMenu, menu*).
- `wwwroot/`: plain JS, with no build step and no framework.
  - `app.js`: helpers, `rpc`, `ui` (modals and menus), Settings, Sessions, VList (virtual list), Tabs, Home, App, menubar and keys.
  - `diff.js`: line diff (patience anchors plus Myers) and word diff. It also runs in Node for tests.
  - `folder.js`, `text.js`, `table.js`, `data.js`, `picture.js`, `hex.js`: one view each, registered in `Views`.
  - `merge.js`: three-way merge view (left/base/right on top, output below). `Diff.merge3` in diff.js returns regions (stable/left/right/both/conflict); each region carries a `choice` (left/right/base/lr/rl/custom, null = unresolved conflict). Unresolved conflicts are saved with `<<<<<<<` markers after a confirm. Extra paths (`base`, `out`) travel as the third constructor arg and in sessions/lastTabs.
  - `data.js`: structural compare of JSON/XML/YAML/.reg. Own parsers build a key-sorted tree, `mergeTrees` aligns the two. Parsers and merge also run in Node (XML needs a DOMParser, e.g. @xmldom/xmldom).
  - `options.js`: the Options window. Sections are listed in `SECTIONS`, and the defaults are in `DEFAULTS` in app.js.

## Gotchas
- VList rows are rebuilt by `refresh()`. Don't call it from a mousedown handler, because that swallows dblclick. Restyle rows in place instead (see `TextView.setCaret`).
- Explorer starts one process per selected item for "Compare Selected" (MultiSelectModel=Document). `CommandLine.Collect` gathers them through `pending.txt` and a mutex.
- Building can't happen in the cloud sandbox (nuget is blocked). Compile-check the non-WPF C# against stubs and test the UI in headless Chrome with a mock `chrome.webview`.

## Shared look (Techpara.Common)

- The app references `..\SharedKit\Code\desktop`. `SharedLook.cs` says which shared colour each CSS variable of the page gets; the theme is read from `%AppData%\Techpara\theme.json` at start-up and set before the page's own scripts run.
- In the page, use the CSS variables, not fixed greys or blues. Their values in the page are only a fallback (the page also runs without the app).
