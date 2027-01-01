# CompareData

Side-by-side compare for folders, text files, pictures and binary files, in the style of Beyond Compare.
It is a Windows desktop app (.NET 10 WPF with a WebView2 UI) and adds its own items to the Explorer right-click menu.

## Build and run

```
build.cmd        → dist\CompareData.exe (single file, needs the .NET 10 desktop runtime)
run.cmd          → starts dist\CompareData.exe (builds it first if missing)
```

Start `CompareData.exe` once after building. On that first start it registers the Explorer menu for your user (no admin needed).

## Explorer menu

| Item | What it does |
|---|---|
| **Select Left Side to Compare** | Remembers the file or folder you right-clicked. |
| **Select Left Folder for Compare** | Right-click empty space inside a folder (the folder background): remembers that folder. Also on drives. |
| **Compare to 'name'** | Shown once a left side is remembered, on items of the same kind (file ↔ file, folder ↔ folder; for a folder also on drives and the folder background). Opens the compare. |
| **Compare Selected** | Select two items, right-click and compare them directly. Each item can be turned off in Options → Startup. |

On Windows 11 these items are under **Show more options** (or press Shift+F10).
In Directory Opus, the same entries appear in the right-click menu. You can also call the exe from a button with the command-line options below.

Command line:

```
CompareData.exe <left> <right>        open a compare (kind detected)
CompareData.exe <path>                open with one side filled
CompareData.exe --select-left <path>  remember the left side
CompareData.exe --compare-to <path>   compare with the remembered left side
CompareData.exe --register | --unregister   add or remove the Explorer menu
```

A second start never opens a second window. It passes its request to the running window, which opens a new tab.

## Views

- **Folder Compare**: recursive and aligned. Rules are Size + time (±2 s), Size, or Content. Filters are All / Diffs / Same / Orphans. A Skip box holds name filters such as `.git\; bin\; obj\; *.user` (a trailing `\` means folders only), and named presets are kept in Options → Tweaks. Copy left or right, Delete (to the Recycle Bin), Swap. Double-click a file to compare it.
- **Archive Compare**: zip, 7z, rar, tar, tgz (also jar, apk, nupkg, epub…) open as read-only virtual folders, so you can compare an archive with a folder or with another archive, and double-click files inside to diff them. Use the archive button beside Browse, drop one on a path box, or type `C:\x\a.zip` or `C:\x\a.zip\sub`. Archives are unpacked once into `%LocalAppData%\CompareData\archives` (cleaned after 3 days unused). docx, xlsx and pptx still open as documents/tables; right-click a pair in a folder compare → Open With → Compare as Archive to diff their internals.
  - **View menu**: 12 filters (Show All / Differences / Same / No Orphans / Left Newer / Right Orphans, …), and the folder structure modes Always Show Folders, Compare Files and Folder Structure, Only Compare Files, and Ignore Folder Structure (files are paired by name wherever they are). Also Ignore Unimportant Differences (differences in time only), Suppress Filters, Columns, Legend (Ctrl+Alt+L), Log and Toolbar.
  - **Right-click a row**: the menu acts on the side you clicked. Open Folder, Open/Close Subfolders, Set as Base Folder, Set as Base on Other Side, Open in New View, Compare To (F7), Align With (F6, pairs a left-only and a right-only item with different names), Open With ▸, Compare Contents (byte by byte), Copy/Move to Right or Left (Ctrl+R / Ctrl+L), Copy/Move to Folder, Delete (Recycle Bin), Rename (F2), Attributes, Touch, Exclude, New Folder (Ins), Copy Filename, Ignored, Refresh Selection, Synchronize ▸ (Update Left/Right/Both, Mirror to Left/Right) and Explorer ▸ (Open, Show in Explorer, Copy Full Path, Command Prompt, Properties).
- **Text Compare**: line diff with word highlights and an overview map. Filters are All / Diffs (with context lines) / Same; you can ignore whitespace or case. Next/Prev section (F8 / Shift+F8), copy a section (Alt+→ / Alt+←), and edit in place (double-click a line, Enter splits it, Esc cancels). Undo (Ctrl+Z), Find (Ctrl+F, F3), and Save (Ctrl+S), which keeps the original encoding and line endings.
  - **Select lines** with click and Shift+click on one side. **Right-click** for Align With (F7, then click the matching line on the other side), Isolate, Replacement (left text counts as equal to different right text), Copy to Left/Right (Ctrl+L / Ctrl+R), Copy Line to Left/Right (Ctrl+Shift+L / R), Increase/Decrease Indent (Ctrl+Shift+I / U), Cut/Copy/Paste/Delete lines, Select Section (Ctrl+D), Compare Selection to Clipboard, Ignored, Open File (Ctrl+O), Open Clipboard (Ctrl+Shift+V), Open With ▸, Save File (Ctrl+S), Save File As (F12) and Explorer ▸. Previous difference is Shift+F8 or Ctrl+↑.
- **Picture Compare**: Side by side, Difference, Swipe and Blend, with linked zoom and pan, a tolerance setting, and a count of changed pixels.
- **Hex Compare**: 16 bytes per row with differing bytes in red, Next/Prev difference, and go to offset.

Drag files or folders onto the Home tiles or anywhere in the window. Sessions are auto-saved and listed on the Home tab, grouped by date.

Keys: Ctrl+Tab switch tabs · Ctrl+W close tab · F5 reload · Esc closes a view (Options → Tweaks).

## Options

Use Tools → Options to open the Options window. It has a search box and these sections: Startup (Explorer menu), Tabs, Appearance (colors), Text Editing, Next Difference, Backups (abc.~txt, abc.bak, a backup folder, and more), File Operations (confirmations), Commands, Open With and Tweaks.

## Where things are stored

| What | Where |
|---|---|
| Settings, sessions, remembered left side, window position | `%AppData%\CompareData\` |
| WebView2 data and unpacked UI | `%LocalAppData%\CompareData\` |
| Explorer menu | `HKCU\Software\Classes\*\shell\CompareData.*` and `...\Directory\shell\CompareData.*` |

To remove CompareData, run `CompareData.exe --unregister` and then delete these folders.

## Shared look

Colours and font come from the theme shared by all Techpara apps. Change them with the **Theme** button in Project Hub (it opens the
Theme editor in TechparaGallery), press Save there, and restart this app.

Building needs the `SharedKit` folder next to this project's folder.
