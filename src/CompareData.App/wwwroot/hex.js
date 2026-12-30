'use strict';
// Hex Compare: both files byte by byte, 16 bytes per row, differing bytes in red. Read in 64 KB chunks as you scroll.

Views.hex = class HexView extends CompareView {
  constructor(left, right) {
    super('hex', left, right);
    this.chunks = { left: new Map(), right: new Map() };
    this.size = { left: 0, right: 0 };
    this.ranges = [];
    this.cur = -1;
    this.build();
  }

  build() {
    const tb = h('div', { class: 'toolbar' });
    this.btn = {};
    const add = (k, ic, label, fn, title) => { const b = toolbarButton(ic, label, fn, title); this.btn[k] = b; tb.append(b); return b; };
    add('home', 'home', 'Home', () => Tabs.activate(Home));
    tb.append(toolbarSep());
    add('next', 'next', 'Next Diff', () => this.jump(1), 'F8, Ctrl+↓');
    add('prev', 'prev', 'Prev Diff', () => this.jump(-1), 'F7, Ctrl+↑');
    tb.append(toolbarSep());
    add('swap', 'swap', 'Swap', () => this.swap());
    add('reload', 'refresh', 'Reload', () => this.reload());
    add('text', 'textv', 'Text', () => App.openCompare(this.left, this.right, 'text', this.fromFolder), 'Open as Text Compare');
    tb.append(toolbarSep());
    this.goto = h('input', { placeholder: 'Go to offset (hex)', style: { width: '150px' } });
    this.goto.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const o = parseInt(this.goto.value.replace(/^0x/i, ''), 16); if (!isNaN(o)) this.list.scrollTo(Math.floor(o / 16)); } });
    tb.append(h('div', { class: 'tbfield' }, this.goto));

    this.pl = makePathBar(this, 'left', 'file');
    this.pr = makePathBar(this, 'right', 'file');
    this.map = h('div', { class: 'tc-map' }); this.mapCanvas = h('canvas'); this.map.append(this.mapCanvas);
    this.scroller = h('div', { class: 'hx-list vscroll' });
    this.list = new VList(this.scroller, (i) => this.renderRow(i));
    this.scroller.addEventListener('scroll', () => this.drawMap());
    new ResizeObserver(() => this.drawMap()).observe(this.map);
    this.map.addEventListener('mousedown', (e) => { const r = this.map.getBoundingClientRect(); this.scroller.scrollTop = (e.clientY - r.top) / r.height * this.scroller.scrollHeight - this.scroller.clientHeight / 2; });
    this.status = h('div', { class: 'statusbar' });
    this.el.append(tb, h('div', { class: 'paths' }, this.pl.el, this.pr.el), h('div', { class: 'hx-body' }, this.map, this.scroller), this.status);
  }

  focusPath() { setTimeout(() => this.pl.input.focus(), 0); }

  async reload() {
    this.pl.set(this.left); this.pr.set(this.right);
    this.updateTitle();
    this.chunks = { left: new Map(), right: new Map() };
    this.ranges = []; this.cur = -1;
    const info = await rpc.call('info', { paths: [this.left || '', this.right || ''] }).catch(() => []);
    for (const [i, s] of [[0, 'left'], [1, 'right']]) {
      const f = info[i];
      const bar = s === 'left' ? this.pl : this.pr;
      this.size[s] = f && f.exists && !f.isDir ? f.size : 0;
      bar.setInfo(f && f.exists ? [fmtTime(f.mtime), fmtSize(f.size) + ' bytes'] : this[s] ? ['File not found'] : []);
    }
    if (this.left || this.right) this.touchSession();
    this.list.setCount(Math.ceil(Math.max(this.size.left, this.size.right) / 16));
    this.status.innerHTML = '';
    if (this.left && this.right && this.size.left + this.size.right > 0) {
      this.status.append(h('span', null, h('span', { class: 'spinner' }), 'Comparing…'));
      try {
        const r = await rpc.call('bytes.diff', { left: this.left, right: this.right });
        this.ranges = r.ranges;
        this.status.innerHTML = '';
        this.status.append(
          h('span', { class: r.diffBytes ? 'red' : '' }, r.diffBytes ? `${r.diffBytes.toLocaleString()} byte(s) differ` : '✓ Files are identical'),
          h('span', null, `${r.ranges.length.toLocaleString()}${r.capped ? '+' : ''} difference section(s)`),
          r.lsize !== r.rsize ? h('span', { class: 'red' }, `Sizes: ${fmtSize(r.lsize)} vs ${fmtSize(r.rsize)}`) : h('span', null, fmtSize(r.lsize) + ' bytes each'));
      } catch (e) { this.status.innerHTML = ''; ui.error(e); }
    }
    this.drawMap();
    if (Settings.v.firstDiffOnLoad && this.ranges.length) this.jump(1);
  }

  byte(side, off) {
    if (off >= this.size[side]) return -1;
    const ci = Math.floor(off / 65536);
    const c = this.chunks[side].get(ci);
    if (!c) { this.load(side, ci); return null; }
    if (c === 'loading') return null;
    return c[off - ci * 65536] ?? -1;
  }

  async load(side, ci) {
    const m = this.chunks[side];
    if (m.has(ci) || !this[side]) return;
    m.set(ci, 'loading');
    try {
      const r = await rpc.call('bytes.read', { path: this[side], offset: ci * 65536, count: 65536 });
      const bin = atob(r.data); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      m.set(ci, u);
      if (m.size > 200) for (const k of m.keys()) { if (m.size <= 150) break; if (k !== ci) m.delete(k); }
      this.redrawSoon();
    } catch { m.delete(ci); }
  }
  redrawSoon() { if (!this._rs) this._rs = requestAnimationFrame(() => { this._rs = 0; this.list.refresh(); }); }

  renderRow(i) {
    const off = i * 16;
    const row = h('div');
    for (const side of ['left', 'right']) {
      const other = side === 'left' ? 'right' : 'left';
      let hex = '', asc = '';
      for (let k = 0; k < 16; k++) {
        const b = this.byte(side, off + k), o = this.byte(other, off + k);
        const gap = k === 8 ? ' ' : '';
        if (b === -1) { hex += gap + '<b class="m">  </b> '; asc += ' '; continue; }
        if (b === null) { hex += gap + '<b class="m">··</b> '; asc += '·'; continue; }
        const d = o !== null && b !== o;
        const hx = b.toString(16).padStart(2, '0').toUpperCase();
        const ch = b >= 32 && b < 127 ? esc(String.fromCharCode(b)) : '.';
        hex += gap + (d ? `<b class="d">${hx}</b> ` : hx + ' ');
        asc += d ? `<b class="d">${ch}</b>` : ch;
      }
      const inFile = off < this.size[side];
      row.append(h('div', { class: 'hx-side' },
        h('span', { class: 'hx-off' }, inFile ? off.toString(16).padStart(8, '0').toUpperCase() : '        '),
        h('span', { class: 'hx-hex', html: hex }), h('span', { class: 'hx-asc', html: asc })));
    }
    return row;
  }

  drawMap() {
    const cv = this.mapCanvas, box = this.map.getBoundingClientRect();
    if (!box.height) return;
    const dpr = devicePixelRatio || 1;
    cv.width = box.width * dpr; cv.height = box.height * dpr;
    const c = cv.getContext('2d'); c.scale(dpr, dpr);
    c.fillStyle = '#202020'; c.fillRect(0, 0, box.width, box.height);
    const total = Math.max(this.size.left, this.size.right) || 1;
    c.fillStyle = '#e0505a';
    for (const [s, n] of this.ranges) { const y = s / total * box.height; c.fillRect(1, y, box.width - 2, Math.max(2, n / total * box.height)); }
    const sc = this.scroller;
    if (sc.scrollHeight) { c.strokeStyle = 'rgba(255,255,255,.55)'; c.strokeRect(0.5, sc.scrollTop / sc.scrollHeight * box.height + 0.5, box.width - 1, Math.max(4, sc.clientHeight / sc.scrollHeight * box.height - 1)); }
  }

  jump(d) {
    if (!this.ranges.length) { ui.toast('No differences'); return; }
    let i = this.cur + d;
    if (this.cur < 0) {
      const top = this.list.visibleRange()[0] * 16;
      i = d > 0 ? this.ranges.findIndex(([s]) => s >= top) : this.ranges.findLastIndex(([s]) => s < top);
    }
    if (i < 0 || i >= this.ranges.length) {
      if (Settings.v.wrapDiffs) i = d > 0 ? 0 : this.ranges.length - 1;
      else { ui.toast(d > 0 ? 'No more differences below' : 'No more differences above'); return; }
    }
    this.cur = i;
    this.list.scrollTo(Math.floor(this.ranges[i][0] / 16));
  }

  onKey(e) {
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.key === 'F8' || (e.ctrlKey && e.key === 'ArrowDown')) { e.preventDefault(); this.jump(1); }
    if (e.key === 'F7' || (e.ctrlKey && e.key === 'ArrowUp')) { e.preventDefault(); this.jump(-1); }
    if (e.key === 'Escape' && Settings.v.escCloses) Tabs.close(this);
  }
  onShow() { setTimeout(() => { this.drawMap(); this.list.draw(); }, 0); }
};
