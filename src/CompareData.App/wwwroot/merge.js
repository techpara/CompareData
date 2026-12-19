'use strict';
// Merge (three-way): left, base and right in, merged output out. Diff.merge3 splits the files into regions; changes only
// one side made are applied automatically, conflicts wait for a choice (left, right, base, both, or hand-edited).
// Top: the three inputs, aligned per region. Bottom: the output, which you can also edit per region (double-click).

Views.merge = class MergeView extends CompareView {
  constructor(left, right, extra) {
    super('merge', left, right);
    extra = extra || {};
    this.base = extra.base || '';
    this.out = extra.out || '';
    this.D = { left: this.emptySide(), base: this.emptySide(), right: this.emptySide() };
    this.regs = []; this.rowCount = 0; this.cur = -1;
    this.ot = []; this.oreg = []; this.oph = [];      // output rows: text, region index, placeholder flag
    this.undoStack = []; this.dirty = false; this.lnWidth = 30;
    this.build();
  }

  emptySide() { return { lines: [], final: true, meta: null, err: null }; }
  isDirty() { return this.dirty; }
  title() {
    if (!this.left && !this.right && !this.base) return KIND.merge.title;
    return `${baseName(this.out) || baseName(this.left) || '…'} (merge)`;
  }
  tooltip() { return `Merge\nLeft: ${this.left || '(none)'}\nBase: ${this.base || '(none)'}\nRight: ${this.right || '(none)'}\nOutput: ${this.out || '(none)'}`; }
  focusPath() { setTimeout(() => this.pl.input.focus(), 0); }

  build() {
    const tb = h('div', { class: 'toolbar' });
    this.btn = {};
    const add = (k, ic, label, fn, title) => { const b = toolbarButton(ic, label, fn, title); this.btn[k] = b; tb.append(b); return b; };
    add('home', 'home', 'Home', () => Tabs.activate(Home));
    tb.append(toolbarSep());
    add('next', 'next', 'Next Change', () => this.jump(1, false), 'Next change (F8, Ctrl+↓)');
    add('prev', 'prev', 'Prev Change', () => this.jump(-1, false), 'Previous change (Shift+F8, Ctrl+↑)');
    add('nextC', 'next', 'Next Conflict', () => this.jump(1, true), 'Next unresolved conflict (F9)');
    add('prevC', 'prev', 'Prev Conflict', () => this.jump(-1, true), 'Previous unresolved conflict (Shift+F9)');
    tb.append(toolbarSep());
    add('tkL', 'tkL', 'Take Left', () => this.take('left'), 'Use the left side for this section (Alt+←)');
    add('tkB', 'tkB', 'Take Base', () => this.take('base'), 'Use the base for this section (Alt+↓)');
    add('tkR', 'tkR', 'Take Right', () => this.take('right'), 'Use the right side for this section (Alt+→)');
    add('tkLR', 'tkLR', 'Take Both', () => this.take('lr'), 'Left then right (Ctrl+Alt+→). The right-click menu also has right then left.');
    add('edit', 'mgEdit', 'Edit', () => this.editRegion(this.cur), 'Edit this section by hand (Enter, or double-click in the output)');
    add('undo', 'undo', 'Undo', () => this.undo(), 'Undo (Ctrl+Z)');
    tb.append(toolbarSep());
    add('save', 'save', 'Save', () => this.save(), 'Save the merged output (Ctrl+S)');
    add('swap', 'swap', 'Swap', () => this.swap(), 'Swap left and right');
    add('reload', 'refresh', 'Reload', () => this.reload(), 'Reload all files and redo the merge (F5)');

    this.pl = makePathBar(this, 'left', 'file');
    this.pb = makePathBar(this, 'base', 'file');
    this.pr = makePathBar(this, 'right', 'file');
    this.po = makePathBar(this, 'out', 'file');
    for (const [bar, ph] of [[this.pl, 'Left side: your version'], [this.pb, 'Base: the common ancestor'], [this.pr, 'Right side: their version'], [this.po, 'Output: where the merged result is saved']]) bar.input.placeholder = ph;
    this.pb.save.remove(); this.pl.save.remove(); this.pr.save.remove();

    this.map = h('div', { class: 'tc-map', title: 'Overview — click to jump' });
    this.mapCanvas = h('canvas'); this.map.append(this.mapCanvas);
    this.map.addEventListener('mousedown', (e) => {
      const r = this.map.getBoundingClientRect();
      const row = Math.floor((e.clientY - r.top) / r.height * this.rowCount);
      const ri = this.regAtRow(row);
      if (ri >= 0) this.go(ri);
    });
    new ResizeObserver(() => this.drawMap()).observe(this.map);
    this.scroller = h('div', { class: 'tc-pane mg-top vscroll' });
    this.list = new VList(this.scroller, (i) => this.renderTop(i), { onDraw: () => this.drawMap() });
    this.oscroller = h('div', { class: 'tc-pane mg-outlist vscroll' });
    this.olist = new VList(this.oscroller, (i) => this.renderOut(i));
    this.status = h('div', { class: 'statusbar' });
    this.el.append(tb,
      h('div', { class: 'paths mg-paths' }, this.pl.el, this.pb.el, this.pr.el),
      h('div', { class: 'mg-body' },
        h('div', { class: 'mg-sec mg-sec-top' }, this.map, this.scroller),
        h('div', { class: 'mg-sec mg-sec-out' }, this.po.el, this.oscroller)),
      this.status);
  }

  // ---- loading ----
  async readSide(side) {
    const S = this.D[side] = this.emptySide();
    const p = this[side];
    if (!p) return;
    try {
      const r = await rpc.call('text.read', { path: p });
      S.meta = r;
      const t = r.text;
      S.final = /(\r\n|\r|\n)$/.test(t) || t.length === 0;
      S.lines = t.length ? t.split(/\r\n|\r|\n/) : [];
      if (S.final && S.lines.length) S.lines.pop();
    } catch (e) { S.err = e.message; }
  }

  async reload() {
    if (this.dirty && !await ui.confirm('Unsaved changes', 'Reload and discard the merged output?', 'Reload', { danger: true })) return;
    await Promise.all(['left', 'base', 'right'].map((s) => this.readSide(s)));
    if (this.left || this.right) this.touchSession();
    this.remerge();
    this.dirty = false;
    this.updateInfo();
    this.updateTitle();
    this.updateButtons();
    if (Settings.v.firstDiffOnLoad || this.regs.some((g) => g.type === 'conflict')) { this.cur = -1; this.jump(1, this.regs.some((g) => g.type === 'conflict' && !g.choice), true); }
  }

  touchSession() { this.session = Sessions.touch('merge', this.left, this.right, { base: this.base, out: this.out }); Tabs.render(); }

  remerge() {
    this.undoStack = [];
    this.regs = Diff.merge3(this.D.base.lines, this.D.left.lines, this.D.right.lines);
    let row = 0;
    for (const g of this.regs) {
      g.row0 = row; row += g.n = Math.max(g.b[1] - g.b[0], g.l[1] - g.l[0], g.r[1] - g.r[0]);
      g.choice = g.type === 'conflict' ? null : g.type === 'right' ? 'right' : 'left';
      g.custom = null;
    }
    this.rowCount = row;
    const mx = Math.max(this.D.left.lines.length, this.D.base.lines.length, this.D.right.lines.length);
    this.lnWidth = Math.max(26, String(mx).length * 8 + 14);
    this.cur = -1;
    this.rebuildOut();
    this.list.setCount(this.rowCount);
    this.drawMap();
  }

  async updateInfo() {
    this.pl.set(this.left); this.pb.set(this.base); this.pr.set(this.right); this.po.set(this.out);
    for (const [side, bar] of [['left', this.pl], ['base', this.pb], ['right', this.pr]]) {
      const S = this.D[side], m = S.meta;
      if (S.err) bar.setInfo([S.err]);
      else if (m) bar.setInfo([fmtTime(m.mtime), (m.encoding || '').toUpperCase() + (m.bom ? ' BOM' : ''), S.lines.length.toLocaleString() + ' lines']);
      else bar.setInfo(side === 'base' && !this.base ? ['No base: every difference is a conflict'] : []);
    }
    let f = null;
    if (this.out) { try { [f] = await rpc.call('info', { paths: [this.out] }); } catch { } }
    this.po.setInfo(!this.out ? ['Choose where to save the result'] : f && f.exists ? ['Exists, will be overwritten on save · ' + fmtTime(f.mtime)] : ['New file']);
  }

  async setPath(side, p) {
    if (side === 'out') { this.out = p; this.touchSession(); this.updateInfo(); this.updateTitle(); return; }
    if (this.dirty && !await ui.confirm('Unsaved changes', 'Discard the merged output?', 'Discard', { danger: true })) { this.updateInfo(); return; }
    this.dirty = false;
    this[side] = p; this.reload();
  }
  async setPaths(a, b, c) { this.dirty = false; this.left = a || ''; this.right = b || ''; if (c) this.base = c; this.reload(); }
  async swap() { [this.left, this.right] = [this.right, this.left]; this.reload(); }

  // ---- regions ----
  slice(g, side) {
    const key = side === 'left' ? 'l' : side === 'right' ? 'r' : 'b';
    return this.D[side].lines.slice(g[key][0], g[key][1]);
  }
  // Lines a region contributes to the output, or null while a conflict is unresolved.
  resolved(g) {
    switch (g.choice) {
      case 'left': return this.slice(g, 'left');
      case 'right': return this.slice(g, 'right');
      case 'base': return this.slice(g, 'base');
      case 'lr': return [...this.slice(g, 'left'), ...this.slice(g, 'right')];
      case 'rl': return [...this.slice(g, 'right'), ...this.slice(g, 'left')];
      case 'custom': return g.custom || [];
      default: return null;
    }
  }
  regAtRow(row) {
    const rs = this.regs;
    if (!rs.length || row < 0) return -1;
    let lo = 0, hi = rs.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (rs[mid].row0 <= row) lo = mid; else hi = mid - 1; }
    return lo;
  }

  rebuildOut() {
    const ot = [], oreg = [], oph = [];
    this.regs.forEach((g, ri) => {
      g.o0 = ot.length;
      const ls = this.resolved(g);
      if (ls) for (const s of ls) { ot.push(s); oreg.push(ri); oph.push(false); }
      else { ot.push('⚠ Unresolved conflict: take left, base or right (Alt+←, Alt+↓, Alt+→), or edit it'); oreg.push(ri); oph.push(true); }
      g.on = ot.length - g.o0;
    });
    this.ot = ot; this.oreg = oreg; this.oph = oph;
    this.olist.setCount(ot.length);
  }

  outText(markers) {
    const lines = [];
    for (const g of this.regs) {
      const ls = this.resolved(g);
      if (ls) lines.push(...ls);
      else if (markers) lines.push('<<<<<<< ' + (baseName(this.left) || 'left'), ...this.slice(g, 'left'), '||||||| ' + (baseName(this.base) || 'base'), ...this.slice(g, 'base'), '=======', ...this.slice(g, 'right'), '>>>>>>> ' + (baseName(this.right) || 'right'));
    }
    return lines;
  }

  counts() {
    let conflicts = 0, open = 0, auto = 0;
    for (const g of this.regs) {
      if (g.type === 'conflict') { conflicts++; if (!g.choice) open++; } else if (g.type !== 'stable') auto++;
    }
    return { conflicts, open, auto };
  }

  // ---- changing choices ----
  snap() { this.undoStack.push(this.regs.map((g) => [g.choice, g.custom])); if (this.undoStack.length > 200) this.undoStack.shift(); }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.regs.forEach((g, i) => { [g.choice, g.custom] = s[i]; });
    this.changed();
  }
  changed() {
    this.dirty = true;
    this.rebuildOut();
    this.list.refresh();
    this.renderStatus(); this.updateButtons(); this.drawMap();
  }
  take(choice, ri = this.cur) {
    const g = this.regs[ri];
    if (!g) { ui.toast('Pick a section first (F8 / F9)'); return; }
    if (g.type === 'stable') return;
    const wasOpen = g.type === 'conflict' && !g.choice;
    this.snap();
    g.choice = choice; g.custom = null;
    this.changed();
    if (wasOpen && this.regs.some((x) => x.type === 'conflict' && !x.choice)) this.jump(1, true, true);
    else if (wasOpen) ui.toast('All conflicts resolved');
  }
  reset(ri = this.cur) {
    const g = this.regs[ri];
    if (!g || g.type === 'stable') return;
    this.snap();
    g.choice = g.type === 'conflict' ? null : g.type === 'right' ? 'right' : 'left'; g.custom = null;
    this.changed();
  }
  async editRegion(ri) {
    const g = this.regs[ri];
    if (!g || g.type === 'stable') { ui.toast('Select a changed section to edit'); return; }
    const cur = this.resolved(g) || this.slice(g, 'left');
    const ta = h('textarea', { spellcheck: 'false', style: { width: '100%', height: '260px', font: '13px var(--mono)', whiteSpace: 'pre' } });
    ta.value = cur.join('\n');
    const v = await ui.modal({ title: 'Edit merged section', width: 720, body: ta, buttons: [{ label: 'Cancel', value: null }, { label: 'OK', value: () => ta.value, primary: true }] });
    if (v == null) return;
    this.snap();
    g.custom = v === '' ? [] : v.replace(/\r\n|\r/g, '\n').replace(/\n$/, '').split('\n');
    g.choice = 'custom';
    this.changed();
  }

  // ---- navigation ----
  jump(d, conflictsOnly, quiet) {
    const ok = (g) => conflictsOnly ? g.type === 'conflict' && !g.choice : g.type !== 'stable';
    const n = this.regs.length;
    let i = this.cur;
    if (i < 0) i = d > 0 ? -1 : n;
    for (let k = 0; k < n; k++) {
      i += d;
      if (i < 0 || i >= n) { if (Settings.v.wrapDiffs || conflictsOnly) i = (i + n) % n; else break; }
      if (ok(this.regs[i])) { this.go(i); return; }
    }
    if (!quiet) ui.toast(conflictsOnly ? 'No unresolved conflicts' : d > 0 ? 'No more changes below' : 'No more changes above');
  }
  go(ri) {
    this.cur = ri;
    const g = this.regs[ri];
    this.list.scrollTo(g.row0);
    this.olist.scrollTo(g.o0);
    this.list.refresh(); this.olist.refresh();
    this.updateButtons(); this.drawMap();
  }

  // ---- rendering ----
  cellClass(g, side, idx) {
    if (idx == null) return 'fill';
    switch (g.type) {
      case 'left': return side === 'left' ? 'mL' : side === 'base' ? 'mO' : '';
      case 'right': return side === 'right' ? 'mR' : side === 'base' ? 'mO' : '';
      case 'both': return side === 'base' ? 'mO' : 'mB';
      case 'conflict': return side === 'base' ? 'mO' : 'mX';
      default: return '';
    }
  }
  picked(g, side) {
    const c = g.choice;
    return g.type !== 'stable' && (c === side || (c === 'lr' || c === 'rl') && side !== 'base');
  }
  renderTop(i) {
    const ri = this.regAtRow(i), g = this.regs[ri];
    const k = i - g.row0;
    const row = h('div', { class: 'mg-row' + (ri === this.cur ? ' cur' : '') + (g.type === 'conflict' ? (g.choice ? ' res' : ' unres') : '') });
    for (const [side, key] of [['left', 'l'], ['base', 'b'], ['right', 'r']]) {
      const idx = g[key][0] + k < g[key][1] ? g[key][0] + k : null;
      const cell = h('div', { class: 'mg-c ' + this.cellClass(g, side, idx) + (this.picked(g, side) ? ' pick' : '') },
        h('span', { class: 'ln', style: { width: this.lnWidth + 'px' } }, idx == null ? '' : String(idx + 1)),
        h('span', { class: 'tx' }, idx == null ? '' : this.D[side].lines[idx]));
      row.append(cell);
    }
    row.addEventListener('mousedown', (e) => { if (e.button === 0 || e.button === 2) this.select(ri, false); });
    row.addEventListener('dblclick', (e) => { e.preventDefault(); if (g.type !== 'stable') this.editRegion(ri); });
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); this.select(ri, false); this.regionMenu(ri, e); });
    return row;
  }
  renderOut(j) {
    const ri = this.oreg[j], g = this.regs[ri];
    const row = h('div', { class: 'mg-orow' + (ri === this.cur ? ' cur' : '') + (this.oph[j] ? ' ph' : '') + ' o-' + (g.type === 'stable' ? 's' : g.choice === 'custom' ? 'E' : g.choice === 'right' ? 'R' : g.choice === 'base' ? 'O' : g.choice === 'left' ? 'L' : g.choice ? 'B' : 'X') });
    row.append(h('span', { class: 'ln', style: { width: this.lnWidth + 'px' } }, this.oph[j] ? '' : String(j + 1)), h('span', { class: 'tx' }, this.ot[j]));
    row.addEventListener('mousedown', (e) => { if (e.button === 0 || e.button === 2) this.select(ri, true); });
    row.addEventListener('dblclick', (e) => { e.preventDefault(); if (g.type !== 'stable') this.editRegion(ri); });
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); this.select(ri, true); this.regionMenu(ri, e); });
    return row;
  }
  // Click on a section: highlight it everywhere; scroll the other pane to match.
  select(ri, fromOut) {
    if (this.cur === ri) return;
    this.cur = ri;
    const g = this.regs[ri];
    if (fromOut) this.list.scrollTo(g.row0); else this.olist.scrollTo(g.o0);
    // Restyle in place (refresh() from a mousedown would swallow the double-click).
    for (const [list, key] of [[this.list, 'row'], [this.olist, 'orow']]) {
      for (const [i, el] of list.rows) {
        const r = list === this.list ? this.regAtRow(i) : this.oreg[i];
        el.classList.toggle('cur', r === ri);
      }
    }
    this.updateButtons(); this.drawMap();
  }
  regionMenu(ri, e) {
    const g = this.regs[ri];
    const ch = (c) => g.choice === c;
    const ro = g.type === 'stable';
    ui.menu(e.clientX, e.clientY, [
      { label: 'Take left', key: 'Alt+←', check: ch('left'), disabled: ro, action: () => this.take('left', ri) },
      { label: 'Take base', key: 'Alt+↓', check: ch('base'), disabled: ro, action: () => this.take('base', ri) },
      { label: 'Take right', key: 'Alt+→', check: ch('right'), disabled: ro, action: () => this.take('right', ri) },
      { label: 'Take left, then right', check: ch('lr'), disabled: ro, action: () => this.take('lr', ri) },
      { label: 'Take right, then left', check: ch('rl'), disabled: ro, action: () => this.take('rl', ri) },
      '-',
      { label: 'Edit this section…', key: 'Enter', disabled: ro, action: () => this.editRegion(ri) },
      { label: g.type === 'conflict' ? 'Mark unresolved' : 'Back to automatic', disabled: ro, action: () => this.reset(ri) },
      '-',
      { label: 'Resolve all remaining conflicts: take left', disabled: !this.counts().open, action: () => this.takeAllOpen('left') },
      { label: 'Resolve all remaining conflicts: take right', disabled: !this.counts().open, action: () => this.takeAllOpen('right') },
    ]);
  }
  takeAllOpen(choice) {
    this.snap();
    for (const g of this.regs) if (g.type === 'conflict' && !g.choice) g.choice = choice;
    this.changed();
  }

  drawMap() {
    const cv = this.mapCanvas, box = this.map.getBoundingClientRect();
    if (!box.height) return;
    const dpr = devicePixelRatio || 1;
    cv.width = box.width * dpr; cv.height = box.height * dpr;
    const c = cv.getContext('2d'); c.scale(dpr, dpr);
    c.fillStyle = '#202020'; c.fillRect(0, 0, box.width, box.height);
    const total = this.rowCount || 1;
    const col = { left: '#4a7fd0', right: '#3ea565', both: '#8f6be8' };
    this.regs.forEach((g, ri) => {
      if (g.type === 'stable') return;
      c.fillStyle = g.type === 'conflict' ? (g.choice ? '#a56a6e' : '#e5484d') : col[g.type];
      c.fillRect(1, g.row0 / total * box.height, box.width - 2, Math.max(2, g.n / total * box.height));
      if (ri === this.cur) { c.strokeStyle = '#ffcc66'; c.strokeRect(0.5, g.row0 / total * box.height - 0.5, box.width - 1, Math.max(3, g.n / total * box.height + 1)); }
    });
    const sc = this.scroller;
    if (sc.scrollHeight) { c.strokeStyle = 'rgba(255,255,255,.55)'; c.strokeRect(0.5, sc.scrollTop / sc.scrollHeight * box.height + 0.5, box.width - 1, Math.max(4, sc.clientHeight / sc.scrollHeight * box.height - 1)); }
  }

  updateButtons() {
    const g = this.regs[this.cur], on = g && g.type !== 'stable';
    for (const k of ['tkL', 'tkB', 'tkR', 'tkLR', 'edit']) this.btn[k].classList.toggle('disabled', !on);
    this.btn.undo.classList.toggle('disabled', !this.undoStack.length);
    const { open } = this.counts();
    this.btn.nextC.classList.toggle('disabled', !open); this.btn.prevC.classList.toggle('disabled', !open);
    this.po.setDirty(this.dirty);
    this.renderStatus();
  }
  renderStatus() {
    const { conflicts, open, auto } = this.counts();
    this.status.innerHTML = '';
    this.status.append(
      h('span', { class: open ? 'red' : '' }, conflicts ? (open ? `${open} of ${conflicts} conflict(s) unresolved` : `✓ All ${conflicts} conflict(s) resolved`) : '✓ No conflicts'),
      h('span', null, `${auto} change(s) merged automatically`));
    if (this.dirty) this.status.append(h('span', null, 'Output not saved'));
  }

  // ---- saving ----
  async saveAs() {
    const p = await rpc.call('pickSaveFile', { initial: this.out || this.left || '' });
    if (p) await this.saveTo(p);
  }
  save() { return this.saveTo(''); }
  async saveTo(asPath) {
    const { open } = this.counts();
    if (open && !await ui.confirm('Unresolved conflicts', `${open} conflict(s) are still unresolved. Save anyway, with <<<<<<< / ======= / >>>>>>> markers around them?`, 'Save with markers', { danger: true })) return;
    let path = asPath || this.out;
    if (!path) { path = await rpc.call('pickSaveFile', { initial: '' }); if (!path) return; }
    const D = this.D, m = (D.left.meta || D.right.meta || D.base.meta) || { encoding: 'utf-8', bom: false, eol: 'PC' };
    const src = D.left.lines.length || !D.right.lines.length ? D.left : D.right;
    const lines = this.outText(true);
    try {
      await rpc.call('text.save', { path, text: lines.join('\n') + (src.final && lines.length ? '\n' : ''), encoding: m.encoding, bom: m.bom, eol: m.eol, backup: App.backupOpts('save') });
      this.out = path; this.dirty = !!open;
      this.touchSession();
      this.updateInfo(); this.updateTitle(); this.updateButtons();
      ui.toast('Saved ' + baseName(path));
    } catch (e) { ui.error(e); }
  }

  onKey(e) {
    if (e.target.closest && e.target.closest('input,textarea,select') && !e.ctrlKey && !e.key.startsWith('F')) return;
    const k = e.key, K = k.length === 1 ? k.toUpperCase() : k;
    const go = (fn) => { e.preventDefault(); fn(); };
    if (k === 'F8' && !e.shiftKey) go(() => this.jump(1, false));
    else if ((k === 'F8' && e.shiftKey) || (e.ctrlKey && k === 'ArrowUp')) go(() => this.jump(-1, false));
    else if (e.ctrlKey && k === 'ArrowDown') go(() => this.jump(1, false));
    else if (k === 'F9') go(() => this.jump(e.shiftKey ? -1 : 1, true));
    else if (e.altKey && e.ctrlKey && k === 'ArrowRight') go(() => this.take('lr'));
    else if (e.altKey && k === 'ArrowLeft') go(() => this.take('left'));
    else if (e.altKey && k === 'ArrowRight') go(() => this.take('right'));
    else if (e.altKey && k === 'ArrowDown') go(() => this.take('base'));
    else if (e.ctrlKey && K === 'S') go(() => this.save());
    else if (e.ctrlKey && K === 'Z' && !(e.target.closest && e.target.closest('input,textarea'))) go(() => this.undo());
    else if (k === 'F12') go(() => this.saveAs());
    else if (k === 'Enter' && this.cur >= 0 && !(e.target.closest && e.target.closest('input,textarea,select,button'))) go(() => this.editRegion(this.cur));
    else if (k === 'Escape' && Settings.v.escCloses && !$('.modal-bg')) Tabs.close(this);
  }
  onShow() { setTimeout(() => { this.drawMap(); this.list.draw(); this.olist.draw(); }, 0); }
};
