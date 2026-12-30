'use strict';
// Text Compare: aligned side-by-side diff with word highlights, overview map, section copy, line editing and save.

Views.text = class TextView extends CompareView {
  constructor(left, right) {
    super('text', left, right);
    this.filter = 'all';
    this.ignoreWhitespace = Settings.v.ignoreWhitespace;
    this.ignoreCase = Settings.v.ignoreCase;
    this.S = { left: this.emptySide(), right: this.emptySide() };
    this.rows = []; this.hunks = []; this.cur = -1; this.caret = -1;
    this.undoStack = [];
    this.wordCache = new Map();
    this.synCache = {};
    this.pins = [];                                   // Align With: [{ l, r }] line pairs forced to line up
    this.isolated = { left: new Set(), right: new Set() };  // lines that must not match anything
    this.replacements = [];                           // [{ from, to }]: "from" on the left counts as "to" on the right
    this.ignoredH = new Set();                        // sections marked Ignored ("l0:r0")
    this.selSide = 'left'; this.selA = -1; this.selB = -1;   // selected rows (one side)
    this.alignFrom = null;
    this.build();
  }

  emptySide() { return { lines: [], meta: null, dirty: false, final: true, err: null }; }

  build() {
    const tb = h('div', { class: 'toolbar' });
    this.btn = {};
    const add = (k, ic, label, fn, title) => { const b = toolbarButton(ic, label, fn, title); this.btn[k] = b; tb.append(b); return b; };
    add('home', 'home', 'Home', () => Tabs.activate(Home));
    tb.append(toolbarSep());
    add('all', 'all', 'All', () => this.setFilter('all'), 'Show all lines');
    add('diffs', 'diffs', 'Diffs', () => this.setFilter('diffs'), 'Show differences with context lines');
    add('same', 'same', 'Same', () => this.setFilter('same'), 'Show identical lines only');
    tb.append(toolbarSep());
    add('ws', 'ws', 'Whitespace', () => { this.ignoreWhitespace = !this.ignoreWhitespace; this.recompute(); }, 'Ignore whitespace differences');
    add('case', 'case', 'Case', () => { this.ignoreCase = !this.ignoreCase; this.recompute(); }, 'Ignore case');
    tb.append(toolbarSep());
    add('next', 'next', 'Next Section', () => this.jump(1), 'Next difference (F8, Ctrl+↓)');
    add('prev', 'prev', 'Prev Section', () => this.jump(-1), 'Previous difference (Shift+F8, Ctrl+↑)');
    tb.append(toolbarSep());
    add('copyR', 'copyR', 'Copy to Right', () => this.copyHunk('r'), 'Copy the current difference to the right (Alt+→)');
    add('copyL', 'copyL', 'Copy to Left', () => this.copyHunk('l'), 'Copy the current difference to the left (Alt+←)');
    add('undo', 'undo', 'Undo', () => this.undo(), 'Undo (Ctrl+Z)');
    tb.append(toolbarSep());
    add('find', 'find', 'Find', () => this.showFind(), 'Find (Ctrl+F)');
    add('swap', 'swap', 'Swap', () => this.swap());
    add('reload', 'refresh', 'Reload', () => this.reload(), 'Reload both files (F5)');
    add('table', 'tablev', 'Table', () => App.openCompare(this.left, this.right, 'table', this.fromFolder), 'Open as Table Compare (CSV/TSV)');
    add('data', 'datav', 'Data', () => App.openCompare(this.left, this.right, 'data', this.fromFolder), 'Open as Data Compare (JSON / XML / YAML / .reg, ignores key order and formatting)');
    add('hex', 'hexv', 'Hex', () => App.openCompare(this.left, this.right, 'hex', this.fromFolder), 'Open these files in Hex Compare');

    this.pl = makePathBar(this, 'left', 'file');
    this.pr = makePathBar(this, 'right', 'file');
    this.banner = h('div', { style: { display: 'none' } });
    this.findbar = h('div', { class: 'findbar', style: { display: 'none' } });

    this.map = h('div', { class: 'tc-map', title: 'Overview — click to jump' });
    this.mapCanvas = h('canvas');
    this.map.append(this.mapCanvas);
    this.paneL = h('div', { class: 'tc-pane vscroll' });
    this.paneR = h('div', { class: 'tc-pane vscroll' });
    this.mid = h('div', { class: 'tc-mid' });
    this.midInner = h('div', { class: 'inner' });
    this.mid.append(this.midInner);
    this.listL = new VList(this.paneL, (i) => this.renderRow(i, 'left'), { onDraw: () => this.drawMid() });
    this.listR = new VList(this.paneR, (i) => this.renderRow(i, 'right'));
    // Keep both panes scrolled together.
    let sync = false;
    const link = (a, b) => a.addEventListener('scroll', () => {
      if (sync) { sync = false; return; }
      if (b.scrollTop !== a.scrollTop || b.scrollLeft !== a.scrollLeft) { sync = true; b.scrollTop = a.scrollTop; b.scrollLeft = a.scrollLeft; }
      this.drawMap(); this.drawMid();
    });
    link(this.paneL, this.paneR); link(this.paneR, this.paneL);
    this.paneL.addEventListener('wheel', () => { sync = false; }, { passive: true });
    this.paneR.addEventListener('wheel', () => { sync = false; }, { passive: true });
    new ResizeObserver(() => this.drawMap()).observe(this.map);
    const mapJump = (e) => {
      const r = this.map.getBoundingClientRect();
      const f = (e.clientY - r.top) / r.height;
      this.paneL.scrollTop = f * this.paneL.scrollHeight - this.paneL.clientHeight / 2;
    };
    this.map.addEventListener('mousedown', (e) => { mapJump(e); const mv = (ev) => mapJump(ev); const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });

    this.body = h('div', { class: 'tc-body' }, this.map, this.paneL, this.mid, this.paneR);
    this.status = h('div', { class: 'statusbar' });
    this.el.append(tb, h('div', { class: 'paths withmap' }, h('div', { style: { background: 'var(--panel)' } }), this.pl.el, h('div', { style: { background: 'var(--panel)' } }), this.pr.el),
      this.banner, this.findbar, this.body, this.status);
    this.updateButtons();
  }

  focusPath() { setTimeout(() => this.pl.input.focus(), 0); }
  isDirty() { return this.S.left.dirty || this.S.right.dirty; }
  setFilter(f) { this.filter = f; this.buildRows(); this.updateButtons(); }

  updateButtons() {
    for (const f of ['all', 'diffs', 'same']) this.btn[f].classList.toggle('on', this.filter === f);
    this.btn.ws.classList.toggle('on', this.ignoreWhitespace);
    this.btn.case.classList.toggle('on', this.ignoreCase);
    const h0 = this.hunks[this.cur];
    this.btn.copyR.classList.toggle('disabled', !h0 || h0.eq);
    this.btn.copyL.classList.toggle('disabled', !h0 || h0.eq);
    this.btn.undo.classList.toggle('disabled', !this.undoStack.length);
    this.btn.hex.classList.toggle('disabled', !this.left && !this.right);
    this.btn.table.classList.toggle('disabled', !this.left && !this.right);
    this.btn.data.classList.toggle('disabled', !this.left && !this.right);
    this.pl.setDirty(this.S.left.dirty);
    this.pr.setDirty(this.S.right.dirty);
  }

  async setPath(side, p) {
    if (this.S[side].dirty && !await ui.confirm('Unsaved changes', `Discard your changes to ${baseName(this[side])}?`, 'Discard', { danger: true })) { (side === 'left' ? this.pl : this.pr).set(this[side]); return; }
    super.setPath(side, p);
  }
  async swap() { [this.left, this.right] = [this.right, this.left]; [this.S.left, this.S.right] = [this.S.right, this.S.left]; this.undoStack = []; this.afterLoad(); }

  async reload() {
    if (this.isDirty() && !await ui.confirm('Unsaved changes', 'Reload and discard your changes?', 'Reload', { danger: true })) return;
    this.undoStack = [];
    await Promise.all(['left', 'right'].map((s) => this.loadSide(s)));
    if (this.left || this.right) this.touchSession();
    this.afterLoad(true);
  }

  async loadSide(side) {
    const S = this.S[side] = this.emptySide();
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

  afterLoad(first) {
    this._counts = this.S.left.lines.length + ':' + this.S.right.lines.length;
    this.pl.set(this.left); this.pr.set(this.right);
    for (const side of ['left', 'right']) {
      const S = this.S[side], m = S.meta, bar = side === 'left' ? this.pl : this.pr;
      if (S.err) bar.setInfo([S.err]);
      else if (m) bar.setInfo([fmtTime(m.mtime), fmtSize(m.size) + ' bytes', (m.encoding || '').toUpperCase() + (m.bom ? ' BOM' : ''), m.mixed ? m.eol + ' (mixed)' : m.eol, S.lines.length.toLocaleString() + ' lines']);
      else bar.setInfo([]);
    }
    this.updateTitle();
    this.recompute(first);
  }

  // ---- diff and rows ----
  recompute(first) {
    this.hunks = this.computeHunks();
    this.wordCache.clear();
    this.synCache = {};
    const scroll = this.paneL.scrollTop;
    this.buildRows();
    if (first && Settings.v.firstDiffOnLoad) { this.cur = -1; this.caret = -1; this.jump(1, true); }
    else this.paneL.scrollTop = scroll;
    this.renderBanner();
    this.updateButtons();
  }

  applyRepl(s) { for (const r of this.replacements) if (r.from) s = s.split(r.from).join(r.to); return s; }

  // Line diff with the user's alignments, isolated lines and replacements applied.
  computeHunks() {
    const opts = { ignoreWhitespace: this.ignoreWhitespace, ignoreCase: this.ignoreCase };
    const L = this.S.left.lines, R = this.S.right.lines;
    const plain = !this.pins.length && !this.isolated.left.size && !this.isolated.right.size && !this.replacements.length;
    const keyL = plain ? L : L.map((s, i) => this.isolated.left.has(i) ? '\u0000iso-l' + i : this.applyRepl(s));
    const keyR = plain ? R : R.map((s, i) => this.isolated.right.has(i) ? '\u0000iso-r' + i : s);
    // Alignments must go forward on both sides.
    const ok = []; let lastR = -1;
    for (const p of [...this.pins].sort((a, b) => a.l - b.l)) if (p.l < L.length && p.r < R.length && p.r > lastR) { ok.push(p); lastR = p.r; }
    this.pins = ok;
    const out = [];
    const push = (x) => {
      if (x.l1 === x.l0 && x.r1 === x.r0) return;
      const last = out[out.length - 1];
      if (last && last.eq === x.eq && !last.pin && !x.pin && last.l1 === x.l0 && last.r1 === x.r0) { last.l1 = x.l1; last.r1 = x.r1; }
      else out.push(x);
    };
    let l0 = 0, r0 = 0;
    const seg = (l1, r1) => {
      if (l1 > l0 || r1 > r0) for (const x of Diff.diffLines(keyL.slice(l0, l1), keyR.slice(r0, r1), opts)) push({ eq: x.eq, l0: x.l0 + l0, l1: x.l1 + l0, r0: x.r0 + r0, r1: x.r1 + r0 });
    };
    for (const p of ok) {
      seg(p.l, p.r);
      const same = Diff.diffLines([keyL[p.l]], [keyR[p.r]], opts).every((x) => x.eq);
      push({ eq: same, l0: p.l, l1: p.l + 1, r0: p.r, r1: p.r + 1, pin: true });
      l0 = p.l + 1; r0 = p.r + 1;
    }
    seg(L.length, R.length);
    for (const x of out) if (!x.eq && this.ignoredH.has(x.l0 + ':' + x.r0)) x.ign = true;
    return out;
  }

  buildRows() {
    const rows = [];
    const ctx = Math.max(0, +Settings.v.contextLines || 0);
    const H = this.hunks;
    this.hunkRow = new Map();
    H.forEach((hk, hi) => {
      if (hk.eq) {
        const n = hk.l1 - hk.l0;
        if (this.filter === 'diffs') {
          const before = hi > 0 ? ctx : 0, after = hi < H.length - 1 ? ctx : 0;
          if (n <= before + after + 1) { for (let k = 0; k < n; k++) rows.push({ l: hk.l0 + k, r: hk.r0 + k, h: hi }); }
          else {
            for (let k = 0; k < before; k++) rows.push({ l: hk.l0 + k, r: hk.r0 + k, h: hi });
            rows.push({ sep: n - before - after, h: hi });
            for (let k = n - after; k < n; k++) rows.push({ l: hk.l0 + k, r: hk.r0 + k, h: hi });
          }
        } else for (let k = 0; k < n; k++) rows.push({ l: hk.l0 + k, r: hk.r0 + k, h: hi });
      } else if (this.filter !== 'same') {
        const nl = hk.l1 - hk.l0, nr = hk.r1 - hk.r0, n = Math.max(nl, nr);
        this.hunkRow.set(hi, rows.length);
        for (let k = 0; k < n; k++) rows.push({ l: k < nl ? hk.l0 + k : null, r: k < nr ? hk.r0 + k : null, h: hi, d: true });
      }
    });
    this.rows = rows;
    // Pane width: longest line.
    const tab = +Settings.v.tabSize || 4;
    const width = (lines) => { let m = 0; for (const s of lines) { let w = s.length; if (s.includes('\t')) w += (tab - 1) * (s.split('\t').length - 1); if (w > m) m = w; } return m; };
    const cw = this.charWidth();
    const digits = String(Math.max(this.S.left.lines.length, this.S.right.lines.length, 9)).length;
    this.lnWidth = digits * cw + 14;
    const w = Math.max(width(this.S.left.lines), width(this.S.right.lines)) * cw + this.lnWidth + 40;
    this.listL.setCount(rows.length, w);
    this.listR.setCount(rows.length, w);
    this.drawMap();
    this.renderStatus();
  }

  charWidth() {
    const c = this._cv || (this._cv = document.createElement('canvas').getContext('2d'));
    const fs = Math.max(9, Math.min(22, +Settings.v.fontSize || 13));
    c.font = `${fs}px "Cascadia Mono", Consolas, monospace`;
    return c.measureText('MMMMMMMMMM').width / 10;
  }

  words(li, ri) {
    const k = li + ':' + ri;
    let w = this.wordCache.get(k);
    if (!w) { w = Diff.diffWords(this.S.left.lines[li], this.S.right.lines[ri], { ignoreWhitespace: this.ignoreWhitespace, ignoreCase: this.ignoreCase }); this.wordCache.set(k, w); }
    return w;
  }

  // Syntax tokens for one line of a side. The whole side is tokenized once (block comments need the lines before) and kept until recompute().
  syn(side, idx) {
    if (Settings.v.syntaxHighlight === false) return null;
    let c = this.synCache[side];
    if (c === undefined) {
      const other = side === 'left' ? 'right' : 'left';
      const lang = Syntax.langFor(this[side]) || Syntax.langFor(this[other]);
      c = this.synCache[side] = lang ? Syntax.tokenize(this.S[side].lines, lang) : null;
    }
    return c ? c[idx] : null;
  }

  onSettings() { this.listL.refresh(); this.listR.refresh(); }

  renderRow(i, side) {
    const r = this.rows[i];
    const row = h('div');
    if (r.sep) {
      row.className = 'sep';
      row.append(h('span', { class: 'ln', style: { width: this.lnWidth + 'px' } }, ''), h('span', { class: 'tx' }, `⋯ ${r.sep.toLocaleString()} identical line(s) hidden`));
      row.addEventListener('dblclick', () => { this.filter = 'all'; this.buildRows(); this.updateButtons(); });
      return row;
    }
    const idx = side === 'left' ? r.l : r.r;
    const S = this.S[side];
    const cls = [];
    if (idx == null) cls.push('fill');
    else if (r.d) {
      const other = side === 'left' ? r.r : r.l;
      cls.push(other == null ? (side === 'left' ? 'chg' : 'add') : 'chg');
    }
    if (r.h === this.cur && r.d) cls.push('cur');
    if (i === this.caret) cls.push('caret');
    if (side === this.selSide && this.inSel(i)) cls.push('lsel');
    const hk0 = this.hunks[r.h];
    if (hk0 && hk0.ign) cls.push('ign');
    if (hk0 && hk0.pin) cls.push('pin');
    if (idx != null && this.isolated[side].has(idx)) cls.push('iso');
    if (this.found && this.found.row === i) cls.push('found');
    if (this.bms && this.bms.size && this.bms.has(this.bmKey(i))) cls.push('bm');
    row.className = cls.join(' ');
    const ln = h('span', { class: 'ln', style: { width: this.lnWidth + 'px' } }, idx == null ? '' : String(idx + 1));
    const tx = h('span', { class: 'tx' });
    if (idx != null) {
      const s = S.lines[idx];
      const toks = this.syn(side, idx);
      if (r.d && r.l != null && r.r != null) {
        const w = this.words(r.l, r.r)[side === 'left' ? 'l' : 'r'];
        if (toks) tx.innerHTML = Syntax.html(s, toks, w);
        else {
          let html = '', p = 0;
          for (const [a, b] of w) { html += esc(s.slice(p, a)) + '<span class="wd">' + esc(s.slice(a, b)) + '</span>'; p = b; }
          tx.innerHTML = html + esc(s.slice(p));
        }
      } else if (toks) tx.innerHTML = Syntax.html(s, toks, null);
      else tx.textContent = s;
    }
    row.append(ln, tx);
    row.addEventListener('mousedown', (e) => { if (e.button === 0 && !e.target.closest('.edit')) this.pointer(i, side, e); });
    row.addEventListener('dblclick', (e) => { e.preventDefault(); this.editLine(i, side); });
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!(side === this.selSide && this.inSel(i))) this.pointer(i, side, {}); this.rowMenu(i, side, e); });
    return row;
  }

  inSel(i) { return this.selA >= 0 && i >= Math.min(this.selA, this.selB) && i <= Math.max(this.selA, this.selB); }

  // Mouse down on a row: finish an Align With, extend (Shift) or start the selection.
  pointer(i, side, e) {
    if (this.alignFrom) { this.finishAlign(i, side); return; }
    if (e.shiftKey && this.selA >= 0 && side === this.selSide) this.selB = i;
    else { this.selSide = side; this.selA = this.selB = i; }
    this.setCaret(i);
    // Dragging selects text across rows: make every row the text touches part of the line selection.
    if (e.button === 0) document.addEventListener('mouseup', () => setTimeout(() => this.syncTextSel(side), 0), { once: true });
  }

  rowIndexOf(node, side) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement)?.closest('.vrow');
    if (!el) return -1;
    for (const [j, x] of (side === 'left' ? this.listL : this.listR).rows) if (x === el) return j;
    return -1;
  }
  syncTextSel(side) {
    const s = window.getSelection();
    if (!s || s.isCollapsed || this.selSide !== side) return;
    const a = this.rowIndexOf(s.anchorNode, side), b = this.rowIndexOf(s.focusNode, side);
    if (a < 0 || b < 0 || a === b) return;
    let lo = Math.min(a, b), hi = Math.max(a, b);
    // A selection that ends at the very start of a row's text doesn't really include that row.
    const endNode = a > b ? s.anchorNode : s.focusNode, endOff = a > b ? s.anchorOffset : s.focusOffset;
    const tx = (endNode.nodeType === 1 ? endNode : endNode.parentElement).closest('.vrow')?.querySelector('.tx');
    if (tx && hi > lo) { const r = document.createRange(); r.setStart(tx, 0); try { r.setEnd(endNode, endOff); if (r.toString() === '') hi--; } catch { } }
    this.selA = a <= b ? lo : hi; this.selB = a <= b ? hi : lo;
    this.setCaret(this.selB);
  }

  setCaret(i) {
    this.caret = i;
    const r = this.rows[i];
    if (r && r.d) this.cur = r.h;
    // Restyle the rows in place: rebuilding them would swallow a double-click.
    for (const [list, side] of [[this.listL, 'left'], [this.listR, 'right']]) for (const [j, el] of list.rows) {
      const x = this.rows[j];
      if (!x || x.sep) continue;
      el.classList.toggle('caret', j === i);
      el.classList.toggle('cur', !!x.d && x.h === this.cur);
      el.classList.toggle('lsel', side === this.selSide && this.inSel(j));
    }
    this.updateButtons(); this.renderStatus();
  }

  // Line indexes (in the file) of the selected rows on a side.
  selLines(side = this.selSide) {
    if (this.selA < 0) return [];
    const k = side === 'left' ? 'l' : 'r', out = [];
    for (let j = Math.min(this.selA, this.selB); j <= Math.max(this.selA, this.selB); j++) { const r = this.rows[j]; if (r && !r.sep && r[k] != null) out.push(r[k]); }
    return out;
  }
  selText(side = this.selSide) { const L = this.S[side].lines; return this.selLines(side).map((i) => L[i]).join('\r\n'); }

  // Where a new line goes on `side` for row j: after the nearest line above it on that side.
  insertPos(j, side) {
    const k = side === 'left' ? 'l' : 'r';
    for (let x = j; x >= 0; x--) { const r = this.rows[x]; if (r && !r.sep && r[k] != null) return r[k] + (x === j ? 0 : 1); }
    return 0;
  }

  drawMid() {
    // Copy arrows at the first row of each difference.
    if (!this.midInner) return;
    const rh = this.listL.rh, top = this.paneL.scrollTop, hgt = this.paneL.clientHeight;
    this.midInner.innerHTML = '';
    if (!this.hunkRow) return;
    for (const [hi, ri] of this.hunkRow) {
      const y = ri * rh - top;
      if (y < -rh || y > hgt) continue;
      const a = h('div', { class: 'arr', style: { top: y + 'px' } },
        h('b', { title: 'Copy to right', onclick: () => { this.cur = hi; this.copyHunk('r'); } }, '→'),
        h('b', { title: 'Copy to left', onclick: () => { this.cur = hi; this.copyHunk('l'); } }, '←'));
      this.midInner.append(a);
    }
  }

  drawMap() {
    const cv = this.mapCanvas, box = this.map.getBoundingClientRect();
    if (!box.height) return;
    const dpr = devicePixelRatio || 1;
    cv.width = Math.round(box.width * dpr); cv.height = Math.round(box.height * dpr);
    const c = cv.getContext('2d');
    c.scale(dpr, dpr);
    c.fillStyle = '#202020'; c.fillRect(0, 0, box.width, box.height);
    const n = this.rows.length || 1;
    const H = box.height;
    for (let i = 0; i < this.rows.length; i++) {
      const r = this.rows[i];
      if (!r.d) continue;
      // Collapse runs into one rect.
      let j = i; while (j + 1 < this.rows.length && this.rows[j + 1].d && this.rows[j + 1].h === r.h) j++;
      c.fillStyle = r.h === this.cur ? '#ffcc66' : this.hunks[r.h].ign ? '#666' : (this.hunks[r.h].l1 === this.hunks[r.h].l0 ? '#5f8fe0' : '#e0505a');
      const y = i / n * H, y2 = (j + 1) / n * H;
      c.fillRect(1, y, box.width - 2, Math.max(2, y2 - y));
      i = j;
    }
    const sc = this.paneL;
    if (sc.scrollHeight > 0) {
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 1;
      const y = sc.scrollTop / sc.scrollHeight * H, hh = sc.clientHeight / sc.scrollHeight * H;
      c.strokeRect(0.5, y + 0.5, box.width - 1, Math.max(4, hh - 1));
    }
  }

  renderBanner() {
    const b = this.banner;
    b.innerHTML = ''; b.style.display = 'none'; b.className = 'banner';
    const L = this.S.left, R = this.S.right;
    const show = (cls, ...kids) => { b.className = 'banner ' + cls; b.style.display = 'flex'; b.append(...kids); };
    if ((L.meta && L.meta.binary) || (R.meta && R.meta.binary)) {
      show('warn', 'This looks like a binary file.', h('button', { onclick: () => App.openCompare(this.left, this.right, 'hex', this.fromFolder) }, 'Open in Hex Compare'));
      return;
    }
    if (!this.left || !this.right || L.err || R.err) return;
    const diffs = this.hunks.filter((x) => !x.eq && !x.ign).length;
    if (!diffs) {
      const exact = L.lines.length === R.lines.length && L.lines.every((s, i) => s === R.lines[i]);
      const metaSame = L.meta && R.meta && L.meta.encoding === R.meta.encoding && L.meta.eol === R.meta.eol && L.meta.bom === R.meta.bom;
      if (exact && metaSame) show('same', '✓ The files are identical.');
      else if (exact) show('same', `✓ Same text. Only the file format differs: ${(L.meta.encoding + (L.meta.bom ? ' BOM' : '')).toUpperCase()} ${L.meta.eol} ↔ ${(R.meta.encoding + (R.meta.bom ? ' BOM' : '')).toUpperCase()} ${R.meta.eol}.`);
      else show('same', '✓ Same text apart from the ignored differences (whitespace / case).');
    }
  }

  renderStatus() {
    const st = this.status; st.innerHTML = '';
    const diffs = this.hunks.filter((x) => !x.eq && !x.ign);
    const lines = diffs.reduce((a, x) => a + Math.max(x.l1 - x.l0, x.r1 - x.r0), 0);
    st.append(h('span', { class: diffs.length ? 'red' : '' }, `${diffs.length} difference section(s)`), h('span', null, `${lines.toLocaleString()} line(s) differ`));
    if (this.cur >= 0 && !this.hunks[this.cur]?.eq) st.append(h('span', null, `Section ${diffs.indexOf(this.hunks[this.cur]) + 1} of ${diffs.length}`));
    const r = this.rows[this.caret];
    if (r && !r.sep) st.append(h('span', null, `Ln ${r.l != null ? r.l + 1 : '-'} : ${r.r != null ? r.r + 1 : '-'}`));
    if (this.ignoreWhitespace || this.ignoreCase) st.append(h('span', null, 'Ignoring: ' + [this.ignoreWhitespace && 'whitespace', this.ignoreCase && 'case'].filter(Boolean).join(', ')));
    if (this.selA >= 0 && this.selA !== this.selB) st.append(h('span', null, `${this.selLines().length} ${this.selSide} line(s) selected`));
    if (this.pins.length || this.replacements.length) st.append(h('span', null, [this.pins.length && `${this.pins.length} alignment(s)`, this.replacements.length && `${this.replacements.length} replacement(s)`].filter(Boolean).join(', ')));
    if (this.alignFrom) st.append(h('span', { style: { color: 'var(--accent)' } }, `Align With: click the line on the ${this.alignFrom.side === 'left' ? 'right' : 'left'} side (Esc cancels)`));
    if (this.isDirty()) st.append(h('span', { style: { color: 'var(--accent)' } }, 'Modified — Ctrl+S to save'));
  }

  // ---- navigation ----
  jump(d, quiet) {
    const diffIdx = this.hunks.map((x, i) => (x.eq || x.ign ? -1 : i)).filter((i) => i >= 0 && this.hunkRow.has(i));
    if (!diffIdx.length) { if (!quiet) ui.toast('No differences'); return; }
    let target;
    if (this.cur >= 0 && this.hunkRow.has(this.cur)) {
      const pos = diffIdx.indexOf(this.cur);
      target = diffIdx[pos + d];
    } else {
      const [top] = this.listL.visibleRange();
      target = d > 0 ? diffIdx.find((i) => this.hunkRow.get(i) >= top) : [...diffIdx].reverse().find((i) => this.hunkRow.get(i) < top);
    }
    if (target === undefined) {
      if (Settings.v.wrapDiffs) target = d > 0 ? diffIdx[0] : diffIdx[diffIdx.length - 1];
      else { if (!quiet && Settings.v.noMoreDiffMsg !== false) ui.toast(d > 0 ? 'No more differences below' : 'No more differences above'); return; }
    }
    this.cur = target;
    this.caret = this.hunkRow.get(target);
    this.listL.scrollTo(this.caret, 'top');
    this.listL.refresh(); this.listR.refresh();
    this.drawMap(); this.updateButtons(); this.renderStatus();
  }

  // ---- editing ----
  snapshot() {
    this.undoStack.push({ L: this.S.left.lines.slice(), R: this.S.right.lines.slice(), dl: this.S.left.dirty, dr: this.S.right.dirty });
    if (this.undoStack.length > 100) this.undoStack.shift();
  }
  undo() {
    const u = this.undoStack.pop(); if (!u) return;
    this.S.left.lines = u.L; this.S.right.lines = u.R; this.S.left.dirty = u.dl; this.S.right.dirty = u.dr;
    this.changed();
  }
  changed() {
    const n = this.S.left.lines.length + ':' + this.S.right.lines.length;
    if (this._counts && this._counts !== n) { this.pins = []; this.isolated.left.clear(); this.isolated.right.clear(); this.ignoredH.clear(); }
    this._counts = n;
    this.remapBookmarks();
    this.selA = this.selB = -1;
    this.recompute(); Tabs.render();
  }

  // Bookmarks are line numbers, so they must follow their line when lines are inserted or removed above them.
  remapBookmarks() {
    const cur = { left: this.S.left.lines, right: this.S.right.lines };
    const prev = this._bmSnap;
    if (prev && this.bms && this.bms.size) {
      const out = new Set();
      for (const k of this.bms) {
        const side = k[0] === 'l' ? 'left' : 'right'; let idx = +k.slice(1);
        const a = prev[side], b = cur[side], d = b.length - a.length;
        if (d !== 0) {
          let p = 0; const m = Math.min(a.length, b.length);
          while (p < m && a[p] === b[p]) p++;
          let sfx = 0; while (sfx < m - p && a[a.length - 1 - sfx] === b[b.length - 1 - sfx]) sfx++;
          if (idx >= a.length - sfx) idx += d;
          else if (d < 0 && idx >= p && idx < p - d) continue;   // its line was deleted
        }
        out.add(k[0] + idx);
      }
      this.bms = out;
    }
    this._bmSnap = { left: cur.left.slice(), right: cur.right.slice() };
  }

  copyHunk(to) {
    const hk = this.hunks[this.cur];
    if (!hk || hk.eq) return;
    this.snapshot();
    const L = this.S.left, R = this.S.right;
    if (to === 'r') { R.lines.splice(hk.r0, hk.r1 - hk.r0, ...L.lines.slice(hk.l0, hk.l1)); R.dirty = true; }
    else { L.lines.splice(hk.l0, hk.l1 - hk.l0, ...R.lines.slice(hk.r0, hk.r1)); L.dirty = true; }
    const prevCur = this.cur;
    this.cur = -1;
    this.changed();
    if (Settings.v.nextDiffAfterCopy) {
      // Next difference after the one that was just merged.
      const next = this.hunks.findIndex((x, i) => !x.eq && i >= prevCur);
      if (next >= 0) { this.cur = next; this.caret = this.hunkRow.get(next); this.listL.scrollTo(this.caret, 'top'); this.listL.refresh(); this.listR.refresh(); }
    }
    this.updateButtons();
  }

  editLine(i, side) {
    const r = this.rows[i];
    if (!r || r.sep) return;
    const idx = side === 'left' ? r.l : r.r;
    const S = this.S[side];
    const pane = side === 'left' ? this.paneL : this.paneR;
    const list = side === 'left' ? this.listL : this.listR;
    const inp = h('input', { class: 'edit', spellcheck: 'false' });
    inp.value = idx == null ? '' : S.lines[idx];
    inp.style.top = i * list.rh + 'px';
    inp.style.left = this.lnWidth + 'px';
    inp.style.width = Math.max(pane.clientWidth - this.lnWidth - 4, 200) + 'px';
    inp.style.transform = `translateX(${pane.scrollLeft}px)`;
    list.spacer.append(inp);
    inp.focus();
    let done = false;
    const commit = (move) => {
      if (done) return; done = true;
      const val = inp.value;
      inp.remove();
      const old = idx == null ? null : S.lines[idx];
      if (val !== old && !(idx == null && val === '')) {
        this.snapshot();
        if (idx == null) {
          // Filler row: insert a new line where the gap is.
          const hk = this.hunks[r.h];
          const at = side === 'left' ? hk.l1 : hk.r1;
          S.lines.splice(at, 0, val);
        } else S.lines[idx] = val;
        S.dirty = true;
        this.changed();
      }
      if (move) {
        const j = i + move;
        if (j >= 0 && j < this.rows.length) { this.setCaret(j); list.scrollTo(j, 'ensure'); setTimeout(() => this.editLine(j, side), 0); }
      }
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey || e.ctrlKey) commit(0); else { done = true; this.insertAfter(i, side, inp); } }
      else if (e.key === 'Escape') { done = true; inp.remove(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); commit(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); commit(-1); }
      else if (e.key === 'Tab') { e.preventDefault(); const s = inp.selectionStart; inp.setRangeText('\t', s, inp.selectionEnd, 'end'); }
    });
    inp.addEventListener('blur', () => commit(0));
  }

  // Enter in the line editor: split the line at the cursor (with auto indent) and edit the new line.
  insertAfter(i, side, inp) {
    const r = this.rows[i];
    const idx = side === 'left' ? r.l : r.r;
    const S = this.S[side];
    const pos = inp.selectionStart;
    const val = inp.value;
    if (inp.isConnected) inp.remove();
    this.snapshot();
    const head = val.slice(0, pos), tail = val.slice(pos);
    const indent = Settings.v.autoIndent !== false ? (head.match(/^\s*/) || [''])[0] : '';
    let at;
    if (idx == null) { const hk = this.hunks[r.h]; at = side === 'left' ? hk.l1 : hk.r1; S.lines.splice(at, 0, head, indent + tail); at++; }
    else { S.lines.splice(idx, 1, head, indent + tail); at = idx + 1; }
    S.dirty = true;
    this.changed();
    const j = this.rows.findIndex((x) => (side === 'left' ? x.l : x.r) === at);
    if (j >= 0) { this.setCaret(j); (side === 'left' ? this.listL : this.listR).scrollTo(j, 'ensure'); setTimeout(() => { this.editLine(j, side); const e = $('.edit', this.el); if (e) e.setSelectionRange(indent.length, indent.length); }, 0); }
  }

  deleteLines(side, i) {
    const r = this.rows[i];
    const idx = side === 'left' ? r.l : r.r;
    if (idx == null) return;
    this.snapshot();
    this.S[side].lines.splice(idx, 1);
    this.S[side].dirty = true;
    this.changed();
  }

  rowMenu(i, side, e) {
    const r = this.rows[i];
    const hk = r && !r.sep ? this.hunks[r.h] : null;
    const idx = r && !r.sep ? (side === 'left' ? r.l : r.r) : null;
    const other = side === 'left' ? 'right' : 'left';
    const To = other === 'left' ? 'Left' : 'Right', ck = other === 'left' ? 'L' : 'R';
    const lines = this.selLines(side);
    const path = this[side];
    const M = ICONS_MENU;
    const isoOn = lines.length && lines.every((x) => this.isolated[side].has(x));
    ui.menu(e.clientX, e.clientY, [
      { label: 'Align With…', key: 'F7', disabled: idx == null, action: () => this.startAlign(i, side) },
      this.pins.length ? { label: `Remove Alignments (${this.pins.length})`, action: () => { this.pins = []; this.recompute(); } } : null,
      { label: isoOn ? 'Un-isolate' : 'Isolate', disabled: !lines.length, action: () => this.isolate(side) },
      { label: 'Replacement…', action: () => this.replacementDialog() },
      { label: `Copy to ${To}`, icon: other === 'left' ? M.copyLeft : M.copyRight, key: 'Ctrl+' + ck, disabled: !hk || hk.eq, action: () => this.copyHunk(other === 'left' ? 'l' : 'r') },
      { label: `Copy Line to ${To}`, icon: other === 'left' ? M.lineLeft : M.lineRight, key: 'Ctrl+Shift+' + ck, disabled: !lines.length, action: () => this.copyLinesTo(side) },
      { label: 'Increase Indent', key: 'Ctrl+Shift+I', disabled: !lines.length, action: () => this.indent(side, 1) },
      { label: 'Decrease Indent', key: 'Ctrl+Shift+U', disabled: !lines.length, action: () => this.indent(side, -1) },
      '-',
      { label: 'Cut', icon: M.cut, key: 'Ctrl+X', disabled: !lines.length, action: () => this.cut(side) },
      { label: 'Copy', icon: M.copyName, key: 'Ctrl+C', disabled: !lines.length, action: () => this.copySel(side) },
      { label: 'Paste', icon: M.paste, key: 'Ctrl+V', disabled: !r || r.sep, action: () => this.paste(side) },
      { label: 'Delete', icon: M.del, key: 'Del', disabled: !lines.length, action: () => this.deleteSel(side) },
      '-',
      { label: 'Select Section', key: 'Ctrl+D', disabled: !hk || hk.eq, action: () => this.selectSection(side) },
      { label: 'Compare Selection to Clipboard', disabled: !lines.length, action: () => this.compareToClipboard(side) },
      '-',
      { label: 'Ignored', check: (hk && hk.ign) || undefined, disabled: !hk || hk.eq, action: () => this.toggleIgnored(hk) },
      '-',
      { label: 'Open File…', icon: M.explorer, key: 'Ctrl+O', action: () => this.openFile(side) },
      { label: 'Open Clipboard', icon: M.paste, key: 'Ctrl+Shift+V', action: () => this.openClipboard(side) },
      { label: 'Open With', sub: [
        { label: 'Default application', icon: M.open, disabled: !path, action: () => rpc.call('open', { path }) },
        { label: 'Choose another app…', disabled: !path, action: () => rpc.call('openWith', { path }) },
        ...(path ? App.openWithItems(path, '') : []),
        '-',
        { label: 'Hex Compare', icon: M.hex, disabled: !this.left || !this.right, action: () => App.openCompare(this.left, this.right, 'hex', this.fromFolder) },
      ] },
      { label: 'Save File', icon: M.save, key: 'Ctrl+S', disabled: !this.S[side].dirty, action: () => this.save(side) },
      { label: 'Save File As…', key: 'F12', action: () => this.saveAs(side) },
      { label: 'Explorer', icon: M.explorer, sub: [
        { label: 'Open', icon: M.open, disabled: !path, action: () => rpc.call('open', { path }) },
        { label: 'Show in Explorer', icon: M.explorer, disabled: !path, action: () => rpc.call('reveal', { path }) },
        { label: 'Copy Full Path', icon: M.copyName, disabled: !path, action: () => { rpc.call('clip.set', { text: path }).catch(() => navigator.clipboard.writeText(path)); ui.toast('Path copied'); } },
        { label: 'Open Command Prompt Here', icon: M.cmd, disabled: !path, action: () => rpc.call('cmdHere', { path }) },
        '-',
        { label: 'Properties', icon: M.props, disabled: !path, action: () => rpc.call('properties', { path }) },
      ] },
    ]);
  }

  // ---- Align With ----
  startAlign(i, side) {
    const r = this.rows[i];
    const idx = r && !r.sep ? (side === 'left' ? r.l : r.r) : null;
    if (idx == null) return;
    this.alignFrom = { side, idx };
    this.renderStatus();
    ui.toast(`Click the line on the ${side === 'left' ? 'right' : 'left'} side to align with (Esc cancels)`);
  }
  finishAlign(i, side) {
    const a = this.alignFrom; this.alignFrom = null;
    const r = this.rows[i];
    const idx = r && !r.sep ? (side === 'left' ? r.l : r.r) : null;
    if (side === a.side || idx == null) { ui.toast('Alignment cancelled'); this.renderStatus(); return; }
    const pin = a.side === 'left' ? { l: a.idx, r: idx } : { l: idx, r: a.idx };
    this.pins = this.pins.filter((p) => p.l !== pin.l && p.r !== pin.r);
    // A pin that crosses an existing one would be dropped: remove the crossing ones instead.
    this.pins = this.pins.filter((p) => (p.l < pin.l) === (p.r < pin.r));
    this.pins.push(pin);
    this.recompute();
  }

  isolate(side) {
    const lines = this.selLines(side);
    const set = this.isolated[side];
    const on = !lines.every((x) => set.has(x));
    for (const x of lines) on ? set.add(x) : set.delete(x);
    this.recompute();
  }

  async replacementDialog() {
    const list = this.replacements.map((r) => ({ ...r }));
    const box = h('div');
    const draw = () => {
      box.innerHTML = '';
      box.append(h('div', { style: { color: 'var(--dim)', marginBottom: '8px' } }, 'Text on the left that should count as the same as different text on the right (e.g. a renamed variable).'));
      const grid = h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr 28px', gap: '6px', alignItems: 'center' } },
        h('b', null, 'Left text'), h('b', null, 'Right text'), h('span'));
      list.forEach((r, k) => {
        const a = h('input', { value: r.from, spellcheck: 'false', oninput: (e) => { r.from = e.target.value; } });
        const b = h('input', { value: r.to, spellcheck: 'false', oninput: (e) => { r.to = e.target.value; } });
        grid.append(a, b, h('button', { class: 'btn', title: 'Remove', onclick: () => { list.splice(k, 1); draw(); } }, '−'));
      });
      box.append(grid, h('div', { style: { marginTop: '8px' } }, h('button', { class: 'btn', onclick: () => { list.push({ from: '', to: '' }); draw(); setTimeout(() => { const ins = $$('input', box); ins[ins.length - 2]?.focus(); }, 0); } }, '+ Add replacement')));
    };
    if (!list.length) list.push({ from: '', to: '' });
    draw();
    if (!await ui.modal({ title: 'Replacements', body: box, width: 520, buttons: [{ label: 'Cancel', value: false }, { label: 'OK', value: true, primary: true }] })) return;
    this.replacements = list.filter((r) => r.from);
    this.recompute();
  }

  toggleIgnored(hk) {
    if (!hk || hk.eq) return;
    const k = hk.l0 + ':' + hk.r0;
    this.ignoredH.has(k) ? this.ignoredH.delete(k) : this.ignoredH.add(k);
    this.recompute();
  }

  selectSection(side = this.selSide) {
    const hk = this.hunks[this.cur];
    if (!hk || hk.eq || !this.hunkRow.has(this.cur)) return;
    const a = this.hunkRow.get(this.cur);
    const n = Math.max(hk.l1 - hk.l0, hk.r1 - hk.r0);
    this.selSide = side; this.selA = a; this.selB = a + n - 1;
    this.setCaret(a);
  }

  // ---- line edits on the selection ----
  copyLinesTo(side) {
    const from = side, to = side === 'left' ? 'right' : 'left';
    const kf = from === 'left' ? 'l' : 'r', kt = to === 'left' ? 'l' : 'r';
    if (!this.selLines(from).length) return;
    this.snapshot();
    const F = this.S[from].lines, T = this.S[to].lines;
    // Bottom-up so earlier line numbers stay valid.
    for (let j = Math.max(this.selA, this.selB); j >= Math.min(this.selA, this.selB); j--) {
      const r = this.rows[j];
      if (!r || r.sep || r[kf] == null) continue;
      if (r[kt] != null) T[r[kt]] = F[r[kf]];
      else T.splice(this.insertPos(j, to), 0, F[r[kf]]);
    }
    this.S[to].dirty = true;
    this.changed();
  }

  indent(side, d) {
    const lines = this.selLines(side);
    if (!lines.length) return;
    this.snapshot();
    const L = this.S[side].lines, tab = +Settings.v.tabSize || 4;
    const useTabs = lines.some((i) => /^\t/.test(L[i]));
    for (const i of lines) {
      if (d > 0) L[i] = (useTabs ? '\t' : ' '.repeat(tab)) + L[i];
      else L[i] = L[i].replace(useTabs ? /^\t/ : new RegExp(`^ {1,${tab}}`), '');
    }
    this.S[side].dirty = true;
    const keep = [this.selSide, this.selA, this.selB];
    this.changed();
    [this.selSide, this.selA, this.selB] = keep;
    this.setCaret(this.caret);
  }

  setClip(text) { return rpc.call('clip.set', { text }).catch(() => navigator.clipboard.writeText(text)); }
  async getClip() { try { return await rpc.call('clip.get') || ''; } catch { return navigator.clipboard.readText(); } }

  copySel(side) { const t = this.selText(side); if (t) { this.setClip(t); ui.toast(`Copied ${this.selLines(side).length} line(s)`); } }
  cut(side) { const t = this.selText(side); if (!t) return; this.setClip(t); this.deleteSel(side); }
  deleteSel(side) {
    const lines = this.selLines(side);
    if (!lines.length) return;
    this.snapshot();
    this.S[side].lines.splice(lines[0], lines[lines.length - 1] - lines[0] + 1);
    this.S[side].dirty = true;
    this.changed();
  }
  async paste(side) {
    const text = await this.getClip();
    if (!text) { ui.toast('The clipboard has no text', true); return; }
    const add = text.replace(/\r\n|\r/g, '\n').replace(/\n$/, '').split('\n');
    const lines = side === this.selSide ? this.selLines(side) : [];
    this.snapshot();
    const L = this.S[side].lines;
    if (lines.length) L.splice(lines[0], lines[lines.length - 1] - lines[0] + 1, ...add);
    else L.splice(this.insertPos(Math.max(0, this.caret), side), 0, ...add);
    this.S[side].dirty = true;
    this.changed();
  }

  async compareToClipboard(side) {
    const sel = this.selText(side);
    const clip = await this.getClip();
    try {
      const a = await rpc.call('temp.write', { name: 'Selection.txt', text: sel });
      const b = await rpc.call('temp.write', { name: 'Clipboard.txt', text: clip });
      App.newCompare('text', a, b);
    } catch (e) { ui.error(e); }
  }

  async openFile(side) {
    const p = await rpc.call('pickFile', { initial: this[side] || this[side === 'left' ? 'right' : 'left'] || '' });
    if (p) this.setPath(side, p);
  }
  async openClipboard(side) {
    const text = await this.getClip();
    if (!text) { ui.toast('The clipboard has no text', true); return; }
    try { this.setPath(side, await rpc.call('temp.write', { name: `Clipboard (${side}).txt`, text })); } catch (e) { ui.error(e); }
  }

  async saveAs(side) {
    const p = await rpc.call('pickSaveFile', { initial: this[side] || '' });
    if (!p) return;
    await this.save(side, p);
  }

  async save(side, asPath) {
    const sides = side ? [side] : ['left', 'right'].filter((s) => this.S[s].dirty);
    for (const s of sides) {
      const S = this.S[s];
      if (!S.dirty && !asPath) continue;
      let path = asPath || this[s];
      if (!path) { path = await rpc.call('pickSaveFile', { initial: '' }); if (!path) continue; }
      const m = S.meta || { encoding: 'utf-8', bom: false, eol: 'PC' };
      try {
        const r = await rpc.call('text.save', { path, text: S.lines.join('\n') + (S.final && S.lines.length ? '\n' : ''), encoding: m.encoding, bom: m.bom, eol: m.eol, backup: App.backupOpts('save') });
        S.dirty = false;
        S.meta = { ...m, size: r.size, mtime: r.mtime };
        if (path !== this[s]) { this.fromFolder = false; this[s] = path; this.touchSession(); }
        ui.toast('Saved ' + baseName(path));
      } catch (e) { ui.error(e); }
    }
    this.afterLoad();
    Tabs.render();
  }

  // ---- find / replace ----
  // Options and history are shared by all text views. Matches are searched in both sides, row by row (left before right).
  fs() { return TextView.FS || (TextView.FS = { q: '', rq: '', re: false, cs: false, word: false, wrap: true, scope: 'both', hist: [], rhist: [] }); }
  buildRe(g = true) {
    const f = this.fs();
    if (!f.q) return null;
    try {
      let src = f.re ? f.q : f.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (f.word) src = `\\b(?:${src})\\b`;
      return new RegExp(src, (g ? 'g' : '') + (f.cs ? '' : 'i'));
    } catch { return undefined; }
  }
  // All matches in row order: { row, side, li, start, len, text }
  occurrences(sides = ['left', 'right']) {
    const re = this.buildRe(); if (!re) return re;
    const out = [];
    for (let i = 0; i < this.rows.length; i++) {
      const r = this.rows[i]; if (r.sep) continue;
      for (const side of sides) {
        const li = side === 'left' ? r.l : r.r; if (li == null) continue;
        const line = this.S[side].lines[li]; re.lastIndex = 0; let m;
        while ((m = re.exec(line))) { if (!m[0].length) { re.lastIndex++; continue; } out.push({ row: i, side, li, start: m.index, len: m[0].length, m }); }
      }
    }
    return out;
  }
  expandRepl(m, repl) {
    if (!this.fs().re) return repl;
    return repl.replace(/\$(\$|&|\d{1,2})/g, (x, t) => t === '$' ? '$' : t === '&' ? m[0] : (m[+t] ?? ''));
  }
  showFind(replace = false) {
    const fb = this.findbar, f = this.fs();
    const sel = Settings.v.findCurrentWord !== false ? (getSelection() || '').toString().split('\n')[0] : '';
    if (fb.style.display !== 'none' && fb._replace === replace) { fb._inp.focus(); fb._inp.select(); return; }
    fb._replace = replace;
    fb.innerHTML = '';
    const info = h('span', { class: 'n' });
    const inp = fb._inp = h('input', { class: 'fi', placeholder: 'Find what (searches both sides)', value: sel || f.q, spellcheck: 'false' });
    const rinp = h('input', { class: 'fi', placeholder: 'Replace with', value: f.rq, spellcheck: 'false' });
    const hist = (input, key) => h('button', { class: 'ftog', title: 'History', onclick: (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      ui.menu(r.left - 200, r.bottom + 2, f[key].length ? f[key].map((t) => ({ label: t.length > 60 ? t.slice(0, 57) + '…' : t, action: () => { input.value = t; sync(); input.focus(); } })) : [{ label: '(no history)', disabled: true }]);
    } }, '▾');
    const tog = (k, label, title) => { const b = h('button', { class: 'ftog' + (f[k] ? ' on' : ''), title, onclick: () => { f[k] = !f[k]; b.classList.toggle('on', f[k]); this.found = null; update(); } }, label); return b; };
    const sync = () => { f.q = inp.value; f.rq = rinp.value; };
    const remember = (key, v) => { if (!v) return; const hs = f[key]; const i = hs.indexOf(v); if (i >= 0) hs.splice(i, 1); hs.unshift(v); if (hs.length > 20) hs.length = 20; };
    const update = () => { sync(); const o = this.occurrences(); info.textContent = o === undefined ? 'Invalid regular expression' : !f.q ? '' : o && o.length ? `${o.length} match(es)` : 'Not found'; info.classList.toggle('bad', o === undefined || (!!f.q && o && !o.length)); };
    const go = (d) => { sync(); remember('hist', f.q); this.findNext(d, info); };
    let ft = 0; inp.addEventListener('input', () => { this.found = null; clearTimeout(ft); ft = setTimeout(update, this.rows.length > 20000 ? 200 : 0); });
    rinp.addEventListener('input', sync);
    const keys = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); if (e.target === rinp) { sync(); remember('rhist', f.rq); this.replaceOne(info); } else go(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') this.hideFind(); if (e.key === 'F3') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } };
    inp.addEventListener('keydown', keys); rinp.addEventListener('keydown', keys);
    const scope = h('select', { class: 'fsel', title: 'Where Replace / Replace All apply', onchange: (e) => { f.scope = e.target.value; } },
      ...[['both', 'Both sides'], ['left', 'Left side'], ['right', 'Right side']].map(([v, l]) => h('option', { value: v, selected: f.scope === v ? true : null }, l)));
    const r1 = h('div', { class: 'frow' }, h('span', { class: 'flb' }, h('span', { html: icon('find', 16) }), replace ? 'Find what' : ''), inp, hist(inp, 'hist'),
      tog('re', '.*', 'Regular expression'), tog('cs', 'Aa', 'Match case'), tog('word', '|ab|', 'Whole word'), tog('wrap', '⟳', 'Wrap around'),
      h('button', { class: 'btn', onclick: () => go(-1) }, 'Prev'), h('button', { class: 'btn', onclick: () => go(1) }, 'Next'), info,
      h('span', { style: { flex: 1 } }), h('button', { class: 'btn', title: 'Close (Esc)', onclick: () => this.hideFind() }, '×'));
    fb.append(r1);
    if (replace) fb.append(h('div', { class: 'frow' }, h('span', { class: 'flb' }, 'Replace with'), rinp, hist(rinp, 'rhist'), scope,
      h('button', { class: 'btn', onclick: () => { sync(); remember('rhist', f.rq); this.replaceOne(info); } }, 'Replace'),
      h('button', { class: 'btn', onclick: () => { sync(); remember('rhist', f.rq); this.replaceAll(info); } }, 'Replace All')));
    fb.style.display = 'flex';
    update();
    inp.focus(); inp.select();
  }
  hideFind() { this.findbar.style.display = 'none'; this.found = null; this.listL.refresh(); this.listR.refresh(); this.body.focus && this.body.focus(); }
  // Next/previous match after the current one (or after the caret).
  findNext(d, info) {
    const f = this.fs(), occ = this.occurrences();
    if (occ === undefined) { info && (info.textContent = 'Invalid regular expression'); return false; }
    if (!occ || !occ.length) { info && (info.textContent = f.q ? 'Not found' : ''); if (info) info.classList.add('bad'); return false; }
    const so = (x) => (x.side === 'left' ? 0 : 1);
    const cmp = (a, b) => a.row - b.row || so(a) - so(b) || a.start - b.start;
    const cur = this.found ? { row: this.found.row, side: this.found.side, start: this.found.start } : { row: this.caret, side: d > 0 ? 'left' : 'right', start: d > 0 ? -1 : 1e9 };
    if (!this.found && this.caret < 0) cur.row = d > 0 ? -1 : this.rows.length;
    let pick;
    if (d > 0) pick = occ.find((o) => cmp(o, cur) > 0); else pick = [...occ].reverse().find((o) => cmp(o, cur) < 0);
    let wrapped = false;
    if (!pick) { if (!f.wrap) { info && (info.textContent = 'No more matches'); return false; } pick = d > 0 ? occ[0] : occ[occ.length - 1]; wrapped = true; }
    this.found = { row: pick.row, side: pick.side, start: pick.start, len: pick.len };
    this.selSide = pick.side; this.caret = pick.row;
    this.listL.scrollTo(pick.row); this.listL.refresh(); this.listR.refresh(); this.renderStatus();
    if (info) { info.classList.remove('bad'); const i = occ.indexOf(pick) + 1; info.textContent = `${i} of ${occ.length}${wrapped ? ' (wrapped)' : ''}`; }
    return true;
  }
  replaceOne(info) {
    const f = this.fs(), cur = this.found;
    const sides = f.scope === 'both' ? ['left', 'right'] : [f.scope];
    // Replace the highlighted match when it is in scope, then go on to the next one.
    if (cur && sides.includes(cur.side)) {
      const occ = this.occurrences([cur.side]);
      const o = occ && occ.find((x) => x.row === cur.row && x.start === cur.start);
      if (o) {
        this.snapshot();
        const L = this.S[o.side].lines, rep = this.expandRepl(o.m, f.rq).replace(/\r?\n/g, ' ');
        L[o.li] = L[o.li].slice(0, o.start) + rep + L[o.li].slice(o.start + o.len);
        this.S[o.side].dirty = true;
        this.found = { row: cur.row, side: cur.side, start: o.start + rep.length - 1, len: 0 };
        this.changed();
        this.found = { row: cur.row, side: cur.side, start: o.start + rep.length - 1, len: 0 };
      }
    }
    // The next match in scope.
    for (let k = 0; k < 2; k++) {
      if (!this.findNext(1, info)) return;
      if (sides.includes(this.found.side)) return;
    }
  }
  replaceAll(info) {
    const f = this.fs(), re = this.buildRe();
    if (re === undefined) { info.textContent = 'Invalid regular expression'; return; }
    if (!re) return;
    const sides = f.scope === 'both' ? ['left', 'right'] : [f.scope];
    let n = 0; const changes = [];
    for (const side of sides) {
      const L = this.S[side].lines;
      for (let i = 0; i < L.length; i++) {
        re.lastIndex = 0;
        const nl = L[i].replace(re, (...a) => { const m = a.slice(0, -2); if (!m[0].length) return m[0]; n++; return this.expandRepl(m, f.rq).replace(/\r?\n/g, ' '); });
        if (nl !== L[i]) changes.push([side, i, nl]);
      }
    }
    if (!changes.length) { info.textContent = 'Not found'; info.classList.add('bad'); return; }
    this.snapshot();
    for (const [side, i, nl] of changes) { this.S[side].lines[i] = nl; this.S[side].dirty = true; }
    this.found = null;
    this.changed();
    info.classList.remove('bad'); info.textContent = `Replaced ${n} match(es)`;
    ui.toast(`Replaced ${n} match(es) in ${changes.length} line(s)`);
  }

  // ---- bookmarks: keyed by the line of the row (left line, or right when the row is right-only) ----
  bmKey(i) { const r = this.rows[i]; if (!r || r.sep) return null; return r.l != null ? 'l' + r.l : 'r' + r.r; }
  toggleBookmark() { if (!this.bms) this.bms = new Set(); if (!this._bmSnap) this._bmSnap = { left: this.S.left.lines.slice(), right: this.S.right.lines.slice() }; const k = this.bmKey(this.caret); if (!k) return; this.bms.has(k) ? this.bms.delete(k) : this.bms.add(k); this.listL.refresh(); this.listR.refresh(); }
  bookmarkRows() { const out = []; if (!this.bms) return out; for (let i = 0; i < this.rows.length; i++) { const k = this.bmKey(i); if (k && this.bms.has(k)) out.push(i); } return out; }
  gotoBookmark(d) {
    const bm = this.bookmarkRows(); if (!bm.length) { ui.toast('No bookmarks'); return; }
    const i = d > 0 ? (bm.find((x) => x > this.caret) ?? bm[0]) : ([...bm].reverse().find((x) => x < this.caret) ?? bm[bm.length - 1]);
    this.caret = i; this.listL.scrollTo(i); this.listL.refresh(); this.listR.refresh(); this.renderStatus();
  }
  async gotoLine() {
    const v = await ui.prompt('Go To Line', 'Line number (in the side with focus)', '');
    const n = parseInt(v, 10); if (!n || n < 1) return;
    const side = this.selSide === 'right' ? 'r' : 'l';
    const i = this.rows.findIndex((r) => r[side] === n - 1);
    if (i < 0) { ui.toast(`Line ${n} does not exist`, true); return; }
    this.caret = i; this.listL.scrollTo(i); this.listL.refresh(); this.listR.refresh(); this.renderStatus();
  }

  searchMenu() {
    const M = ICONS_MENU;
    const bm = this.bookmarkRows();
    return [
      { label: 'Next Difference', key: 'F8', action: () => this.jump(1) },
      { label: 'Previous Difference', key: 'Shift+F8', action: () => this.jump(-1) },
      { label: 'Copy to Right and Open Next Difference', icon: M.copyRight, key: 'Ctrl+Alt+R', action: () => { this.copyHunk('r'); this.jump(1); } },
      { label: 'Copy to Left and Open Next Difference', icon: M.copyLeft, key: 'Ctrl+Alt+L', action: () => { this.copyHunk('l'); this.jump(1); } },
      '-',
      { label: 'Find…', icon: icon('find', 16), key: 'Ctrl+F', action: () => this.showFind(false) },
      { label: 'Replace…', icon: M.replace, key: 'Ctrl+H', action: () => this.showFind(true) },
      { label: 'Find Next', key: 'F3', action: () => this.findAgain(1) },
      { label: 'Find Previous', key: 'Shift+F3', action: () => this.findAgain(-1) },
      '-',
      { label: 'Go To…', key: 'Ctrl+G', action: () => this.gotoLine() },
      '-',
      { label: 'Toggle Bookmark', key: 'Ctrl+F2', action: () => this.toggleBookmark() },
      { label: 'Next Bookmark', key: 'F2', action: () => this.gotoBookmark(1) },
      { label: 'Previous Bookmark', key: 'Shift+F2', action: () => this.gotoBookmark(-1) },
      { label: 'Go to Bookmark', disabled: !bm.length, sub: bm.slice(0, 30).map((i) => { const r = this.rows[i]; const t = (r.l != null ? this.S.left.lines[r.l] : this.S.right.lines[r.r]).trim(); return { label: `${(r.l ?? r.r) + 1}: ${t.slice(0, 50)}`, action: () => { this.caret = i; this.listL.scrollTo(i); this.listL.refresh(); this.listR.refresh(); this.renderStatus(); } }; }) },
      { label: 'Clear Bookmarks', disabled: !bm.length, action: () => { this.bms.clear(); this.listL.refresh(); this.listR.refresh(); } },
    ];
  }
  findAgain(d) {
    const f = this.fs();
    if (!f.q) { this.showFind(false); return; }
    const info = this.findbar.style.display !== 'none' ? $('.n', this.findbar) : null;
    if (!this.findNext(d, info) && !info) ui.toast(f.q ? 'Not found' : '', true);
  }

  onKey(e) {
    if (e.target.closest && e.target.closest('input,textarea,select') && !e.ctrlKey && !e.key.startsWith('F')) return;
    const inInput = e.target.closest && e.target.closest('input,textarea,select');
    const k = e.key, K = k.length === 1 ? k.toUpperCase() : k;
    const side = this.selSide;
    const other = side === 'left' ? 'l' : 'r';
    const go = (fn) => { e.preventDefault(); fn(); };
    if (k === 'F8' && !e.shiftKey) go(() => this.jump(1));
    else if ((k === 'F8' && e.shiftKey) || (e.ctrlKey && k === 'ArrowUp')) go(() => this.jump(-1));
    else if (e.ctrlKey && k === 'ArrowDown') go(() => this.jump(1));
    else if (k === 'F7') go(() => this.startAlign(this.caret, side));
    else if (k === 'F12') go(() => this.saveAs(side));
    else if (e.altKey && k === 'ArrowRight') go(() => this.copyHunk('r'));
    else if (e.altKey && k === 'ArrowLeft') go(() => this.copyHunk('l'));
    else if (inInput) { if (e.ctrlKey && K === 'S') go(() => this.save()); }
    else if (e.ctrlKey && e.shiftKey && K === 'L') go(() => { if (side === 'right') this.copyLinesTo('right'); });
    else if (e.ctrlKey && e.shiftKey && K === 'R') go(() => { if (side === 'left') this.copyLinesTo('left'); });
    else if (e.ctrlKey && e.shiftKey && K === 'I') go(() => this.indent(side, 1));
    else if (e.ctrlKey && e.shiftKey && K === 'U') go(() => this.indent(side, -1));
    else if (e.ctrlKey && e.shiftKey && K === 'V') go(() => this.openClipboard(side));
    else if (e.ctrlKey && !e.altKey && K === 'L') go(() => this.copyHunk('l'));
    else if (e.ctrlKey && !e.altKey && K === 'R') go(() => this.copyHunk('r'));
    else if (e.ctrlKey && K === 'S') go(() => this.save());
    else if (e.ctrlKey && K === 'Z') go(() => this.undo());
    else if (e.ctrlKey && K === 'F') go(() => this.showFind(false));
    else if (e.ctrlKey && K === 'D') go(() => this.selectSection(side));
    else if (e.ctrlKey && K === 'O') go(() => this.openFile(side));
    else if (e.ctrlKey && K === 'C' && this.selA >= 0 && !(getSelection() || '').toString()) go(() => this.copySel(side));
    else if (e.ctrlKey && K === 'X' && this.selA >= 0) go(() => this.cut(side));
    else if (e.ctrlKey && K === 'V') go(() => this.paste(side));
    else if (k === 'Delete' && this.selA >= 0) go(() => this.deleteSel(side));
    else if (k === 'F3') go(() => this.findAgain(e.shiftKey ? -1 : 1));
    else if (e.ctrlKey && K === 'H') go(() => this.showFind(true));
    else if (e.ctrlKey && K === 'G') go(() => this.gotoLine());
    else if (k === 'F2' && e.ctrlKey) go(() => this.toggleBookmark());
    else if (k === 'F2') go(() => this.gotoBookmark(e.shiftKey ? -1 : 1));
    else if (e.altKey && e.ctrlKey && K === 'R') go(() => { this.copyHunk('r'); this.jump(1); });
    else if (e.altKey && e.ctrlKey && K === 'L') go(() => { this.copyHunk('l'); this.jump(1); });
    else if (k === 'Escape' && this.alignFrom) { this.alignFrom = null; this.renderStatus(); }
    else if (k === 'Escape' && Settings.v.escCloses && !$('.edit', this.el)) { if (this.findbar.style.display !== 'none') this.hideFind(); else Tabs.close(this); }
    else if (k === 'Escape' && this.findbar.style.display !== 'none') this.hideFind();
  }

  onShow() { setTimeout(() => { this.drawMap(); this.listL.draw(); this.listR.draw(); }, 0); }
};
