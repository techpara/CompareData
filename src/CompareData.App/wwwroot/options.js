'use strict';
// Options window: searchable section list on the left, settings on the right, OK / Cancel / Apply.

const Options = {
  sections: [
    { id: 'startup', label: 'Startup', icon: '<circle cx="12" cy="13" r="7" fill="none" stroke="#8fd0a0" stroke-width="2.2"/><path d="M12 3v9" stroke="#8fd0a0" stroke-width="2.2"/>' },
    { id: 'tabs', label: 'Tabs', icon: '<rect x="3" y="6" width="18" height="14" fill="none" stroke="#ddd" stroke-width="1.8"/><rect x="3" y="4" width="8" height="4" fill="#e0a64a"/>' },
    { id: 'appearance', label: 'Appearance', icon: '<circle cx="12" cy="12" r="8" fill="#e0a64a"/><path d="M12 4v8l6.5 4.5A8 8 0 0 0 12 4z" fill="#5f8fe0"/><path d="M12 12 5.5 16.5A8 8 0 0 0 18.5 16.5z" fill="#e05a5a"/>' },
    { id: 'text', label: 'Text Editing', icon: '<path d="M6 3h9l4 4v14H6z" fill="#eee"/><path d="M9 17l8-8 2 2-8 8H9z" fill="#3a6fb0"/>' },
    { id: 'nextdiff', label: 'Next Difference', icon: '<circle cx="12" cy="12" r="8" fill="none" stroke="#5f8fe0" stroke-width="2"/><path d="M12 7v9M8 12l4 4 4-4" stroke="#5f8fe0" stroke-width="2" fill="none"/>' },
    { id: 'backups', label: 'Backups', icon: '<path d="M5 3h8l4 4v14H5z" fill="#eee"/><path d="M16 12h6M19 9v6" stroke="#5fc070" stroke-width="2.4"/>' },
    { id: 'fileops', label: 'File Operations', icon: '<path d="M12 3 22 20H2z" fill="#e0a64a"/><path d="M12 9v6M12 17v1.5" stroke="#222" stroke-width="2"/>' },
    { id: 'commands', label: 'Commands', icon: '<rect x="2" y="7" width="20" height="11" rx="1.5" fill="none" stroke="#ddd" stroke-width="1.7"/><path d="M5 10h2M9 10h2M13 10h2M17 10h2M6 14h12" stroke="#ddd" stroke-width="1.5"/>' },
    { id: 'openwith', label: 'Open With', icon: '<rect x="3" y="4" width="18" height="15" fill="none" stroke="#ddd" stroke-width="1.7"/><path d="M3 8h18" stroke="#5f8fe0" stroke-width="2"/><circle cx="17" cy="16" r="3" fill="#e0a64a"/>' },
    { id: 'tweaks', label: 'Tweaks', icon: '<circle cx="9" cy="9" r="4" fill="none" stroke="#e0a64a" stroke-width="2.4" stroke-dasharray="2 1.4"/><circle cx="16" cy="16" r="4" fill="none" stroke="#e0a64a" stroke-width="2.4" stroke-dasharray="2 1.4"/>' },
  ],

  async show(sectionId) {
    let state = {}; try { state = await rpc.call('menu.state'); } catch { }
    try { state.git = (await rpc.call('git.state')).registered; } catch { }
    const w = JSON.parse(JSON.stringify(Settings.v));   // working copy
    w.colors = { ...DEFAULTS.colors, ...(w.colors || {}) };
    let dirty = false;
    const mark = () => { dirty = true; apply.disabled = false; };

    // ---------- control helpers ----------
    const set = (k, v) => { w[k] = v; mark(); };
    const chk = (k, label, onchange) => h('label', { class: 'o-chk' }, h('input', { type: 'checkbox', checked: w[k] ? true : null, onchange: (e) => { set(k, e.target.checked); onchange && onchange(e.target.checked); } }), h('span', null, label));
    const num = (k, label, min, max, suffix) => h('div', { class: 'o-field' }, h('span', null, label), h('div', { class: 'o-inline' }, h('input', { type: 'number', min, max, value: w[k], style: { width: '90px' }, onchange: (e) => set(k, Math.max(min, Math.min(max, +e.target.value || min))) }), suffix ? h('span', null, suffix) : null));
    const sel = (k, label, opts) => h('div', { class: 'o-field' }, h('span', null, label), h('select', { onchange: (e) => set(k, e.target.value) }, ...opts.map(([v, l]) => h('option', { value: v, selected: w[k] === v ? true : null }, l))));
    const radios = (k, opts, disabledFn) => {
      const name = 'r' + uid();
      const box = h('div', { class: 'o-radios' }, ...opts.map(([v, l]) => h('label', { class: 'o-chk' }, h('input', { type: 'radio', name, checked: w[k] === v ? true : null, onchange: () => set(k, v) }), h('span', null, l))));
      if (disabledFn) box.refresh = () => box.classList.toggle('o-dis', disabledFn());
      return box;
    };
    // App icon choices (the app serves them as data: URIs); a click applies and saves at once.
    const iconPicker = () => {
      const box = h('div', { class: 'o-icons' });
      rpc.call('appicon.get').then((r) => {
        let cur = r.current;
        const btns = r.items.map((it) => {
          const b = h('button', { class: 'o-icon' + (it.n === cur ? ' sel' : ''), title: it.name,
            onclick: async () => { try { await rpc.call('appicon.set', { n: it.n }); cur = it.n; btns.forEach((x, i) => x.classList.toggle('sel', r.items[i].n === cur)); } catch (e) { ui.error(e); } } },
            h('img', { src: it.src, width: 64, height: 64 }), h('span', null, it.name));
          return b;
        });
        box.append(...btns);
      }).catch(() => { box.append(h('div', { class: 'o-note' }, 'Icons are not available.')); });
      return box;
    };
    const head = (t) => h('h2', null, t);
    const sub = (t) => h('h4', null, t);
    const note = (t) => h('div', { class: 'o-note' }, t);
    const hr = () => h('div', { class: 'o-hr' });
    const color = (k, label) => h('label', { class: 'o-color' }, h('input', { type: 'color', value: w.colors[k], oninput: (e) => { w.colors[k] = e.target.value; mark(); } }), h('span', null, label));

    // Editable table (Open With, Name Filter Presets).
    const table = (key, cols, newRow) => {
      const box = h('div', { class: 'o-table' });
      let selIdx = -1;
      const render = () => {
        box.innerHTML = '';
        const grid = h('div', { class: 'o-grid', style: { gridTemplateColumns: cols.map((c) => c.w || '1fr').join(' ') } },
          ...cols.map((c) => h('div', { class: 'o-th' }, c.label)));
        (w[key] || []).forEach((row, i) => {
          for (const c of cols) {
            const inp = h('input', { value: row[c.key] || '', placeholder: c.ph || '', spellcheck: 'false', class: i === selIdx ? 'sel' : '',
              onfocus: () => { selIdx = i; $$('input', grid).forEach((x) => x.classList.remove('sel')); $$(`input[data-r="${i}"]`, grid).forEach((x) => x.classList.add('sel')); },
              oninput: (e) => { row[c.key] = e.target.value; mark(); } });
            inp.dataset.r = i;
            grid.append(inp);
          }
        });
        if (!(w[key] || []).length) grid.append(h('div', { class: 'o-empty', style: { gridColumn: '1 / -1' } }, 'None yet — click + to add one.'));
        box.append(grid, h('div', { class: 'o-tbtns' },
          h('button', { class: 'btn', title: 'Add', onclick: () => { w[key] = [...(w[key] || []), newRow()]; selIdx = w[key].length - 1; mark(); render(); $$(`input[data-r="${selIdx}"]`, box)[0]?.focus(); } }, '+'),
          h('button', { class: 'btn', title: 'Remove selected', onclick: () => { if (selIdx < 0) return; w[key].splice(selIdx, 1); selIdx = -1; mark(); render(); } }, '−'),
          h('button', { class: 'btn', title: 'Move up', onclick: () => { if (selIdx > 0) { const a = w[key]; [a[selIdx - 1], a[selIdx]] = [a[selIdx], a[selIdx - 1]]; selIdx--; mark(); render(); } } }, '▲'),
          h('button', { class: 'btn', title: 'Move down', onclick: () => { const a = w[key]; if (selIdx >= 0 && selIdx < a.length - 1) { [a[selIdx + 1], a[selIdx]] = [a[selIdx], a[selIdx + 1]]; selIdx++; mark(); render(); } } }, '▼')));
      };
      render();
      return box;
    };

    // ---------- pages ----------
    const pages = {
      startup: () => {
        const cmds = [['menuSelectLeft', 'Select Left Side to Compare'], ['menuCompareTo', "Compare to '…' (after a left side is selected)"], ['menuCompareSelected', 'Compare Selected (two items selected)'], ['menuCompareHead', 'Compare with HEAD (git)']];
        const grid = h('div', { class: 'o-grid', style: { gridTemplateColumns: '1fr 140px' } }, h('div', { class: 'o-th' }, 'Command'), h('div', { class: 'o-th' }, 'Location'));
        for (const [k, l] of cmds) grid.append(h('div', { class: 'o-td' }, l), h('select', { onchange: (e) => set(k, e.target.value === 'main') }, h('option', { value: 'main', selected: w[k] ? true : null }, 'Main menu'), h('option', { value: 'none', selected: !w[k] ? true : null }, 'None')));
        const sub2 = h('div', { class: 'o-indent' }, grid, chk('hideSelectLeftWhenSaved', 'Hide "Select Left" if there is already a saved selection'));
        const toggleSub = (on) => sub2.classList.toggle('o-dis', !on);
        toggleSub(w.contextMenu);
        return [head('Startup'),
          chk('restoreTabs', 'Reopen the compares that were open when CompareData was closed'),
          hr(), head('Explorer Integration'),
          chk('contextMenu', 'Include CompareData in Explorer context menu', toggleSub),
          sub2,
          note(`Right-click a file or folder → "Select Left Side to Compare", then right-click another → "Compare to '…'". Or select two items → "Compare Selected". On Windows 11 these are under "Show more options" (Shift+F10). Directory Opus shows them directly. Currently ${state.registered ? 'installed' : 'not installed'}.`),
          hr(), head('Git Integration'),
          note(`Registers CompareData as "git difftool" and "git mergetool" (global git config; an existing diff.tool / merge.tool is kept). "git difftool" opens each changed file in a tab and git continues when you close it. "git mergetool" opens the merged file (left, starts as your side) against theirs (right): copy changes across, save, then close the tab and confirm it is resolved. Currently ${state.git ? 'registered' : 'not registered'}.`),
          h('div', null, h('button', { class: 'btn', onclick: async () => {
            try { const r = await rpc.call('git.set', { on: !state.git }); state.git = !state.git; if (r && r.note) ui.toast(r.note); show('startup'); } catch (e) { ui.error(e); }
          } }, state.git ? 'Remove git difftool / mergetool' : 'Register as git difftool / mergetool'))];
      },
      tabs: () => [head('Tabs'),
        chk('openNextToActive', 'Open new tab next to active tab'),
        chk('warnCloseMultiple', 'Warn when closing multiple tabs'),
        note('Compares always open in a new tab of the one CompareData window; starting CompareData again (or from Explorer) adds a tab to it. Tabs with unsaved text edits always ask before closing.')],
      appearance: () => [head('Theme, Colors, Fonts'),
        sub('Folder views'),
        h('div', { class: 'o-colors' }, color('same', 'Same'), color('orphan', 'Orphan (one side only)'), color('newer', 'Different — newer side'), color('older', 'Different — older side')),
        chk('colorFolders', 'Color folders to reflect content'),
        chk('useStripes', 'Use stripes for missing items and lines beyond the end of file'),
        sub('File views'),
        h('div', { class: 'o-colors' }, color('textChange', 'Changed line background'), color('textWord', 'Changed text'), color('textAdd', 'Line on one side only')),
        h('div', null, h('button', { class: 'btn', onclick: () => { w.colors = { ...DEFAULTS.colors }; mark(); show('appearance'); } }, 'Reset colors')),
        sub('Font'),
        num('fontSize', 'Text and hex font size', 9, 22, 'px'),
        sub('App icon'),
        note('Window and taskbar icon; applied as soon as you click one. The .exe file icon in Explorer stays as built.'),
        iconPicker()],
      text: () => [head('Text Editing'),
        chk('autoIndent', 'Auto indent (Enter in the line editor keeps the indent)'),
        chk('findCurrentWord', 'Initialize "Text to find" to the selected text'),
        num('contextLines', 'Number of context lines (Diffs view):', 0, 50),
        num('tabSize', 'Tab width:', 1, 16, 'spaces'),
        chk('syntaxHighlight', 'Syntax highlighting (by file extension)'),
        sub('New text compares start with'),
        chk('ignoreWhitespace', 'Ignore whitespace differences'),
        chk('ignoreCase', 'Ignore case')],
      nextdiff: () => [head('Next Difference'),
        chk('firstDiffOnLoad', 'When loading new files, go to first difference'),
        chk('nextDiffAfterCopy', 'Go to next difference in files after copying to other side'),
        sub('When no more differences:'),
        chk('wrapDiffs', 'Wrap around to first difference'),
        chk('noMoreDiffMsg', 'Show message')],
      backups: () => {
        const styles = [['~ext', 'abc.~txt'], ['ext~', 'abc.txt~'], ['ext.bak', 'abc.txt.bak'], ['~name', '~abc.txt'], ['bak', 'abc.bak'], ['bak.ext', 'abc.bak.txt']];
        const r = radios('backupStyle', [...styles, ['folder', 'abc.txt in this folder:']]);
        r.classList.add('o-radio3');
        const folder = h('input', { value: w.backupFolder || '', style: { flex: 1 }, oninput: (e) => set('backupFolder', e.target.value) });
        const block = h('div', null, h('div', { class: 'o-note', style: { margin: '0 0 6px' } }, 'Back up "abc.txt" as:'), r,
          h('div', { class: 'o-inline', style: { marginTop: '6px' } }, folder, h('button', { class: 'btn', onclick: async () => { const p = await rpc.call('pickFolder', { initial: folder.value }); if (p) { folder.value = p; set('backupFolder', p); } } }, '…')));
        const upd = () => block.classList.toggle('o-dis', !w.backupBeforeCopy && !w.backupBeforeSave);
        upd();
        return [head('Backups'), chk('backupBeforeCopy', 'Back up files before copy (overwrite)', upd), chk('backupBeforeSave', 'Back up files before save', upd), block];
      },
      fileops: () => [head('Confirmations'),
        chk('confirmCopy', 'Confirm file copy'),
        chk('confirmOverwriteNewer', 'Confirm overwriting newer files'),
        chk('confirmDelete', 'Confirm file delete (to Recycle Bin)'),
        hr(), head('Folder Compare'),
        sel('folderMode', 'Files are the same when they match on:', [['quick', 'Size and modified time (fast)'], ['size', 'Size only'], ['content', 'Size and contents (slower)']]),
        h('div', { class: 'o-field' }, h('span', null, 'Skip these names by default (; separated, end with \\ for folders only, * and ? allowed):'),
          h('textarea', { rows: 3, spellcheck: 'false', oninput: (e) => set('excludes', e.target.value) }, w.excludes))],
      commands: () => {
        const rows = [['Home', 'All', 'Go to the Home tab', ''], ['Close Tab', 'All', '', 'Ctrl+W'], ['Next / Previous Tab', 'All', '', 'Ctrl+Tab / Ctrl+Shift+Tab'], ['Refresh / Reload', 'All', '', 'F5'],
          ['Next Difference', 'Compare views', '', 'F8, Ctrl+↓'], ['Previous Difference', 'Compare views', '', 'Shift+F8, Ctrl+↑'], ['Copy to Right', 'Text', 'Current section', 'Ctrl+R, Alt+→'], ['Copy to Left', 'Text', 'Current section', 'Ctrl+L, Alt+←'], ['Copy Line to Right / Left', 'Text', 'Selected lines', 'Ctrl+Shift+R / L'], ['Align With…', 'Text', 'Then click the other line', 'F7'], ['Increase / Decrease Indent', 'Text', 'Selected lines', 'Ctrl+Shift+I / U'], ['Cut / Copy / Paste lines', 'Text', 'Selected lines', 'Ctrl+X / C / V'], ['Select Section', 'Text', '', 'Ctrl+D'], ['Open File / Clipboard', 'Text', 'Selected side', 'Ctrl+O / Ctrl+Shift+V'], ['Save File As…', 'Text', '', 'F12'],
          ['Save', 'Text', 'Edited side(s)', 'Ctrl+S'], ['Undo', 'Text', '', 'Ctrl+Z'], ['Find', 'Text', '', 'Ctrl+F, F3'], ['Edit Line', 'Text', '', 'Double-click'],
          ['Open / Compare', 'Folder', 'Selected row', 'Enter, double-click'], ['Compare To…', 'Folder', 'Pick any file/folder', 'F7'], ['Align With…', 'Folder', 'Pair different names', 'F6'], ['Copy to Right / Left', 'Folder', 'Selection', 'Ctrl+R / Ctrl+L'], ['Rename', 'Folder', '', 'F2'], ['New Folder', 'Folder', '', 'Ins'], ['Expand / Collapse', 'Folder', '', '→ / ←'], ['Delete', 'Folder', 'To Recycle Bin', 'Del'], ['Select All', 'Folder', '', 'Ctrl+A'],
          ['Zoom In / Out', 'Picture', '', 'Ctrl+wheel, + / −'], ['Fit / Actual size', 'Picture', '', '0 / 1'], ['Close file view', 'Compare views', 'When enabled in Tweaks', 'Esc']];
        const q = h('input', { placeholder: 'Filter commands', style: { width: '200px' } });
        const grid = h('div', { class: 'o-grid o-ro', style: { gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,0.9fr) minmax(0,1.2fr) minmax(0,1.5fr)' } });
        const draw = () => {
          grid.innerHTML = '';
          grid.append(...['Name', 'View', 'Note', 'Shortcut'].map((t) => h('div', { class: 'o-th' }, t)));
          for (const r of rows) if (!q.value || r.join(' ').toLowerCase().includes(q.value.toLowerCase())) grid.append(...r.map((c) => h('div', { class: 'o-td' }, c)));
        };
        q.addEventListener('input', draw); draw();
        return [head('Toolbars, Shortcuts, Menus'), h('div', { class: 'o-inline', style: { justifyContent: 'flex-end' } }, q), grid, hr(),
          chk('largeButtons', 'Large buttons with text labels (all views)')];
      },
      openwith: () => [head('"Open With" Applications'),
        note('Shown on the right-click menus of files. Use %1 for the file path (added at the end when missing). Example: "C:\\Program Files\\Notepad++\\notepad++.exe" "%1"'),
        table('openWith', [{ key: 'desc', label: 'Description', w: '200px', ph: 'Notepad++' }, { key: 'cmd', label: 'Command Line', ph: '"C:\\Program Files\\Notepad++\\notepad++.exe" "%1"' }], () => ({ desc: '', cmd: '' }))],
      tweaks: () => [head('Interface'),
        chk('escCloses', 'ESC key closes file views'),
        hr(), head('Log Panel'),
        h('div', { class: 'o-note' }, 'Include:'),
        chk('logSummary', 'Operation summaries'), chk('logDetail', 'Operation details'), chk('logWarning', 'Warnings'), chk('logDebug', 'Debug messages'),
        num('logMax', 'Display up to (messages)', 100, 1000000),
        h('div', { class: 'o-field' }, h('span', null, 'Automatically save messages to file'),
          h('div', { class: 'o-inline' },
            h('input', { value: w.logFile || '', placeholder: 'C:\\Users\\me\\CompareData.log', style: { flex: 1 }, onchange: (e) => set('logFile', e.target.value.trim()) }),
            h('button', { class: 'btn', onclick: async (e) => { const r = await rpc.call('pickSaveFile', { initial: w.logFile || 'CompareData.log' }); if (r) { set('logFile', r); e.target.previousSibling.value = r; } } }, '…'))),
        hr(), head('Metrics'),
        num('maxSessions', 'Max auto-saved sessions', 10, 2000),
        num('maxMru', 'Max most recently used (MRU) paths', 5, 100),
        hr(), head('Name Filter Presets'),
        note('Pick these from the "Skip" box in Folder Compare. Same format as the skip list: ; separated, end with \\ for folders only.'),
        table('filterPresets', [{ key: 'name', label: 'Name', w: '200px' }, { key: 'mask', label: 'Mask (names to skip)' }], () => ({ name: 'New preset', mask: '' }))],
    };

    // ---------- window ----------
    const content = h('div', { class: 'o-content' });
    const nav = h('div', { class: 'o-nav' });
    const search = h('input', { placeholder: '', class: 'o-search' });
    let current = sectionId || 'startup';
    const show = (id) => {
      current = id;
      content.innerHTML = '';
      content.append(...pages[id]());
      content.scrollTop = 0;
      renderNav();
    };
    // Search: sections whose settings mention the text.
    const textOf = {};
    for (const s of this.sections) { const d = h('div', null, ...pages[s.id]()); textOf[s.id] = (s.label + ' ' + d.textContent).toLowerCase(); }
    dirty = false;
    const renderNav = () => {
      nav.innerHTML = '';
      const q = search.value.trim().toLowerCase();
      for (const s of this.sections) {
        if (q && !textOf[s.id].includes(q)) continue;
        nav.append(h('div', { class: 'o-item' + (s.id === current ? ' sel' : ''), onclick: () => show(s.id) },
          h('span', { html: `<svg viewBox="0 0 24 24" width="22" height="22">${s.icon}</svg>` }), h('span', null, s.label)));
      }
    };
    search.addEventListener('input', () => { renderNav(); const first = nav.firstElementChild; if (first && search.value && !nav.querySelector('.sel')) first.click(); });

    const bg = h('div', { class: 'modal-bg' });
    const close = () => { bg.remove(); document.removeEventListener('keydown', key, true); };
    const save = async () => {
      const menuBefore = JSON.stringify([Settings.v.contextMenu, Settings.v.menuSelectLeft, Settings.v.menuCompareTo, Settings.v.menuCompareSelected, Settings.v.menuCompareHead, Settings.v.hideSelectLeftWhenSaved]);
      Settings.v = JSON.parse(JSON.stringify(w));
      await Settings.save();
      const menuAfter = JSON.stringify([w.contextMenu, w.menuSelectLeft, w.menuCompareTo, w.menuCompareSelected, w.menuCompareHead, w.hideSelectLeftWhenSaved]);
      if (menuBefore !== menuAfter || (w.contextMenu && !state.registered)) { await rpc.call('menu.set', { on: w.contextMenu }).catch(ui.error); state.registered = w.contextMenu; }
      document.body.classList.toggle('small-buttons', w.largeButtons === false);
      Tabs.list.forEach((v) => v.onSettings && v.onSettings());
      dirty = false; apply.disabled = true;
    };
    const apply = h('button', { class: 'btn', disabled: true, onclick: save }, 'Apply');
    const win = h('div', { class: 'modal o-win' },
      h('div', { class: 'o-title' }, h('span', null, 'Options'), h('span', { class: 'o-x', onclick: close }, '×')),
      h('div', { class: 'o-main' }, h('div', { class: 'o-side' }, search, nav), content),
      h('div', { class: 'foot' },
        h('button', { class: 'btn primary', onclick: async () => { if (dirty) await save(); close(); } }, 'OK'),
        h('button', { class: 'btn', onclick: close }, 'Cancel'), apply));
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', key, true);
    bg.append(win);
    document.body.append(bg);
    show(current);
    search.focus();
  },
};
