'use strict';
// Table Compare: CSV / TSV / Excel (.xlsx) files as a grid. Rows are aligned with the line diff, differing cells are highlighted.
// Read-only: to edit, use the Text button.

const XLSX_EXT = /\.(xlsx|xlsm)$/i;
const DELIMS = { auto: 'Auto', ',': 'Comma', ';': 'Semicolon', '\t': 'Tab', '|': 'Pipe' };
const DELIM_NAME = { ',': 'Comma', ';': 'Semicolon', '\t': 'Tab', '|': 'Pipe' };

// RFC 4180 style parser (quotes, doubled quotes, newlines inside quotes).
function parseCsv(text, d) {
  const rows = []; let row = [], f = '', q = false, i = 0; const n = text.length;
  let any = false;
  while (i < n) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i += 2; continue; } q = false; i++; continue; }
      f += c; i++; continue;
    }
    if (c === '"' && f === '') { q = true; any = true; i++; continue; }
    if (c === d) { row.push(f); f = ''; any = true; i++; continue; }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      i++; row.push(f); rows.push(row); row = []; f = ''; any = false; continue;
    }
    f += c; any = true; i++;
  }
  if (any || f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

function sniffDelimiter(text, path) {
  if (/\.tsv$|\.tab$/i.test(path || '')) return '\t';
  const sample = text.slice(0, 20000).split(/\r\n|\r|\n/).slice(0, 10).join('\n');
  let best = ',', bestN = -1;
  for (const d of [',', ';', '\t', '|']) {
    const n = (sample.match(new RegExp(d === '|' ? '\\|' : d, 'g')) || []).length;
    if (n > bestN) { best = d; bestN = n; }
  }
  return best;
}

const colName = (i) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };

Views.table = class TableView extends CompareView {
  constructor(left, right) {
    super('table', left, right);
    this.S = { left: this.emptySide(), right: this.emptySide() };
    this.delim = 'auto';
    this.sheet = '';
    this.header = true;
    this.filter = 'all';
    this.ignoreWhitespace = Settings.v.ignoreWhitespace;
    this.ignoreCase = Settings.v.ignoreCase;
    this.items = []; this.rowsShown = []; this.sections = []; this.cur = -1;
    this.widths = [];
    this.build();
  }

  emptySide() { return { rows: [], meta: null, err: null, delim: ',', sheets: null }; }

  build() {
    const tb = h('div', { class: 'toolbar' });
    this.btn = {};
    const add = (k, ic, label, fn, title) => { const b = toolbarButton(ic, label, fn, title); this.btn[k] = b; tb.append(b); return b; };
    add('home', 'home', 'Home', () => Tabs.activate(Home));
    tb.append(toolbarSep());
    add('all', 'all', 'All', () => this.setFilter('all'), 'Show all rows');
    add('diffs', 'diffs', 'Diffs', () => this.setFilter('diffs'), 'Show differing rows only');
    add('same', 'same', 'Same', () => this.setFilter('same'), 'Show identical rows only');
    tb.append(toolbarSep());
    add('ws', 'ws', 'Whitespace', () => { this.ignoreWhitespace = !this.ignoreWhitespace; this.recompute(); }, 'Ignore whitespace differences');
    add('case', 'case', 'Case', () => { this.ignoreCase = !this.ignoreCase; this.recompute(); }, 'Ignore case');
    add('hdr', 'tablev', 'Header', () => { this.header = !this.header; this.updateButtons(); this.list.l.refresh(); this.list.r.refresh(); }, 'Treat the first row as column names');
    tb.append(toolbarSep());
    add('next', 'next', 'Next Diff', () => this.jump(1), 'F8, Ctrl+↓');
    add('prev', 'prev', 'Prev Diff', () => this.jump(-1), 'F7, Ctrl+↑');
    tb.append(toolbarSep());
    add('swap', 'swap', 'Swap', () => this.swap());
    add('reload', 'refresh', 'Reload', () => this.reload(), 'Reload both files (F5)');
    add('text', 'textv', 'Text', () => App.openCompare(this.left, this.right, 'text', this.fromFolder), 'Open as Text Compare (to edit)');
    tb.append(toolbarSep());
    this.delimSel = h('select', { title: 'Column separator', onchange: (e) => { this.delim = e.target.value; this.reload(); } },
      ...Object.entries(DELIMS).map(([k, v]) => h('option', { value: k }, v)));
    this.delimBox = h('div', { class: 'tbfield' }, 'Separator ', this.delimSel);
    this.sheetSel = h('select', { title: 'Worksheet', onchange: (e) => { this.sheet = e.target.value; this.applySheets(); } });
    this.sheetBox = h('div', { class: 'tbfield', style: { display: 'none' } }, 'Sheet ', this.sheetSel);
    tb.append(this.delimBox, this.sheetBox);

    this.pl = makePathBar(this, 'left', 'file');
    this.pr = makePathBar(this, 'right', 'file');
    this.banner = h('div', { class: 'tb-banner', style: { display: 'none' } });

    const mk = (side) => {
      const head = h('div', { class: 'tb-head' });
      const sc = h('div', { class: 'tb-pane vscroll' });
      return { head, sc, wrap: h('div', { class: 'tb-side' }, head, sc) };
    };
    this.P = { l: mk('l'), r: mk('r') };
    this.list = {
      l: new VList(this.P.l.sc, (i) => this.renderRow(i, 'l')),
      r: new VList(this.P.r.sc, (i) => this.renderRow(i, 'r')),
    };
    // Keep both panes scrolled together.
    let lock = false;
    const link = (a, b) => this.P[a].sc.addEventListener('scroll', () => {
      this.P[a].head.scrollLeft = this.P[a].sc.scrollLeft;
      if (lock) return; lock = true;
      this.P[b].sc.scrollTop = this.P[a].sc.scrollTop; this.P[b].sc.scrollLeft = this.P[a].sc.scrollLeft;
      requestAnimationFrame(() => { lock = false; });
    });
    link('l', 'r'); link('r', 'l');

    this.status = h('div', { class: 'statusbar' });
    this.el.append(tb, h('div', { class: 'paths' }, this.pl.el, this.pr.el), this.banner,
      h('div', { class: 'tb-body' }, this.P.l.wrap, this.P.r.wrap), this.status);
    this.updateButtons();
  }

  focusPath() { setTimeout(() => this.pl.input.focus(), 0); }

  updateButtons() {
    for (const f of ['all', 'diffs', 'same']) this.btn[f].classList.toggle('on', this.filter === f);
    this.btn.ws.classList.toggle('on', this.ignoreWhitespace);
    this.btn.case.classList.toggle('on', this.ignoreCase);
    this.btn.hdr.classList.toggle('on', this.header);
    this.delimSel.value = this.delim;
  }

  async reload() {
    this.pl.set(this.left); this.pr.set(this.right);
    this.updateTitle();
    await Promise.all([this.loadSide('left'), this.loadSide('right')]);
    // Worksheet picker: names found in either workbook.
    const names = [];
    for (const side of ['left', 'right']) for (const sh of this.S[side].sheets || []) if (!names.includes(sh.name)) names.push(sh.name);
    this.isBook = names.length > 0;
    this.sheetBox.style.display = this.isBook ? '' : 'none';
    this.delimBox.style.display = this.isBook ? 'none' : '';
    this.sheetSel.innerHTML = '';
    for (const n of names) this.sheetSel.append(h('option', { value: n }, n));
    if (!names.includes(this.sheet)) this.sheet = names[0] || '';
    this.sheetSel.value = this.sheet;
    if (this.left || this.right) this.touchSession();
    this.applySheets(true);
  }

  // Pick the chosen worksheet's rows for each side and (re)compare.
  applySheets(first) {
    for (const side of ['left', 'right']) {
      const S = this.S[side];
      if (S.sheets) { const sh = S.sheets.find((x) => x.name === this.sheet); S.rows = sh ? sh.rows : []; S.sheetMissing = !sh; }
      const m = S.meta, bar = side === 'left' ? this.pl : this.pr;
      if (S.err) bar.setInfo([S.err]);
      else if (m) bar.setInfo([fmtTime(m.mtime), fmtSize(m.size) + ' bytes',
        S.sheets ? `Excel · ${S.sheets.length} sheet(s)` + (S.sheetMissing ? ' · no such sheet' : '') : (m.encoding || '').toUpperCase() + (m.bom ? ' BOM' : ''),
        S.sheets ? '' : DELIM_NAME[S.delim] + ' separated', `${S.rows.length.toLocaleString()} rows`]);
      else bar.setInfo([]);
    }
    this.recompute(first);
  }

  async loadSide(side) {
    const S = this.S[side] = this.emptySide();
    const p = this[side];
    if (!p) return;
    try {
      if (XLSX_EXT.test(p)) {
        const r = await rpc.call('xlsx.read', { path: p });
        S.meta = { mtime: r.mtime, size: r.size }; S.sheets = r.sheets;
        return;
      }
      const r = await rpc.call('text.read', { path: p });
      S.meta = r;
      S.delim = this.delim === 'auto' ? sniffDelimiter(r.text, p) : this.delim;
      S.rows = parseCsv(r.text, S.delim);
    } catch (e) { S.err = e.message; }
  }

  setFilter(f) { this.filter = f; this.updateButtons(); this.buildRows(); }

  cellKey(s) {
    if (this.ignoreWhitespace) s = s.trim().replace(/\s+/g, ' ');
    if (this.ignoreCase) s = s.toLowerCase();
    return s;
  }

  recompute(first) {
    this.updateButtons();
    const L = this.S.left.rows, R = this.S.right.rows;
    const key = (r) => r.map((c) => this.cellKey(c)).join('\u0001');
    const hunks = Diff.diffLines(L.map(key), R.map(key), {});
    const items = [];
    for (const k of hunks) {
      if (k.eq) { for (let i = 0; i < k.l1 - k.l0; i++) items.push({ l: k.l0 + i, r: k.r0 + i, t: '=' }); continue; }
      const nl = k.l1 - k.l0, nr = k.r1 - k.r0, m = Math.min(nl, nr);
      for (let i = 0; i < m; i++) items.push({ l: k.l0 + i, r: k.r0 + i, t: '!' });
      for (let i = m; i < nl; i++) items.push({ l: k.l0 + i, r: -1, t: '<' });
      for (let i = m; i < nr; i++) items.push({ l: -1, r: k.r0 + i, t: '>' });
    }
    this.items = items;
    // Column widths (shared by both sides so columns line up) and differing columns.
    const cols = Math.max(0, ...L.map((r) => r.length), ...R.map((r) => r.length));
    const w = new Array(cols).fill(3);
    for (const rows of [L, R]) for (let y = 0; y < Math.min(rows.length, 5000); y++) { const r = rows[y]; for (let c = 0; c < r.length; c++) if (r[c].length > w[c]) w[c] = r[c].length; }
    for (let c = 0; c < cols; c++) w[c] = Math.min(40, w[c]) + 2;
    this.widths = w;
    this.diffCols = new Set();
    let nd = 0, nl = 0, nr = 0, same = 0;
    for (const it of items) {
      if (it.t === '=') same++;
      else if (it.t === '<') nl++;
      else if (it.t === '>') nr++;
      else { nd++; const a = L[it.l], b = R[it.r]; for (let c = 0; c < Math.max(a.length, b.length); c++) if (this.cellKey(a[c] ?? '') !== this.cellKey(b[c] ?? '')) this.diffCols.add(c); }
    }
    this.stats = { nd, nl, nr, same };
    this.cur = -1;
    this.buildRows();
    this.renderStatus();
    this.showBanner();
    if (first && Settings.v.firstDiffOnLoad && this.sections.length) this.jump(1);
  }

  showBanner() {
    const msgs = [];
    for (const s of ['left', 'right']) if (this.S[s].err) msgs.push(`${s}: ${this.S[s].err}`);
    this.banner.style.display = msgs.length ? '' : 'none';
    this.banner.textContent = msgs.join('  ');
  }

  buildRows() {
    const f = this.filter;
    this.rowsShown = this.items.filter((it) => f === 'all' || (f === 'same' ? it.t === '=' : it.t !== '='));
    // Difference sections = runs of non-equal rows in the shown list.
    this.sections = [];
    this.rowsShown.forEach((it, i) => { if (it.t !== '=' && (i === 0 || this.rowsShown[i - 1].t === '=')) this.sections.push(i); });
    this.cw = this.charWidth();
    this.lnw = Math.max(3, String(Math.max(this.S.left.rows.length, this.S.right.rows.length)).length) * this.cw + 14;
    this.totalW = this.lnw + this.widths.reduce((a, b) => a + b * this.cw + 12, 0) + 20;
    this.drawHeaders();
    for (const s of ['l', 'r']) this.list[s].setCount(this.rowsShown.length, this.totalW);
    this.P.l.sc.scrollTop = 0; this.P.r.sc.scrollTop = 0;
  }

  charWidth() {
    const c = this._cv || (this._cv = document.createElement('canvas').getContext('2d'));
    const fs = Math.max(9, Math.min(22, +Settings.v.fontSize || 13));
    c.font = `${fs}px "Cascadia Mono", Consolas, monospace`;
    return c.measureText('MMMMMMMMMM').width / 10;
  }

  colPx(c) { return this.widths[c] * this.cw + 12; }

  drawHeaders() {
    for (const s of ['l', 'r']) {
      const head = this.P[s].head;
      head.innerHTML = '';
      const inner = h('div', { class: 'tb-hrow', style: { width: this.totalW + 'px' } }, h('div', { class: 'tb-ln', style: { width: this.lnw + 'px' } }));
      this.widths.forEach((_, c) => inner.append(h('div', { class: 'tb-hc', style: { width: this.colPx(c) + 'px' } },
        this.diffCols.has(c) ? h('i', { class: 'tb-dm', title: 'This column has differences' }) : null, colName(c))));
      head.append(inner);
    }
  }

  renderRow(i, s) {
    const it = this.rowsShown[i];
    const me = s === 'l' ? it.l : it.r, other = s === 'l' ? it.r : it.l;
    const rows = this.S[s === 'l' ? 'left' : 'right'].rows, orows = this.S[s === 'l' ? 'right' : 'left'].rows;
    const cls = ['tb-row'];
    if (me < 0) cls.push('gap');
    else if (it.t === '<' || it.t === '>') cls.push('only');
    if (this.sections[this.cur] !== undefined && this.isInCur(i)) cls.push('cur');
    if (this.header && me === 0) cls.push('hdr');
    const el = h('div', { class: cls.join(' ') }, h('div', { class: 'tb-ln', style: { width: this.lnw + 'px' } }, me >= 0 ? String(me + 1) : ''));
    if (me >= 0) {
      const r = rows[me], o = other >= 0 ? orows[other] : null;
      for (let c = 0; c < this.widths.length; c++) {
        const v = r[c] ?? '';
        const d = it.t === '!' && this.cellKey(v) !== this.cellKey(o && o[c] !== undefined ? o[c] : '');
        el.append(h('div', { class: 'tb-c' + (d ? ' d' : '') + (c >= r.length ? ' none' : ''), style: { width: this.colPx(c) + 'px' }, title: v.length > 40 ? v : '' }, v));
      }
    }
    return el;
  }

  isInCur(i) {
    const a = this.sections[this.cur];
    if (i < a) return false;
    for (let k = a; k <= i; k++) if (this.rowsShown[k].t === '=') return false;
    return true;
  }

  renderStatus() {
    const st = this.stats; this.status.innerHTML = '';
    if (!st) return;
    const diffs = st.nd + st.nl + st.nr;
    this.status.append(
      h('span', { class: diffs ? 'red' : '' }, diffs ? `${diffs.toLocaleString()} row difference(s)` : '✓ Tables are identical'),
      h('span', null, `${st.nd.toLocaleString()} changed · ${st.nl.toLocaleString()} left only · ${st.nr.toLocaleString()} right only · ${st.same.toLocaleString()} same`),
      h('span', null, `${this.sections.length.toLocaleString()} section(s)`));
  }

  jump(d) {
    if (!this.sections.length) { ui.toast('No differences'); return; }
    let i = this.cur + d;
    if (this.cur < 0) {
      const top = this.list.l.visibleRange()[0];
      i = d > 0 ? this.sections.findIndex((s) => s >= top) : this.sections.findLastIndex((s) => s < top);
    }
    if (i < 0 || i >= this.sections.length) {
      if (Settings.v.wrapDiffs) i = d > 0 ? 0 : this.sections.length - 1;
      else { ui.toast(d > 0 ? 'No more differences below' : 'No more differences above'); return; }
    }
    this.cur = i;
    this.list.l.scrollTo(this.sections[i]);
    this.list.l.refresh(); this.list.r.refresh();
  }

  onKey(e) {
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.key === 'F8' || (e.ctrlKey && e.key === 'ArrowDown')) { e.preventDefault(); this.jump(1); }
    if (e.key === 'F7' || (e.ctrlKey && e.key === 'ArrowUp')) { e.preventDefault(); this.jump(-1); }
    if (e.key === 'F5') { e.preventDefault(); this.reload(); }
    if (e.key === 'Escape' && Settings.v.escCloses) Tabs.close(this);
  }
  onShow() { setTimeout(() => { this.list.l.draw(); this.list.r.draw(); }, 0); }
};
