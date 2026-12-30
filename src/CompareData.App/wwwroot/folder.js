'use strict';
// Folder Compare: two trees side by side, rows aligned by name.

const FolderFilters = {
  all: { label: 'Show All', short: 'All' },
  diffs: { label: 'Show Differences', short: 'Diffs' },
  same: { label: 'Show Same', short: 'Same' },
  noOrphans: { label: 'Show No Orphans', short: 'No Orphans' },
  diffsNoOrphans: { label: 'Show Differences but No Orphans', short: 'Diffs No Orphans' },
  orphans: { label: 'Show Orphans', short: 'Orphans' },
  leftNewer: { label: 'Show Left Newer', short: 'Left Newer' },
  rightNewer: { label: 'Show Right Newer', short: 'Right Newer' },
  leftNewerLeftOrphans: { label: 'Show Left Newer and Left Orphans', short: 'Left Newer+Orph' },
  rightNewerRightOrphans: { label: 'Show Right Newer and Right Orphans', short: 'Right Newer+Orph' },
  leftOrphans: { label: 'Show Left Orphans', short: 'Left Orphans' },
  rightOrphans: { label: 'Show Right Orphans', short: 'Right Orphans' },
};
const FolderRules = { quick: 'Size + time', size: 'Size only', content: 'Content', custom: 'Custom' };

// What "the same" means for a folder compare, plus its filters. The Rules button edits all of this (rulesdialog.js).
const DEFAULT_RULES = {
  size: true, time: true, tol: 2, dst: false, tz: false, attrs: [],
  nameCase: false, unicode: true, extAlign: false, aligns: [],
  contents: false, cmode: 'binary', eol: true, threads: 0, skipSame: false, override: true,
  expand: false, expandDiffs: false, skipHidden: false, followLinks: false, refresh: 0,
  incFiles: '', incDirs: '', skipSystem: true, filters: [],
};
function splitMasks(v) { return String(v || '').split(/[;\n]/).map((x) => x.trim()).filter(Boolean); }
// "*.htm" → /^(.*)\.htm$/i : the part matched by the first * must be the same on both sides.
function maskRe(m) {
  let first = true;
  const body = m.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, () => { if (first) { first = false; return '(.*)'; } return '.*'; }).replace(/\?/g, '.');
  return new RegExp('^' + body + '$', 'i');
}
function rulesFromMode(m) { return { ...DEFAULT_RULES, time: m === 'quick', contents: m === 'content', override: m !== 'content' }; }

Views.folder = class FolderView extends CompareView {
  constructor(left, right, extra, kind = 'folder') {
    super(kind, left, right);
    this.filter = 'all';
    this.rules = { ...rulesFromMode(Settings.v.folderMode), ...(Settings.v.folderRules || {}) };
    this.excludes = Settings.v.excludes;
    this.desc = '';
    this.noEdit = { l: false, r: false };    // "Disable editing" per side
    const saved = Sessions.list.find((x) => x.kind === this.kind && x.rules && (x.left || '').toLowerCase() === (left || '').toLowerCase() && (x.right || '').toLowerCase() === (right || '').toLowerCase());
    if (saved) {
      this.rules = { ...DEFAULT_RULES, ...saved.rules };
      this.desc = saved.desc || '';
      this.noEdit = { l: !!saved.noEdit?.l, r: !!saved.noEdit?.r };
      if (typeof saved.excludes === 'string') this.excludes = saved.excludes;
    }
    this.expanded = new Set();
    this.sel = new Set();
    this.anchor = null;
    this.root = null;
    this.rows = [];
    this.structure = 'tree';     // tree | always | files | flat
    this.hideSame = false;       // collapse identical files and all-identical folders
    this.sortBy = 'name';        // name | type (different, left only, right only, same)
    this.ignoreMinor = false;    // timestamp-only differences count as same
    this.suppress = false;       // ignore the Skip list
    this.ignored = new Set();    // rel paths (lower case) marked "Ignored"
    this.cols = { size: true, mod: true };
    this.build();
  }

  build() {
    const tb = this.tb = h('div', { class: 'toolbar' });
    this.btn = {};
    const add = (k, ic, label, fn, title) => { const b = toolbarButton(ic, label, fn, title); this.btn[k] = b; tb.append(b); return b; };
    add('home', 'home', 'Home', () => Tabs.activate(Home));
    this.btn.sessions = tb.appendChild(toolbarDrop('sessions', 'Sessions', () => this.sessionsMenu(), 'Save or open sessions'));
    tb.append(toolbarSep());
    add('all', 'all', 'All', () => this.setFilter('all'), 'Show all');
    // The whole button opens the filter list; the button then shows the chosen filter.
    this.diffPick = 'diffs';
    this.btn.diffs = tb.appendChild(toolbarDrop(ICONS_MENU.diffs, 'Diffs', () => this.filterMenu(), 'Choose which differences to show'));
    add('same', 'same', 'Same', () => this.setFilter('same'), 'Show identical files');
    this.btn.structure = tb.appendChild(toolbarDrop(ICONS_MENU.structure, 'Structure', () => this.structureMenu(), 'How folders are compared'));
    add('hideSame', 'same', 'Collapse', () => this.toggleHideSame(), 'Collapse identical files and folders');
    this.btn.sort = tb.appendChild(toolbarDrop(ICONS_MENU.structure, 'Sort', () => this.sortMenu(), 'Sort by name or by difference type'));
    add('minor', 'minor', 'Minor', () => this.toggleMinor(), 'Ignore unimportant differences (timestamp only)');
    add('rules', 'rules', 'Rules', () => this.rulesDialog(), 'Session Settings: when are two files the same, name filters, other filters…');
    tb.append(toolbarSep());
    add('expand', 'expand', 'Expand', () => this.expandAll(true), 'Expand all folders');
    add('collapse', 'collapse', 'Collapse', () => this.expandAll(false), 'Collapse all folders');
    tb.append(toolbarSep());
    add('copyR', 'copyR', 'Copy', () => this.copy('r'), 'Copy selected left items to the right (Ctrl+R)');
    add('copyL', 'copyL', 'Copy', () => this.copy('l'), 'Copy selected right items to the left (Ctrl+L)');
    add('del', 'del', 'Delete', (e) => this.deleteMenu(e), 'Move selected items to the Recycle Bin');
    tb.append(toolbarSep());
    add('swap', 'swap', 'Swap', () => this.swap());
    add('refresh', 'refresh', 'Refresh', () => this.reload(), 'Compare again (F5)');
    tb.append(toolbarSep());
    this.modeSel = h('select', { title: 'When are two files the same?', onchange: (e) => { if (e.target.value !== 'custom') this.setMode(e.target.value); } },
      h('option', { value: 'quick' }, 'Size + time'), h('option', { value: 'size' }, 'Size only'), h('option', { value: 'content' }, 'Content'),
      h('option', { value: 'custom', disabled: true, hidden: true }, 'Custom'));
    this.modeSel.value = this.mode;
    this.exInput = h('input', { value: this.excludes, spellcheck: 'false', title: 'Names to skip, separated by ;  (end with \\ for folders only; * and ? allowed). Enter to apply.' });
    this.exInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { this.excludes = this.exInput.value; this.reload(); } });
    this.presetSel = h('select', { title: 'Name filter presets (Options → Tweaks)', onchange: (e) => {
      const p = (Settings.v.filterPresets || [])[+e.target.value];
      if (p) { this.excludes = p.mask; this.exInput.value = p.mask; this.reload(); }
      e.target.value = '';
    } });
    this.fillPresets();
    this.exField = h('div', { class: 'tbfield' }, h('span', { html: icon('filter', 16) }), 'Skip', this.exInput, this.presetSel);
    tb.append(this.exField);

    this.pl = makePathBar(this, 'left', 'folder');
    this.pr = makePathBar(this, 'right', 'folder');
    const head = this.head = h('div', { class: 'fc-head' });
    this.body = h('div', { class: 'fc-body vscroll', tabindex: '0' });
    this.list = new VList(this.body, (i) => this.renderRow(i));
    this.status = h('div', { class: 'statusbar' });
    this.logEl = logPanel();
    this.progEl = h('div', { class: 'progbar', style: { display: 'none' } });
    this.bodyWrap = h('div', { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' } }, head, this.body);
    this.el.append(tb, h('div', { class: 'paths' }, this.pl.el, this.pr.el), this.bodyWrap, this.logEl, this.progEl, this.status);
    this.applyCols();
    this.body.addEventListener('keydown', (e) => this.key(e));
    this.updateButtons();
  }

  // Alignments are pairs of relative paths: they only make sense for the same two base folders.
  setPath(side, p) { this.alignments = []; super.setPath(side, p); }
  setPaths(l, r) { this.alignments = []; super.setPaths(l, r); }
  swap() { this.alignments = []; this.ignored.clear(); super.swap(); }

  tooltip() { return super.tooltip() + (this.desc ? '\n' + this.desc : ''); }
  touchSession() { this.session = Sessions.touch(this.kind, this.left, this.right, { rules: this.rules, desc: this.desc, noEdit: this.noEdit, excludes: this.excludes }); Tabs.render(); }

  focusPath() { setTimeout(() => this.pl.input.focus(), 0); }

  fillPresets() {
    this.presetSel.innerHTML = '';
    this.presetSel.append(h('option', { value: '' }, 'Presets…'));
    (Settings.v.filterPresets || []).forEach((p, i) => this.presetSel.append(h('option', { value: i }, p.name)));
    this.presetSel.value = '';
  }
  onSettings() { this.fillPresets(); this.list.refresh(); this.logEl.redraw && this.logEl.redraw(); }

  setFilter(f) {
    this.filter = f;
    if (f !== 'all' && f !== 'same') { this.diffPick = f; this.btn.diffs.setArt(ICONS_MENU[f]); this.btn.diffs.setLabel(FolderFilters[f].short); }
    this.flatten(); this.updateButtons();
  }
  setStructure(v) { this.structure = v; this.flatten(); this.updateButtons(); }
  toggleHideSame() { this.hideSame = !this.hideSame; this.flatten(); this.updateButtons(); }
  setSort(v) { this.sortBy = v; this.btn.sort.setLabel(v === 'type' ? 'Sort: Type' : 'Sort'); this.flatten(); this.updateButtons(); }
  sortMenu() { return [{ label: 'Sort by Name', check: this.sortBy === 'name' ? true : undefined, action: () => this.setSort('name') }, { label: 'Sort by Difference Type', check: this.sortBy === 'type' ? true : undefined, action: () => this.setSort('type') }]; }
  rank(n) { return { '!': 0, '<': 1, '>': 2, '=': 3 }[this.eff(n)] ?? 4; }
  sorted(list) { return this.sortBy === 'type' ? list.map((n, i) => [n, i]).sort((a, b) => this.rank(a[0]) - this.rank(b[0]) || a[1] - b[1]).map((x) => x[0]) : list; }
  toggleMinor() { this.ignoreMinor = !this.ignoreMinor; this.flatten(); this.updateButtons(); }
  // The simple modes of the toolbar box: each one is a preset of the rules.
  get mode() {
    const r = this.rules, d = DEFAULT_RULES;
    const plain = !r.dst && !r.tz && !(r.attrs || []).length && +r.tol === d.tol && !r.skipSame;
    if (plain && r.size && r.time && !r.contents) return 'quick';
    if (plain && r.size && !r.time && !r.contents) return 'size';
    if (plain && r.size && !r.time && r.contents && !r.override && r.cmode === 'binary') return 'content';
    return 'custom';
  }
  setMode(m) {
    Object.assign(this.rules, { size: true, time: m === 'quick', contents: m === 'content', override: m !== 'content', skipSame: false, cmode: 'binary', dst: false, tz: false, attrs: [], tol: 2 });
    this.modeSel.value = this.mode; this.reload(); this.updateButtons();
  }
  // Two modified times count as equal (tolerance, daylight saving, time zone).
  timeSame(dtMs) {
    const r = this.rules, d = Math.abs(dtMs) / 1000, tol = +r.tol || 0;
    if (d <= tol) return true;
    if (r.dst && Math.abs(d - 3600) <= tol) return true;
    if (r.tz) { const h = Math.round(d / 3600); if (h >= 1 && h <= 14 && Math.abs(d - h * 3600) <= tol) return true; }
    return false;
  }
  rulesPayload() { return { ...this.rules, incFiles: splitMasks(this.rules.incFiles), incDirs: splitMasks(this.rules.incDirs) }; }
  // An archive side is always read-only; otherwise it follows "Disable editing".
  isArchive(side) { return ARCHIVE_PATH_RE.test(this[side === 'l' ? 'left' : 'right'] || ''); }
  locked(side) { return this.noEdit[side] || this.isArchive(side); }
  editable(side) {
    if (!this.locked(side)) return true;
    if (this.isArchive(side)) { ui.toast(`The ${this.sideName(side)} side is an archive, which is read-only. Copy items out of it instead.`, true); return false; }
    ui.toast(`The ${this.sideName(side)} side is set to "Disable editing" (Rules → Specs)`, true);
    return false;
  }

  filterItem(id) { return { label: FolderFilters[id].label, icon: ICONS_MENU[id], check: this.filter === id ? true : undefined, action: () => this.setFilter(id) }; }
  // The ▾ of the Diffs button: every filter except All and Same, which have their own buttons.
  filterMenu() { return Object.keys(FolderFilters).filter((k) => k !== 'all' && k !== 'same').map((k) => this.filterItem(k)); }
  structureMenu() {
    const st = (id, label, ic) => ({ label, icon: ICONS_MENU[ic], check: this.structure === id ? true : undefined, action: () => this.setStructure(id) });
    return [st('always', 'Always Show Folders', 'showFolders'), st('tree', 'Compare Files and Folder Structure', 'structure'),
      st('files', 'Only Compare Files', 'onlyFiles'), st('flat', 'Ignore Folder Structure', 'noStructure')];
  }
  rulesMenu() {
    const r = (id) => ({ label: FolderRules[id], check: this.mode === id || undefined, action: () => this.setMode(id) });
    return [r('quick'), r('size'), r('content'), '-',
      { label: 'Collapse Identical', icon: ICONS_MENU.same, check: this.hideSame || undefined, action: () => this.toggleHideSame() },
      { label: 'Sort by Difference Type', check: this.sortBy === 'type' || undefined, action: () => this.setSort(this.sortBy === 'type' ? 'name' : 'type') },
      { label: 'Ignore Unimportant Differences', icon: ICONS_MENU.minor, check: this.ignoreMinor || undefined, action: () => this.toggleMinor() },
      { label: 'Default rule…', action: () => App.options && App.options() }];
  }
  sessionsMenu() {
    const named = Sessions.list.filter((s) => s.name).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 20);
    return [
      { label: 'Save Session…', icon: ICONS_MENU.save, disabled: !this.left && !this.right, action: () => this.saveSession() },
      { label: 'Session Manager', action: () => Tabs.activate(Home) },
      named.length ? '-' : null,
      ...named.map((s) => ({ label: s.name, icon: icon('sessions', 16), action: () => App.openSession(s) })),
    ];
  }
  async saveSession() {
    const s = this.session || Sessions.touch(this.kind, this.left, this.right);
    if (!s) return;
    const def = s.name || `${(this.left || '').split(/[\\/]/).pop()} <--> ${(this.right || '').split(/[\\/]/).pop()}`;
    const name = await ui.prompt('Save Session', 'Name', def);
    if (!name || !name.trim()) return;
    s.name = name.trim(); Sessions.save(); this.session = s; Tabs.render(); if (Home.render) Home.render();
    ui.toast(`Saved session "${s.name}"`);
  }

  updateButtons() {
    this.btn.all.classList.toggle('on', this.filter === 'all');
    this.btn.same.classList.toggle('on', this.filter === 'same');
    this.btn.diffs.classList.toggle('on', this.filter !== 'all' && this.filter !== 'same');
    this.btn.structure.classList.toggle('on', this.structure !== 'tree');
    this.btn.minor.classList.toggle('on', this.ignoreMinor);
    this.btn.hideSame.classList.toggle('on', this.hideSame);
    this.btn.sort.classList.toggle('on', this.sortBy !== 'name');
    const sel = this.selectedNodes();
    this.btn.copyR.classList.toggle('disabled', !sel.some((n) => n.s !== '>') || !this.right);
    this.btn.copyL.classList.toggle('disabled', !sel.some((n) => n.s !== '<') || !this.left);
    this.btn.del.classList.toggle('disabled', !sel.length);
  }

  // ---- View menu (menubar) ----
  viewMenu() {
    const st = (id, label, ic) => ({ label, icon: ICONS_MENU[ic], check: this.structure === id ? true : undefined, action: () => this.setStructure(id) });
    return [
      ...Object.keys(FolderFilters).map((k) => this.filterItem(k)),
      '-',
      st('always', 'Always Show Folders', 'showFolders'), st('tree', 'Compare Files and Folder Structure', 'structure'),
      st('files', 'Only Compare Files', 'onlyFiles'), st('flat', 'Ignore Folder Structure', 'noStructure'),
      '-',
      { label: 'Collapse Identical', icon: ICONS_MENU.same, check: this.hideSame || undefined, action: () => this.toggleHideSame() },
      { label: 'Sort by Difference Type', check: this.sortBy === 'type' || undefined, action: () => this.setSort(this.sortBy === 'type' ? 'name' : 'type') },
      { label: 'Ignore Unimportant Differences', icon: ICONS_MENU.minor, check: this.ignoreMinor || undefined, action: () => this.toggleMinor() },
      { label: 'Suppress Filters', icon: ICONS_MENU.suppress, check: this.suppress || undefined, action: () => { this.suppress = !this.suppress; this.exField.classList.toggle('suppressed', this.suppress); this.reload(); } },
      '-',
      { label: 'Columns', icon: ICONS_MENU.columns, sub: [
        { label: 'Size', check: this.cols.size || undefined, action: () => { this.cols.size = !this.cols.size; this.applyCols(); } },
        { label: 'Modified', check: this.cols.mod || undefined, action: () => { this.cols.mod = !this.cols.mod; this.applyCols(); } }] },
      { label: 'Legend', icon: ICONS_MENU.legend, key: 'Ctrl+Alt+L', action: () => this.legend() },
      { label: 'Log', icon: ICONS_MENU.log, check: this.logEl.style.display !== 'none' || undefined, action: () => { this.logEl.style.display = this.logEl.style.display === 'none' ? '' : 'none'; } },
      { label: 'Toolbar', icon: ICONS_MENU.toolbar, check: this.tb.style.display !== 'none' || undefined, action: () => { this.tb.style.display = this.tb.style.display === 'none' ? '' : 'none'; } },
    ];
  }

  applyCols() {
    const side = `minmax(0,1fr)${this.cols.size ? ' 90px' : ''}${this.cols.mod ? ' 150px' : ''}`;
    this.el.style.setProperty('--fc-cols', `${side} 26px ${side}`);
    this.head.innerHTML = '';
    const half = () => [h('div', null, 'Name'), this.cols.size ? h('div', { style: { textAlign: 'right' } }, 'Size') : null, this.cols.mod ? h('div', null, 'Modified') : null];
    this.head.append(...[...half(), h('div'), ...half()].filter(Boolean));
    this.list.refresh();
  }

  legend() {
    const row = (bg, fg, text) => [h('div', { class: 'sw', style: { background: bg || 'transparent', color: fg } }, fg ? h('span', { style: { color: fg, padding: '0 4px' } }, 'Aa') : null), h('div', null, text)];
    ui.alert('Legend', h('div', { class: 'o-legend' },
      ...row('', 'var(--red)', 'Different (red name on the newer side, dimmed date on the older side)'),
      ...row('', 'var(--purple)', 'Orphan — only on one side'),
      ...row('', 'var(--same)', 'Same'),
      ...row('var(--hatch)', null, 'Missing on this side'),
      ...row('', null, '≠ different   ◂ left only   ▸ right only   (middle column)'),
      ...row('', null, 'Struck-through names are marked "Ignored" (treated as same)')));
  }

  // One line per operation (and warnings); logd() is the per-file detail that Options → Tweaks → Log Panel can switch on.
  log(text, err) { Log.add(err ? 'warning' : 'summary', text); }
  logd(text) { Log.add('detail', text); }
  countItems(n) { let c = 0; for (const k of n.k || []) { c++; if (k.d) c += this.countItems(k); } return c; }

  async reload() {
    this.pl.set(this.left); this.pr.set(this.right);
    this.updateTitle();
    if (!this.left && !this.right) return;
    this.touchSession();
    // A newer compare replaces a running one.
    if (this.cur) this.cur.cancel();
    const job = uid();
    const cur = this.cur = { cancel: () => rpc.call('cancel', { job }).catch(() => { }) };
    this.log(`Load comparison: ${this.left || ''} <-> ${this.right || ''}`);
    const busy = this.progress('Comparing folders…', cur.cancel);
    const off = (d) => { if (d.job === job) busy.set(d.text); };
    rpc.on('progress', off);
    const t0 = performance.now();
    try {
      const res = await rpc.call('folders.compare', {
        job, left: this.left, right: this.right, mode: this.mode, rules: this.rulesPayload(), skipHidden: !!this.rules.skipHidden,
        excludes: this.suppress ? [] : this.excludes.split(/[;\n]/).map((s) => s.trim()).filter(Boolean),
      });
      if (this.cur !== cur) return;
      this.root = res.root;
      for (const note of res.notes || []) { this.log(note, true); ui.toast(note, true); }
      this.elapsed = performance.now() - t0;
      this.prepare(this.root, null, '', -1);
      if (this.alignments && this.alignments.length) await this.applyAlignments();
      await this.autoAlign();
      this.modeSel.value = this.mode;
      this.flatten();
      this.log(`Successfully compared ${this.countItems(this.root).toLocaleString()} items.  Completed in ${(this.elapsed / 1000).toFixed(1)} seconds.`);
      this.firstExpand();
      this.setupRefresh();
    } catch (e) {
      if (this.cur !== cur) return;   // replaced by a newer compare: stay quiet
      if (e.message !== 'Cancelled') { this.log(`Compare failed: ${e.message || e}`, true); ui.error(e); } else this.log('Comparison stopped.', true);
    } finally {
      rpc.off('progress', off);
      busy.close();   // always: a replaced compare must not leave its progress row behind
      if (this.cur === cur) this.cur = null;
    }
  }

  // Non-blocking progress strip above the status bar. Several can be active; the strip shows the newest.
  // set(text, fraction?) updates it (no fraction = indeterminate); close() removes it.
  progress(text, onCancel) {
    const msg = h('span', { class: 'pm' }, ''), fill = h('div', { class: 'fill' }), track = h('div', { class: 'track ind' }, fill);
    const stop = onCancel ? h('button', { class: 'btn', title: 'Stop', onclick: onCancel }, 'Stop') : null;
    const row = h('div', { class: 'prow' }, h('span', { class: 'spinner' }), h('b', null, text), track, msg, stop);
    this.progEl.append(row); this.progEl.style.display = '';
    return {
      set: (t, frac) => {
        msg.textContent = t || '';
        if (frac == null) track.classList.add('ind'); else { track.classList.remove('ind'); fill.style.width = Math.round(frac * 100) + '%'; }
      },
      close: () => { row.remove(); if (!this.progEl.children.length) this.progEl.style.display = 'none'; },
    };
  }

  // Parent links and relative paths.
  prepare(n, parent, rel, depth) {
    n.p = parent; n.rel = rel; n.depth = depth;
    // Inside an aligned pair the two sides have different folder names: keep a path per side.
    if (parent && parent.relL !== undefined && parent.relR !== undefined) { n.relL = parent.relL + '\\' + n.n; n.relR = parent.relR + '\\' + (n.nr || n.n); }
    if (n.d && n.k) for (const k of n.k) this.prepare(k, n, rel ? rel + '\\' + k.n : k.n, depth + 1);
  }

  // ---- Rules: expand on load, automatic refresh, name alignment ----
  firstExpand() {
    if (!this.rules.expand || this._expanded) return;
    this._expanded = true;
    const walk = (n) => { for (const k of n.k || []) if (k.d) { if (!this.rules.expandDiffs || k.s !== '=') this.expanded.add(k.rel.toLowerCase()); walk(k); } };
    walk(this.root); this.flatten();
  }
  setupRefresh() {
    clearInterval(this._rt);
    const min = +this.rules.refresh || 0;
    if (min <= 0) return;
    this._rt = setInterval(() => {
      if (!this.el.isConnected) { clearInterval(this._rt); return; }
      if (Tabs.active === this && !document.hidden && !this.cur && !document.querySelector('.modal-bg')) this.reload();
    }, min * 60000);
  }
  // "Align filenames with different extensions" and the alignment overrides of the Rules → Misc tab.
  async autoAlign() {
    const r = this.rules;
    const ovr = (r.aligns || []).filter((a) => a.l && a.r).map((a) => ({ l: maskRe(a.l), r: maskRe(a.r) }));
    if (!r.extAlign && !ovr.length) return;
    const base = (n) => n.replace(/\.[^.]*$/, '').toLowerCase();
    const walk = async (dir) => {
      const kids = dir.k || [];
      const L = kids.filter((k) => k.s === '<'), R = kids.filter((k) => k.s === '>'), used = new Set(), pairs = [];
      for (const l of L) {
        let hit = null;
        for (const o of ovr) {
          const ml = o.l.exec(l.n); if (!ml) continue;
          hit = R.find((x) => !used.has(x) && x.d === l.d && (() => { const mr = o.r.exec(x.n); return mr && (mr[1] || '').toLowerCase() === (ml[1] || '').toLowerCase(); })());
          if (hit) break;
        }
        if (!hit && r.extAlign && !l.d) {
          const same = R.filter((x) => !x.d && !used.has(x) && base(x.n) === base(l.n));
          if (same.length === 1 && L.filter((x) => !x.d && base(x.n) === base(l.n)).length === 1) hit = same[0];
        }
        if (hit) { used.add(hit); pairs.push([l, hit]); }
      }
      for (const [l, x] of pairs) await this.merge(l, x);
      for (const k of dir.k || []) if (k.d && k.k) await walk(k);
    };
    await walk(this.root);
  }

  // ---- Align With: pair a left item and a right item that have different names ----
  async applyAlignments() {
    for (const a of this.alignments || []) {
      const find = (rel) => { let cur = this.root; for (const part of rel.split('\\')) { cur = (cur.k || []).find((k) => k.n.toLowerCase() === part.toLowerCase()); if (!cur) return null; } return cur; };
      const L = find(a.l), R = find(a.r);
      if (!L || !R || L === R || L.s !== '<' || R.s !== '>' || L.p !== R.p) continue;
      await this.merge(L, R);
    }
  }

  async merge(L, R) {
    const parent = L.p;
    const m = { n: L.n, nr: R.n, d: L.d, lt: L.lt, rt: R.rt, ls: L.ls, rs: R.rs, relL: L.rel, relR: R.rel };
    const fl = joinPath(this.left, L.rel), fr = joinPath(this.right, R.rel);
    if (L.d) {
      const res = await rpc.call('folders.compare', { job: uid(), left: fl, right: fr, mode: this.mode, rules: this.rulesPayload(), skipHidden: !!this.rules.skipHidden,
        excludes: this.suppress ? [] : this.excludes.split(/[;\n]/).map((x) => x.trim()).filter(Boolean) });
      m.k = res.root.k || [];
      m.s = m.k.every((k) => k.s === '=') ? '=' : '!';
    } else {
      const dt = (L.lt || 0) - (R.rt || 0), r = this.rules;
      if (!this.timeSame(dt)) m.nw = dt > 0 ? 'l' : 'r';
      const quick = (!r.size || L.ls === R.rs) && (!r.time || this.timeSame(dt));
      // Same decisions as FilesSame in FolderCompare.cs: a size difference may be only a line-ending change.
      const eol = r.eol !== false, maybeEol = eol && L.ls !== R.rs;
      if (quick && (!r.contents || r.skipSame)) m.s = '=';
      else if (!quick && !(r.contents && r.override) && !maybeEol) m.s = '!';
      else m.s = (eol || L.ls === R.rs) && await rpc.call('sameContent', { left: fl, right: fr, eol }) ? '=' : '!';
    }
    const kids = parent.k;
    kids.splice(kids.indexOf(L), 1, m);
    kids.splice(kids.indexOf(R), 1);
    this.prepare(m, parent, L.rel, L.depth);
    m.rel = L.rel;
    for (let p = parent; p && p.depth >= 0; p = p.p) if (p.s === '=' || p.s === '!') p.s = (p.k || []).some((k) => k.s !== '=') ? '!' : '=';
    return m;
  }

  async alignWith(n, side) {
    if (n.s !== '<' && n.s !== '>') { ui.toast('Align With works on an item that is only on one side', true); return; }
    const mine = n.s === '<' ? 'l' : 'r';
    const cands = (n.p.k || []).filter((k) => k !== n && k.d === n.d && k.s === (mine === 'l' ? '>' : '<'));
    if (!cands.length) { ui.toast(`No ${n.d ? 'folder' : 'file'} on the other side in this folder to align with`, true); return; }
    const sel = h('select', { size: Math.min(10, cands.length + 1), style: { width: '100%' } }, ...cands.map((c, i) => h('option', { value: i }, c.n)));
    sel.value = '0';
    const v = await ui.modal({ title: 'Align With', width: 420, body: h('div', null,
      h('div', { style: { marginBottom: '6px' } }, `Pair "${n.n}" (${this.sideName(mine)}) with:`), sel),
      buttons: [{ label: 'Cancel', value: null }, { label: 'Align', value: () => sel.value, primary: true }] });
    if (v == null || v === '') return;
    const other = cands[+v];
    const [L, R] = mine === 'l' ? [n, other] : [other, n];
    (this.alignments = this.alignments || []).push({ l: L.rel, r: R.rel });
    await this.run('Align', async () => { const m = await this.merge(L, R); this.sel.clear(); this.sel.add(m.rel); this.log(`Aligned ${L.rel} ↔ ${R.rel}`); });
    this.flatten();
  }

  // ---- Folder actions ----
  openSub(n, open) {
    const walk = (x) => { for (const k of x.k || []) if (k.d) { if (open) this.expanded.add(k.rel.toLowerCase()); else this.expanded.delete(k.rel.toLowerCase()); walk(k); } };
    if (open) this.expanded.add(n.rel.toLowerCase());
    walk(n);
    this.flatten();
  }

  async compareTo(n, side) {
    const path = this.full(side, n);
    const p = await rpc.call(n.d ? 'pickFolder' : 'pickFile', { initial: this.full(side === 'l' ? 'r' : 'l', n) });
    if (!p) return;
    side === 'l' ? App.openCompare(path, p) : App.openCompare(p, path);
  }

  // Status after "Ignored" marks and "Ignore Unimportant Differences".
  eff(n) {
    if (this.ignored.has(n.rel.toLowerCase())) return '=';
    if (n.d && n.k && (n.s === '!')) return n.k.every((k) => this.eff(k) === '=') ? '=' : '!';
    if (this.ignoreMinor && !n.d && n.s === '!' && n.ls === n.rs && !this.rules.contents) return '=';
    return n.s;
  }

  // Does a single file (or an empty folder) pass the current filter?
  passes(n) {
    const e = this.eff(n), nw = n.nw;
    if (this.hideSame && e === '=' && this.filter !== 'same') return false;
    switch (this.filter) {
      case 'all': return true;
      case 'diffs': return e !== '=';
      case 'same': return e === '=';
      case 'noOrphans': return e === '=' || e === '!';
      case 'diffsNoOrphans': return e === '!';
      case 'orphans': return e === '<' || e === '>';
      case 'leftNewer': return e === '!' && nw === 'l';
      case 'rightNewer': return e === '!' && nw === 'r';
      case 'leftNewerLeftOrphans': return (e === '!' && nw === 'l') || e === '<';
      case 'rightNewerRightOrphans': return (e === '!' && nw === 'r') || e === '>';
      case 'leftOrphans': return e === '<';
      case 'rightOrphans': return e === '>';
    }
    return true;
  }

  // Marks n.vis on every node: a folder is visible when anything inside it passes.
  mark(n) {
    if (!n.d) return (n.vis = this.passes(n));
    let any = false;
    for (const k of n.k || []) if (this.mark(k)) any = true;
    if (!(n.k && n.k.length) && n.depth >= 0) any = this.passes(n);
    n.vis = any || (this.structure === 'always' && n.depth >= 0 && !(this.hideSame && this.filter !== 'same'));
    return any;
  }

  files(n, out = []) { for (const k of n.k || []) { if (k.d) this.files(k, out); else out.push(k); } return out; }

  // "Ignore Folder Structure": pair files by name wherever they are.
  flatPairs() {
    const L = new Map(), R = new Map();
    for (const f of this.files(this.root)) {
      const key = f.n.toLowerCase();
      if (f.s !== '>' && !L.has(key)) L.set(key, f);
      if (f.s !== '<' && !R.has(key)) R.set(key, f);
    }
    const out = [];
    for (const key of new Set([...L.keys(), ...R.keys()])) {
      const l = L.get(key), r = R.get(key);
      const n = { n: (l || r).n, d: false, depth: 0, p: null, relL: l ? l.rel : undefined, relR: r ? r.rel : undefined };
      if (l) { n.ls = l.ls; n.lt = l.lt; }
      if (r) { n.rs = r.rs; n.rt = r.rt; }
      n.rel = 'flat:' + (n.relL || '') + '|' + (n.relR || '');
      if (!l) n.s = '>'; else if (!r) n.s = '<';
      else if (l === r) { n.s = l.s; n.nw = l.nw; }
      else {
        const dt = n.lt - n.rt;
        n.s = (!this.rules.size || n.ls === n.rs) && (!this.rules.time || this.timeSame(dt)) ? '=' : '!';
        if (!this.timeSame(dt)) n.nw = dt > 0 ? 'l' : 'r';
      }
      out.push(n);
    }
    return out.sort((a, b) => a.n.localeCompare(b.n, undefined, { sensitivity: 'base' }));
  }

  flatten() {
    const rows = [];
    if (this.root) {
      if (this.structure === 'flat') rows.push(...this.sorted(this.flatPairs().filter((n) => this.passes(n))));
      else if (this.structure === 'files') rows.push(...this.sorted(this.files(this.root).filter((n) => this.passes(n))));
      else {
        this.mark(this.root);
        const walk = (n) => {
          for (const k of this.sorted(n.k || [])) {
            if (!k.vis) continue;
            rows.push(k);
            if (k.d && this.expanded.has(k.rel.toLowerCase())) walk(k);
          }
        };
        walk(this.root);
      }
    }
    this.rows = rows;
    this.list.setCount(rows.length);
    this.renderStatus();
    this.updateButtons();
  }

  renderStatus() {
    const c = { diff: 0, l: 0, r: 0, same: 0 };
    const walk = (n) => { for (const k of n.k || []) { if (k.d) walk(k); else { const e = this.eff(k); if (e === '=') c.same++; else if (e === '!') c.diff++; else if (e === '<') c.l++; else c.r++; } } };
    if (this.root) walk(this.root);
    this.status.innerHTML = '';
    if (!this.root) { this.status.append('Pick two folders to compare.'); return; }
    const total = c.diff + c.l + c.r;
    this.status.append(
      h('span', { class: total ? 'red' : '' }, total ? `${total} difference(s)` : 'Folders are the same'),
      h('span', null, `${c.diff} different`), h('span', null, `${c.l} left only`), h('span', null, `${c.r} right only`), h('span', null, `${c.same} same`),
      h('span', null, `${this.sel.size} selected`),
      h('span', { style: { marginLeft: 'auto' } }, `Rule: ${FolderRules[this.mode] || this.mode} · ${(this.elapsed / 1000).toFixed(2)} s`));
  }

  statusClass(n, side) {
    const e = n.rel && !n.rel.startsWith('flat:') ? this.eff(n) : n.s;
    if (e === '=') return 's-same';
    if (e === '!') return 's-diff' + (n.nw === side ? ' newer' : '');
    return 's-orphan';
  }

  renderRow(i) {
    const n = this.rows[i];
    const exL = n.s !== '>', exR = n.s !== '<';
    const indent = this.structure === 'files' || this.structure === 'flat' ? 0 : n.depth * 16;
    const isOpen = n.d && this.expanded.has(n.rel.toLowerCase());
    const flatName = (side) => {
      const rel = this.structure === 'flat' ? (side === 'l' ? n.relL : n.relR) : n.rel;
      const i2 = rel.lastIndexOf('\\');
      return i2 < 0 ? [n.n] : [h('span', { class: 'rp' }, rel.slice(0, i2 + 1)), n.n];
    };
    const flat = this.structure === 'files' || this.structure === 'flat';
    const nameCell = (side, exists) => {
      if (!exists) return h('div', { class: 'blank' });
      const cell = h('div', { class: 'nm ' + this.statusClass(n, side) + (n.d ? ' dir' : ''), style: { paddingLeft: 4 + indent + 'px' } },
        h('span', { class: 'tw', onclick: (e) => { e.stopPropagation(); if (n.d) this.toggle(n); } }, n.d ? (isOpen ? '▾' : '▸') : ''),
        h('span', { class: 'ic', html: icon(n.d ? 'folder' : (IMAGE_EXT.test(n.n) ? 'imgf' : 'file'), 16) }),
        h('span', { class: 'tx' }, ...(flat ? flatName(side) : [side === 'r' && n.nr ? n.nr : n.n])));
      return cell;
    };
    const sz = (v) => h('div', { class: 'sz ' + (v == null ? '' : '') }, v == null ? '' : fmtSize(v));
    const es = n.rel && !n.rel.startsWith('flat:') ? this.eff(n) : n.s;
    const dt = (v, side) => h('div', { class: 'dt ' + (es === '!' && n.nw === side ? 's-diff newer' : es === '=' ? 's-dimmed' : '') }, v == null ? '' : fmtTime(v));
    const mid = h('div', { class: 'mid', title: { '=': 'Same', '!': 'Different', '<': 'Left only', '>': 'Right only' }[n.s] },
      es === '!' ? h('span', { style: { color: 'var(--red)' } }, '≠') : n.s === '<' ? h('span', { style: { color: 'var(--purple)' } }, '◂') : n.s === '>' ? h('span', { style: { color: 'var(--purple)' } }, '▸') : '');
    const blank = () => h('div', { class: 'blank' });
    const cells = (side, ex, size, time) => [nameCell(side, ex), this.cols.size ? (ex ? sz(size) : blank()) : null, this.cols.mod ? (ex ? dt(time, side) : blank()) : null];
    const row = h('div', { class: 'fc-row' + (this.sel.has(n.rel) ? ' sel' : '') + (this.ignored.has(n.rel.toLowerCase()) ? ' ign' : '') },
      ...cells('l', exL, n.ls, n.lt), mid, ...cells('r', exR, n.rs, n.rt));
    row.addEventListener('mousedown', (e) => { if (e.button === 0 || !this.sel.has(n.rel)) this.click(i, e); });
    row.addEventListener('dblclick', () => this.activate(n));
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // Which side was clicked: cells before the middle column are the left side.
      const cell = e.target.closest('.fc-row > div');
      const side = cell && [...row.children].indexOf(cell) > [...row.children].indexOf(mid) ? 'r' : 'l';
      this.rowMenu(n, e, side);
    });
    return row;
  }

  click(i, e) {
    const n = this.rows[i];
    if (e.shiftKey && this.anchor != null) {
      const a = this.rows.findIndex((r) => r.rel === this.anchor);
      if (!e.ctrlKey) this.sel.clear();
      for (let k = Math.min(a, i); k <= Math.max(a, i); k++) this.sel.add(this.rows[k].rel);
    } else if (e.ctrlKey) {
      this.sel.has(n.rel) ? this.sel.delete(n.rel) : this.sel.add(n.rel);
      this.anchor = n.rel;
    } else {
      this.sel.clear(); this.sel.add(n.rel); this.anchor = n.rel;
    }
    this.caret = i;
    this.restyleSel();
    this.renderStatus();
    this.updateButtons();
    this.body.focus();
  }

  // Update the selection highlight in place. Rebuilding the rows on mousedown would swallow the
  // click / double-click that follows (expand arrow, double-click to open).
  restyleSel() {
    for (const [j, el] of this.list.rows) { const r = this.rows[j]; if (r) el.classList.toggle('sel', this.sel.has(r.rel)); }
  }

  selectedNodes() { return this.rows.filter((r) => this.sel.has(r.rel)); }

  toggle(n, open) {
    const k = n.rel.toLowerCase();
    const isOpen = this.expanded.has(k);
    if (open === undefined) open = !isOpen;
    if (open) this.expanded.add(k); else this.expanded.delete(k);
    const top = this.body.scrollTop;
    this.flatten();
    this.body.scrollTop = top;
  }

  // ---- Edit menu: selection helpers and refresh ----
  setSel(nodes) { this.sel.clear(); nodes.forEach((n) => this.sel.add(n.rel)); this.restyleSel(); this.renderStatus(); this.updateButtons(); }
  selectAll(filesOnly) { this.setSel(filesOnly ? this.rows.filter((r) => !r.d) : this.rows); }
  invertSel() { this.setSel(this.rows.filter((r) => !this.sel.has(r.rel))); }
  selectWhere(pred) { this.setSel(this.rows.filter(pred)); }
  fullRefresh() { this.expanded.clear(); this._expanded = false; this.sel.clear(); this.reload(); }
  editMenu() {
    const M = ICONS_MENU;
    return [
      { label: 'Expand All', icon: M.expandAll, action: () => this.expandAll(true) },
      { label: 'Collapse All', icon: M.collapseAll, action: () => this.expandAll(false) },
      '-',
      { label: 'Select All', icon: M.selAll, key: 'Ctrl+A', action: () => this.selectAll(false) },
      { label: 'Select All Files', icon: M.selFiles, key: 'Ctrl+Shift+A', action: () => this.selectAll(true) },
      { label: 'Select Newer', sub: [
        { label: 'Left Newer', action: () => this.selectWhere((n) => n.nw === 'l' && this.eff(n) === '!') },
        { label: 'Right Newer', action: () => this.selectWhere((n) => n.nw === 'r' && this.eff(n) === '!') }] },
      { label: 'Select Orphans', sub: [
        { label: 'Left Orphans', action: () => this.selectWhere((n) => this.eff(n) === '<') },
        { label: 'Right Orphans', action: () => this.selectWhere((n) => this.eff(n) === '>') }] },
      { label: 'Invert Selection', action: () => this.invertSel() },
      '-',
      { label: 'Refresh', icon: M.refresh, key: 'F5', action: () => this.reload() },
      { label: 'Full Refresh', icon: M.fullRefresh, key: 'Ctrl+F5', action: () => this.fullRefresh() },
    ];
  }

  expandAll(open) {
    if (!open) this.expanded.clear();
    else { if (this.root) this.mark(this.root); const walk = (n) => { for (const k of n.k || []) if (k.d && k.vis) { this.expanded.add(k.rel.toLowerCase()); walk(k); } }; if (this.root) walk(this.root); }
    this.flatten();
  }

  relOf(side, n) { return n.relL !== undefined || n.relR !== undefined ? (side === 'l' ? (n.relL ?? n.relR) : (n.relR ?? n.relL)) : n.rel; }
  full(side, n) { return joinPath(side === 'l' ? this.left : this.right, this.relOf(side, n)); }
  exists(n, side) { return n.s !== (side === 'l' ? '>' : '<'); }

  activate(n) {
    if (n.d) { this.toggle(n); return; }
    App.openCompare(n.s === '>' ? '' : this.full('l', n), n.s === '<' ? '' : this.full('r', n), undefined, true);
  }

  key(e) {
    if (!this.rows.length) return;
    let i = this.caret ?? -1;
    const move = (j) => { j = Math.max(0, Math.min(this.rows.length - 1, j)); this.click(j, { shiftKey: e.shiftKey, ctrlKey: false }); this.list.scrollTo(j, 'ensure'); };
    const n = this.rows[i];
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); move(i + 1); break;
      case 'ArrowUp': e.preventDefault(); move(i - 1); break;
      case 'PageDown': e.preventDefault(); move(i + Math.floor(this.body.clientHeight / this.list.rh) - 1); break;
      case 'PageUp': e.preventDefault(); move(i - Math.floor(this.body.clientHeight / this.list.rh) + 1); break;
      case 'Home': e.preventDefault(); move(0); break;
      case 'End': e.preventDefault(); move(this.rows.length - 1); break;
      case 'ArrowRight': if (n && n.d) { e.preventDefault(); this.toggle(n, true); } break;
      case 'ArrowLeft':
        if (n && n.d && this.expanded.has(n.rel.toLowerCase())) { e.preventDefault(); this.toggle(n, false); }
        else if (n && n.p && n.p.depth >= 0) { e.preventDefault(); move(this.rows.indexOf(n.p)); }
        break;
      case 'Enter': if (n) { e.preventDefault(); this.activate(n); } break;
      case 'Delete': e.preventDefault(); this.deleteMenu(); break;
      case 'F2': if (n) { e.preventDefault(); const sd = this.exists(n, this.ctxSide || 'l') ? (this.ctxSide || 'l') : (this.ctxSide === 'r' ? 'l' : 'r'); this.rename(n, sd); } break;
      case 'Insert': e.preventDefault(); this.newFolder(n, this.ctxSide || 'l'); break;
      case 'a': case 'A': if (e.ctrlKey) { e.preventDefault(); this.selectAll(e.shiftKey); } break;
    }
  }

  onKey(e) {
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.key === 'F8' || (e.ctrlKey && e.key === 'ArrowDown')) { e.preventDefault(); this.jumpDiff(1); }
    if (e.ctrlKey && e.key === 'ArrowUp') { e.preventDefault(); this.jumpDiff(-1); }
    const cur = this.rows[this.caret ?? -1];
    const sd = cur && this.exists(cur, this.ctxSide || 'l') ? (this.ctxSide || 'l') : (this.ctxSide === 'r' ? 'l' : 'r');
    if (e.key === 'F7' && cur) { e.preventDefault(); this.compareTo(cur, sd); }
    if (e.key === 'F6' && cur) { e.preventDefault(); this.alignWith(cur, sd); }
    if (e.ctrlKey && !e.altKey && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); this.copy('r'); }
    if (e.ctrlKey && !e.altKey && (e.key === 'l' || e.key === 'L')) { e.preventDefault(); this.copy('l'); }
    if (e.ctrlKey && e.altKey && (e.key === 'l' || e.key === 'L')) { e.preventDefault(); this.legend(); }
  }

  jumpDiff(d) {
    let i = this.caret ?? -1;
    for (let k = i + d; k >= 0 && k < this.rows.length; k += d) {
      const r = this.rows[k];
      if (!r.d && r.s !== '=') { this.click(k, {}); this.list.scrollTo(k); return; }
    }
    ui.toast(d > 0 ? 'No more differences below' : 'No more differences above');
  }

  // ---- Row context menu (acts on the side that was right-clicked) ----
  rowMenu(n, e, side = 'l') {
    this.ctxSide = side;
    const o = side === 'l' ? 'r' : 'l';
    const SIDE = side === 'l' ? 'left' : 'right', OTHER = side === 'l' ? 'right' : 'left';
    const sel = this.selectedNodes();
    const onSide = sel.filter((x) => this.exists(x, side));
    const pairs = sel.filter((x) => x.s !== '<' && x.s !== '>');
    const here = this.exists(n, side);
    const path = here ? this.full(side, n) : '';
    const isFile = !n.d;
    const both = isFile && n.s !== '<' && n.s !== '>';
    const ignored = sel.length && sel.every((x) => this.ignored.has(x.rel.toLowerCase()));
    const M = ICONS_MENU;
    const isOpen = n.d && this.expanded.has(n.rel.toLowerCase());
    const pairDir = n.d && n.s !== '<' && n.s !== '>';
    const TO = OTHER[0].toUpperCase() + OTHER.slice(1);
    ui.menu(e.clientX, e.clientY, [
      n.d ? { label: isOpen ? 'Close Folder' : 'Open Folder', bold: true, action: () => this.toggle(n) }
        : { label: both ? 'Open (compare)' : 'Open', bold: true, key: 'Enter', action: () => this.activate(n) },
      n.d ? { label: 'Open Subfolders', action: () => this.openSub(n, true) } : null,
      n.d ? { label: 'Close Subfolders', action: () => this.openSub(n, false) } : null,
      n.d ? { label: 'Set as Base Folder', action: () => this.setPaths(this.exists(n, 'l') ? this.full('l', n) : this.left, this.exists(n, 'r') ? this.full('r', n) : this.right) } : null,
      n.d ? { label: 'Set as Base on Other Side', disabled: !here, action: () => side === 'l' ? this.setPaths(this.left, path) : this.setPaths(path, this.right) } : null,
      { label: 'Open in New View', disabled: n.d ? !pairDir : !both, action: async () => { if (n.d) App.newCompare('folder', this.full('l', n), this.full('r', n)); else { const d = await App.detect(this.full('l', n), this.full('r', n)); App.newCompare(d.kind, d.left, d.right, { fromFolder: true }); } } },
      { label: 'Open With', sub: [
        { label: isFile ? 'Default application' : 'Open folder', icon: M.open, disabled: !here, action: () => rpc.call('open', { path }) },
        both ? '-' : null,
        both ? { label: 'Text Compare', icon: M.text, action: () => App.openCompare(this.full('l', n), this.full('r', n), 'text', true) } : null,
        both && ZIPLIKE_EXT_RE.test(n.n) ? { label: 'Compare as Archive', icon: M.structure, action: () => App.openCompare(this.full('l', n), this.full('r', n), 'folder') } : null,
        both ? { label: 'Hex Compare', icon: M.hex, action: () => App.openCompare(this.full('l', n), this.full('r', n), 'hex', true) } : null,
        both && IMAGE_EXT.test(n.n) ? { label: 'Picture Compare', icon: M.picture, action: () => App.openCompare(this.full('l', n), this.full('r', n), 'picture', true) } : null,
        n.d && n.s !== '<' && n.s !== '>' ? { label: 'Folder Compare (new tab)', icon: M.structure, action: () => App.openCompare(this.full('l', n), this.full('r', n), 'folder') } : null,
        isFile ? '-' : null,
        isFile ? { label: 'Choose another app…', disabled: !here, action: () => rpc.call('openWith', { path }) } : null,
        ...(isFile && here ? App.openWithItems(path, '') : []),
      ] },
      { label: 'Compare To…', key: 'F7', disabled: !here, action: () => this.compareTo(n, side) },
      { label: 'Align With…', key: 'F6', disabled: n.s !== '<' && n.s !== '>', action: () => this.alignWith(n, side) },
      '-',
      { label: 'Compare Contents…', icon: M.compare, disabled: !pairs.length, action: () => this.compareContents(pairs) },
      { label: `Copy to ${TO}…`, icon: o === 'r' ? M.copyRight : M.copyLeft, key: o === 'r' ? 'Ctrl+R' : 'Ctrl+L', disabled: !onSide.length || !this[o === 'l' ? 'left' : 'right'], action: () => this.copy(o) },
      { label: `Move to ${TO}…`, icon: M.moveSide, disabled: !onSide.length || !this[o === 'l' ? 'left' : 'right'], action: () => this.copy(o, { move: true }) },
      { label: 'Copy to Folder…', icon: M.copyFolder, disabled: !onSide.length, action: () => this.toFolder(side, false) },
      { label: 'Move to Folder…', icon: M.moveFolder, disabled: !onSide.length, action: () => this.toFolder(side, true) },
      { label: 'Delete…', icon: M.del, key: 'Del', disabled: !onSide.length, action: () => this.del(side) },
      { label: 'Rename…', icon: M.rename, key: 'F2', disabled: !here || sel.length > 1 || this.structure === 'flat', action: () => this.rename(n, side) },
      { label: 'Attributes…', icon: M.attrs, disabled: !onSide.length, action: () => this.attributes(side) },
      { label: 'Touch…', icon: M.touch, disabled: !onSide.length, action: () => this.touch(side) },
      { label: 'Exclude', icon: M.exclude, action: () => this.exclude(sel.length ? sel : [n]) },
      { label: 'New Folder…', icon: M.newFolder, key: 'Ins', disabled: !(side === 'l' ? this.left : this.right) || this.structure === 'flat', action: () => this.newFolder(n, side) },
      { label: 'Copy Filename', icon: M.copyName, action: () => this.copyNames(sel.length ? sel : [n], side) },
      { label: 'Ignored', check: ignored || undefined, action: () => this.toggleIgnored(sel.length ? sel : [n], !ignored) },
      { label: 'Refresh Selection', icon: M.refresh, key: 'Shift+F5', action: () => this.reload() },
      '-',
      { label: 'Synchronize', icon: M.sync, sub: [
        { label: 'Update Right (copy newer and left-only →)', action: () => this.sync('updR') },
        { label: 'Update Left (← copy newer and right-only)', action: () => this.sync('updL') },
        { label: 'Update Both', action: () => this.sync('updB') },
        '-',
        { label: 'Mirror to Right (make right the same as left)', action: () => this.sync('mirR') },
        { label: 'Mirror to Left (make left the same as right)', action: () => this.sync('mirL') },
      ] },
      '-',
      { label: 'Explorer', icon: M.explorer, sub: [
        { label: 'Open', icon: M.open, disabled: !here, action: () => rpc.call('open', { path }) },
        { label: 'Show in Explorer', icon: M.explorer, disabled: !here, action: () => rpc.call('reveal', { path }) },
        { label: 'Copy Full Path', icon: M.copyName, disabled: !here, action: () => this.copyPaths(sel.length ? sel : [n], side) },
        { label: 'Open Command Prompt Here', icon: M.cmd, disabled: !here, action: () => rpc.call('cmdHere', { path }) },
        '-',
        { label: 'Properties', icon: M.props, disabled: !here, action: () => rpc.call('properties', { path }) },
      ] },
    ]);
  }

  // Don't act on a child when its folder is also selected.
  topLevel(nodes) {
    const set = new Set(nodes.map((n) => n.rel));
    return nodes.filter((n) => { for (let p = n.p; p && p.depth >= 0; p = p.p) if (set.has(p.rel)) return false; return true; });
  }

  sideName(s) { return s === 'l' ? 'left' : 'right'; }
  rootOf(s) { return s === 'l' ? this.left : this.right; }

  async run(label, fn) {
    try { const r = await fn(); return r; }
    catch (e) { this.log(`${label}: ${e.message || e}`, true); ui.error(e); }
  }

  // Copy (or move) the selected items from the other side to side `to`.
  async copy(to, { move = false } = {}) {
    const from = to === 'r' ? 'l' : 'r';
    if (!this.editable(to) || (move && !this.editable(from))) return;
    const nodes = this.topLevel(this.selectedNodes()).filter((n) => this.exists(n, from));
    if (!nodes.length) return;
    const dstRoot = this.rootOf(to);
    if (!dstRoot) { ui.toast('Pick the ' + this.sideName(to) + ' folder first', true); return; }
    const over = nodes.filter((n) => this.exists(n, to));
    const verb = move ? 'Move' : 'Copy';
    if (move || Settings.v.confirmCopy !== false) {
      const ok = await ui.confirm(`${verb} to ${this.sideName(to)}`,
        `${verb} ${nodes.length} item(s) to ${dstRoot}?` + (over.length ? ` ${over.length} existing item(s) will be overwritten.` : '') + (move ? ` The ${this.sideName(from)} items go to the Recycle Bin afterwards.` : ''),
        verb, { list: nodes.map((n) => this.relOf(from, n) + (n.d ? '\\' : '')) });
      if (!ok) return;
    }
    const newer = [];
    const walkNewer = (n) => { if (n.d) (n.k || []).forEach(walkNewer); else if (n.s === '!' && n.nw === to) newer.push(this.relOf(to, n)); };
    nodes.forEach(walkNewer);
    if (newer.length && Settings.v.confirmOverwriteNewer !== false &&
      !await ui.confirm('Overwrite newer files?', `${newer.length} file(s) on the ${this.sideName(to)} are newer than the ones you are copying.`, 'Overwrite', { danger: true, list: newer })) return;
    await this.run(verb, async () => {
      for (const n of nodes) {
        const src = this.full(from, n), dst = this.full(to, n);
        await rpc.call('copy', { src, dst, backup: App.backupOpts('copy') });
        if (move) await rpc.call('recycle', { path: src });
        this.log(`${verb === 'Move' ? 'Moved' : 'Copied'} ${src} → ${dst}`);
      }
      ui.toast(`${move ? 'Moved' : 'Copied'} ${nodes.length} item(s)`);
    });
    this.reload();
  }

  async toFolder(side, move) {
    if (move && !this.editable(side)) return;
    const nodes = this.topLevel(this.selectedNodes()).filter((n) => this.exists(n, side));
    if (!nodes.length) return;
    const dir = await rpc.call('pickFolder', { initial: this.rootOf(side) });
    if (!dir) return;
    const verb = move ? 'Move' : 'Copy';
    if (!await ui.confirm(`${verb} to folder`, `${verb} ${nodes.length} ${this.sideName(side)} item(s) to ${dir}?`, verb, { list: nodes.map((n) => this.relOf(side, n)) })) return;
    await this.run(verb, async () => {
      for (const n of nodes) {
        const src = this.full(side, n), dst = joinPath(dir, n.n);
        await rpc.call('copy', { src, dst, backup: App.backupOpts('copy') });
        if (move) await rpc.call('recycle', { path: src });
        this.log(`${move ? 'Moved' : 'Copied'} ${src} → ${dst}`);
      }
      ui.toast(`${move ? 'Moved' : 'Copied'} ${nodes.length} item(s) to ${dir}`);
    });
    if (move) this.reload();
  }

  deleteMenu(e) {
    const sel = this.selectedNodes();
    if (!sel.length) return;
    const r = e && e.currentTarget ? e.currentTarget.getBoundingClientRect() : { left: 200, bottom: 120 };
    ui.menu(r.left, r.bottom, [
      { label: 'Delete left side', icon: ICONS_MENU.del, disabled: !sel.some((x) => x.s !== '>'), action: () => this.del('l') },
      { label: 'Delete right side', icon: ICONS_MENU.del, disabled: !sel.some((x) => x.s !== '<'), action: () => this.del('r') },
      { label: 'Delete both sides', icon: ICONS_MENU.del, action: () => this.del('both') },
    ]);
  }

  async del(side) {
    const sides = (side === 'both' ? ['l', 'r'] : [side]);
    if (sides.some((x) => this.locked(x)) && !sides.every((x) => this.editable(x))) return;
    const items = [];
    for (const n of this.topLevel(this.selectedNodes()))
      for (const s of sides) if (this.exists(n, s)) items.push(this.full(s, n));
    if (!items.length) return;
    if (Settings.v.confirmDelete !== false && !await ui.confirm('Move to Recycle Bin', `Move ${items.length} item(s) to the Recycle Bin?`, 'Delete', { danger: true, list: items })) return;
    await this.run('Delete', async () => {
      for (const p of items) { await rpc.call('recycle', { path: p }); this.log(`Recycled ${p}`); }
      ui.toast(`Moved ${items.length} item(s) to the Recycle Bin`);
    });
    this.sel.clear();
    this.reload();
  }

  async rename(n, side) {
    if (!this.exists(n, side) || !this.editable(side)) return;
    const name = await ui.prompt(`Rename (${this.sideName(side)})`, 'New name', n.n);
    if (name == null || !name.trim() || name === n.n) return;
    await this.run('Rename', async () => {
      const old = this.full(side, n);
      const dst = await rpc.call('rename', { path: old, name });
      this.log(`Renamed ${old} → ${dst}`);
    });
    this.reload();
  }

  async attributes(side) {
    const nodes = this.topLevel(this.selectedNodes()).filter((n) => this.exists(n, side));
    if (!nodes.length) return;
    let cur;
    try { cur = await Promise.all(nodes.map((n) => rpc.call('attrs.get', { path: this.full(side, n) }))); } catch (e) { ui.error(e); return; }
    const keys = [['readOnly', 'Read-only'], ['hidden', 'Hidden'], ['system', 'System'], ['archive', 'Archive']];
    const boxes = {};
    const body = h('div', null, h('div', { style: { marginBottom: '8px', color: 'var(--dim)' } }, `${nodes.length} ${this.sideName(side)} item(s). A filled box means mixed; leave it to keep each item as it is.`));
    for (const [k, label] of keys) {
      const on = cur.filter((c) => c[k]).length;
      const cb = h('input', { type: 'checkbox' });
      cb.checked = on === cur.length; cb.indeterminate = on > 0 && on < cur.length;
      cb.dataset.changed = '';
      cb.addEventListener('change', () => { cb.dataset.changed = '1'; });
      boxes[k] = cb;
      body.append(h('label', { class: 'o-chk', style: { display: 'flex', gap: '8px', margin: '4px 0' } }, cb, label));
    }
    const rec = h('input', { type: 'checkbox' });
    if (nodes.some((n) => n.d)) body.append(h('label', { style: { display: 'flex', gap: '8px', marginTop: '10px' } }, rec, 'Also apply to everything inside the selected folders'));
    if (!await ui.modal({ title: 'Attributes', body, width: 420, buttons: [{ label: 'Cancel', value: false }, { label: 'OK', value: true, primary: true }] })) return;
    const args = {};
    for (const [k] of keys) if (boxes[k].dataset.changed) args[k] = boxes[k].checked;
    if (!Object.keys(args).length) return;
    await this.run('Attributes', async () => {
      for (const n of nodes) { await rpc.call('attrs.set', { path: this.full(side, n), recurse: rec.checked, ...args }); this.log(`Attributes ${JSON.stringify(args)} → ${this.full(side, n)}`); }
    });
  }

  async touch(side) {
    const nodes = this.topLevel(this.selectedNodes()).filter((n) => this.exists(n, side));
    if (!nodes.length) return;
    const pad = (x) => String(x).padStart(2, '0');
    const local = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
    const first = nodes[0][side === 'l' ? 'lt' : 'rt'];
    const when = h('input', { type: 'datetime-local', step: '1', value: local(first || Date.now()) });
    const mk = (v, label, checked) => { const r = h('input', { type: 'radio', name: 'touch', value: v }); r.checked = !!checked; return [r, h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '5px 0' } }, r, label)]; };
    const [rNow, lNow] = mk('now', 'Current time', true);
    const [rAt, lAt] = mk('at', h('span', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, 'Specific time', when));
    const [rOther, lOther] = mk('other', `Time from the ${this.sideName(side === 'l' ? 'r' : 'l')} side (items on both sides only)`);
    when.addEventListener('focus', () => { rAt.checked = true; });
    const rec = h('input', { type: 'checkbox' });
    const body = h('div', null, h('div', { style: { marginBottom: '6px', color: 'var(--dim)' } }, `Set the modified time of ${nodes.length} ${this.sideName(side)} item(s) to:`), lNow, lAt, lOther);
    if (nodes.some((n) => n.d)) body.append(h('label', { style: { display: 'flex', gap: '8px', marginTop: '10px' } }, rec, 'Also touch everything inside the selected folders'));
    if (!await ui.modal({ title: 'Touch', body, width: 460, buttons: [{ label: 'Cancel', value: false }, { label: 'Touch', value: true, primary: true }] })) return;
    const o = side === 'l' ? 'r' : 'l';
    await this.run('Touch', async () => {
      let done = 0;
      for (const n of nodes) {
        let t;
        if (rNow.checked) t = Date.now();
        else if (rAt.checked) t = new Date(when.value).getTime();
        else { if (!this.exists(n, o)) continue; t = n[o === 'l' ? 'lt' : 'rt']; }
        if (!t || isNaN(t)) throw new Error('Pick a valid date and time');
        await rpc.call('touch', { path: this.full(side, n), time: t, recurse: rec.checked });
        this.log(`Touched ${this.full(side, n)} → ${fmtTime(t)}`); done++;
      }
      ui.toast(`Touched ${done} item(s)`);
    });
    this.reload();
  }

  exclude(nodes) {
    const add = [...new Set(nodes.map((n) => n.n + (n.d ? '\\' : '')))];
    this.excludes = [this.excludes.trim().replace(/;\s*$/, ''), ...add].filter(Boolean).join('; ');
    this.exInput.value = this.excludes;
    this.log(`Excluded ${add.join('; ')}`);
    this.reload();
  }

  async newFolder(n, side) {
    const root = this.rootOf(side);
    if (!root) return;
    // Inside the clicked folder, else next to the clicked file.
    let rel = '';
    if (n) { const r = this.relOf(side, n); rel = n.d ? r : r.includes('\\') ? r.slice(0, r.lastIndexOf('\\')) : ''; }
    const base = rel ? joinPath(root, rel) : root;
    const name = await ui.prompt(`New folder (${this.sideName(side)})`, `In ${base}`, 'New Folder');
    if (!name || !name.trim()) return;
    await this.run('New folder', async () => {
      const p = joinPath(base, name.trim());
      await rpc.call('mkdir', { path: p });
      this.log(`Created ${p}`);
      if (n && n.d) this.expanded.add(n.rel.toLowerCase());
    });
    this.reload();
  }

  copyNames(nodes, side) { navigator.clipboard.writeText(nodes.map((n) => n.n).join('\r\n')); ui.toast(`Copied ${nodes.length} name(s)`); }
  copyPaths(nodes, side) {
    const list = nodes.filter((n) => this.exists(n, side)).map((n) => this.full(side, n));
    navigator.clipboard.writeText(list.join('\r\n')); ui.toast(`Copied ${list.length} path(s)`);
  }

  toggleIgnored(nodes, on) {
    for (const n of nodes) { const k = n.rel.toLowerCase(); if (on) this.ignored.add(k); else this.ignored.delete(k); }
    this.flatten();
  }

  async compareContents(nodes) {
    const files = [];
    for (const n of this.topLevel(nodes)) { if (n.d) files.push(...this.files(n).filter((f) => f.s !== '<' && f.s !== '>')); else files.push(n); }
    if (!files.length) return;
    let same = 0, diff = 0;
    const busy = this.progress('Comparing contents…', () => { stopped = true; });
    let stopped = false;
    await this.run('Compare contents', async () => {
      let i = 0;
      for (const f of files) {
        if (stopped) break;
        busy.set(`${++i} / ${files.length} — ${f.n}`, i / files.length);
        const eq = await rpc.call('sameContent', { left: this.full('l', f), right: this.full('r', f), eol: this.rules.eol !== false });
        f.s = eq ? '=' : '!';
        this.logd(`${eq ? 'Same' : 'Different'}: ${f.rel || f.n}`);
        if (f.relL === undefined) {
          // Update the folder summaries up the tree.
          for (let p = f.p; p && p.depth >= 0; p = p.p) if (p.s === '=' || p.s === '!') p.s = (p.k || []).some((k) => k.s !== '=') ? '!' : '=';
        }
        eq ? same++ : diff++;
      }
    });
    busy.close();
    this.log(`Compared contents: ${same} same, ${diff} different`);
    ui.toast(`Contents: ${same} same, ${diff} different`);
    this.flatten();
  }

  // What a synchronization would do. Returns { ops, skipped, newer }: skipped = files that differ but
  // have no clear newer side (left alone by the Update modes), newer = copies that overwrite a newer file.
  syncPlan(kind, scope) {
    const leaves = [];
    const walk = (n) => {
      if (n.d && n.s !== '<' && n.s !== '>') (n.k || []).forEach(walk);
      else leaves.push(n);   // files, and whole orphan folders
    };
    scope.forEach(walk);
    const ops = [];   // { op: 'copy'|'recycle', from, n }
    let skipped = 0, newer = 0;
    const toR = kind === 'updR' || kind === 'updB' || kind === 'mirR';
    const toL = kind === 'updL' || kind === 'updB' || kind === 'mirL';
    for (const n of leaves) {
      const e = this.eff(n);
      if (e === '=') continue;
      if (toR && (e === '<' || (e === '!' && (kind === 'mirR' || n.nw === 'l')))) { ops.push({ op: 'copy', from: 'l', n }); if (e === '!' && n.nw === 'r') newer++; }
      else if (toL && (e === '>' || (e === '!' && (kind === 'mirL' || n.nw === 'r')))) { ops.push({ op: 'copy', from: 'r', n }); if (e === '!' && n.nw === 'l') newer++; }
      else if (e === '!' && !n.d) skipped++;
      if (kind === 'mirR' && e === '>') ops.push({ op: 'recycle', side: 'r', n });
      if (kind === 'mirL' && e === '<') ops.push({ op: 'recycle', side: 'l', n });
    }
    return { ops, skipped, newer };
  }

  // Synchronize the selection (or everything when nothing is selected, or with o.all).
  // o.confirm = 'risky' asks only when something is deleted or a newer file is overwritten.
  // Returns the number of operations done (0 when nothing was done).
  async sync(kind, o = {}) {
    const scope = !o.all && this.selectedNodes().length ? this.topLevel(this.selectedNodes()) : (this.root ? this.root.k || [] : []);
    const { ops } = this.syncPlan(kind, scope);
    if (!ops.length) { ui.toast('Nothing to synchronize'); return 0; }
    const toR = ops.some((x) => x.op === 'copy' ? x.from === 'l' : x.side === 'r'), toL = ops.some((x) => x.op === 'copy' ? x.from === 'r' : x.side === 'l');
    if ((toR && !this.editable('r')) || (toL && !this.editable('l'))) return 0;
    const list = ops.map((x) => x.op === 'copy' ? `${x.from === 'l' ? '→' : '←'} ${this.relOf(x.from, x.n)}` : `✕ ${this.sideName(x.side)}: ${this.relOf(x.side, x.n)}`);
    const dels = ops.filter((x) => x.op === 'recycle').length;
    const title = SYNC_MODES[kind].label;
    const risky = dels > 0 || this.syncPlan(kind, scope).newer > 0;
    if ((o.confirm !== 'risky' || risky) &&
      !await ui.confirm(title, `${ops.length - dels} copy and ${dels} delete (Recycle Bin) operation(s).`, 'Synchronize', { danger: risky, list })) return 0;
    const busy = busyOverlay(this.bodyWrap, 'Synchronizing…');
    const t0 = performance.now();
    let done = 0;
    await this.run(title, async () => {
      for (const x of ops) {
        busy.set(`${done + 1} / ${ops.length}`);
        if (x.op === 'copy') {
          const to = x.from === 'l' ? 'r' : 'l';
          await rpc.call('copy', { src: this.full(x.from, x.n), dst: this.full(to, x.n), backup: App.backupOpts('copy') });
          this.log(`Copied ${this.full(x.from, x.n)} → ${this.full(to, x.n)}`);
        } else { await rpc.call('recycle', { path: this.full(x.side, x.n) }); this.log(`Recycled ${this.full(x.side, x.n)}`); }
        done++;
      }
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      this.log(`Successfully synchronized ${done} items.  Completed in ${secs} seconds.`);
      this.syncMsg = `${fmtTime(Date.now())}  Successfully synchronized ${done} items.  Completed in ${secs} seconds.`;
      ui.toast(`${title}: ${done} operation(s) done`);
    });
    busy.close();
    await this.reload();
    return done;
  }
};

// ---------- Folder Sync ----------
// Same engine as Folder Compare, plus an operations bar: pick what to do, see the plan on every row, press Sync Now.
const SYNC_MODES = {
  updB: { label: 'Update Both', arrow: '⇄', desc: 'Copy newer and orphan files/folders to other side.' },
  updR: { label: 'Update Right', arrow: '→', desc: 'Copy newer and left-only files/folders to the right.' },
  updL: { label: 'Update Left', arrow: '←', desc: 'Copy newer and right-only files/folders to the left.' },
  mirR: { label: 'Mirror to Right', arrow: '⇒', desc: 'Make the right side identical to the left. Right-only items go to the Recycle Bin.' },
  mirL: { label: 'Mirror to Left', arrow: '⇐', desc: 'Make the left side identical to the right. Left-only items go to the Recycle Bin.' },
};

Views.sync = class SyncView extends Views.folder {
  constructor(left, right, extra) {
    super(left, right, extra, 'sync');
    const saved = Sessions.list.find((x) => x.kind === 'sync' && (x.left || '').toLowerCase() === (left || '').toLowerCase() && (x.right || '').toLowerCase() === (right || '').toLowerCase());
    this.syncMode = (saved && SYNC_MODES[saved.syncMode] ? saved.syncMode : null) || (extra && SYNC_MODES[extra.syncMode] ? extra.syncMode : 'updB');
    this.buildOps();
  }

  touchSession() { super.touchSession(); if (this.session) { this.session.syncMode = this.syncMode; Sessions.save(); } }

  buildOps() {
    this.modePick = h('select', { title: 'What Sync Now does', onchange: (e) => { this.syncMode = e.target.value; this.touchSession(); this.flatten(); } },
      ...Object.entries(SYNC_MODES).map(([k, m]) => h('option', { value: k }, `${m.arrow}  ${m.label}`)));
    this.modePick.value = this.syncMode;
    this.opsDesc = h('div', { class: 'sy-desc' });
    this.opsPlan = h('div', { class: 'sy-plan' });
    this.syncBtn = h('button', { class: 'btn primary sy-go', title: 'Carry out the planned operations (F9)', onclick: () => this.syncNow() }, 'Sync Now');
    this.ops = h('div', { class: 'sy-bar' },
      h('div', { class: 'sy-col' }, h('label', null, 'Operations'), this.modePick, this.opsDesc),
      h('div', { class: 'sy-col sy-grow' }, h('label', null, 'Plan'), this.opsPlan),
      this.syncBtn);
    this.el.insertBefore(this.ops, this.bodyWrap);
    this.body.addEventListener('keydown', (e) => { if (e.key === 'F9') { e.preventDefault(); this.syncNow(); } });
  }

  async syncNow() {
    if (!this.root || this.cur) return;
    await this.sync(this.syncMode, { all: true, confirm: 'risky' });
  }

  flatten() {
    super.flatten();
    if (this.ops) this.renderOps();
  }

  async reload() {
    if (this.ops && !this.syncMsg) this.opsPlan.textContent = 'Comparing…';
    await super.reload();
  }

  renderOps() {
    const m = SYNC_MODES[this.syncMode];
    this.modePick.value = this.syncMode;
    this.opsDesc.textContent = m.desc;
    this.opsPlan.innerHTML = '';
    if (!this.root) { this.opsPlan.append('Pick two folders to synchronize.'); this.syncBtn.disabled = true; return; }
    const { ops, skipped } = this.syncPlan(this.syncMode, this.root.k || []);
    const copies = ops.filter((x) => x.op === 'copy'), toR = copies.filter((x) => x.from === 'l').length, toL = copies.length - toR;
    const dels = ops.length - copies.length;
    this.syncBtn.disabled = !ops.length;
    const parts = [];
    if (toR) parts.push(`${toR} → right`);
    if (toL) parts.push(`${toL} ← left`);
    if (dels) parts.push(`${dels} to delete`);
    if (skipped) parts.push(`${skipped} skipped (different, no newer side)`);
    this.opsPlan.append(h('div', null, ops.length ? parts.join('  ·  ') : (skipped ? `Nothing to copy. ${skipped} file(s) differ but neither side is newer.` : 'Both sides are in sync.')));
    if (this.syncMsg) this.opsPlan.append(h('div', { class: 'sy-done' }, this.syncMsg));
  }

  // The middle column shows what Sync Now will do with the row.
  renderRow(i) {
    const row = super.renderRow(i);
    const n = this.rows[i], mid = row.querySelector('.mid');
    if (!mid) return row;
    const p = this.syncPlan(this.syncMode, [n]);
    const copy = p.ops.find((x) => x.op === 'copy' && x.n === n), del = p.ops.find((x) => x.op === 'recycle' && x.n === n);
    const sym = del ? ['✕', 'var(--red)', `Delete from the ${this.sideName(del.side)} side`] : copy ? (copy.from === 'l' ? ['→', 'var(--green, #3cc35a)', 'Copy to the right'] : ['←', 'var(--green, #3cc35a)', 'Copy to the left']) : null;
    if (sym) { mid.textContent = sym[0]; mid.style.color = sym[1]; mid.title = sym[2]; }
    return row;
  }
};
