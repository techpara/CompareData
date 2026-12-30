'use strict';
// Picture Compare: side by side with linked zoom/pan, a difference view, swipe and blend.

Views.picture = class PictureView extends CompareView {
  constructor(left, right) {
    super('picture', left, right);
    this.mode = 'side';        // side | diff | swipe | blend
    this.showDiff = false;     // third pane next to side by side
    this.tol = 16;             // per-channel tolerance for the difference view
    this.blend = 50; this.swipe = 0.5;
    this.view = { s: 1, x: 0, y: 0 };
    this.img = { left: null, right: null };
    this.meta = { left: null, right: null };
    this.build();
  }

  build() {
    const tb = h('div', { class: 'toolbar' });
    this.btn = {};
    const add = (k, ic, label, fn, title) => { const b = toolbarButton(ic, label, fn, title); this.btn[k] = b; tb.append(b); return b; };
    add('home', 'home', 'Home', () => Tabs.activate(Home));
    tb.append(toolbarSep());
    add('side', 'sidebyside', 'Side by Side', () => this.setMode('side'));
    add('diff', 'diffimg', 'Difference', () => this.setMode('diff'), 'Show only the differing pixels');
    add('swipe', 'swipe', 'Swipe', () => this.setMode('swipe'), 'Drag the line to reveal left or right');
    add('blend', 'blend', 'Blend', () => this.setMode('blend'), 'Fade between left and right');
    add('show3', 'diffs', 'Diff Pane', () => { this.showDiff = !this.showDiff; this.layout(); }, 'Show the difference next to the two pictures');
    tb.append(toolbarSep());
    add('fit', 'fit', 'Fit', () => this.fit(), 'Fit to window (0)');
    add('z1', 'zoom1', '100%', () => this.zoomTo(1), 'Actual size (1)');
    add('zin', 'zin', 'Zoom In', () => this.zoomBy(1.25), 'Ctrl+wheel or +');
    add('zout', 'zout', 'Zoom Out', () => this.zoomBy(0.8), 'Ctrl+wheel or −');
    tb.append(toolbarSep());
    add('swap', 'swap', 'Swap', () => this.swap());
    add('reload', 'refresh', 'Reload', () => this.reload());
    tb.append(toolbarSep());
    this.tolInput = h('input', { type: 'range', min: 0, max: 128, value: this.tol, oninput: (e) => { this.tol = +e.target.value; this.tolLabel.textContent = this.tol; this.computeDiff(); } });
    this.tolLabel = h('span', null, String(this.tol));
    tb.append(h('div', { class: 'slider', title: 'Pixels whose colour differs by less than this (0–255 per channel) count as the same' }, 'Tolerance', this.tolInput, this.tolLabel));
    this.blendInput = h('input', { type: 'range', min: 0, max: 100, value: this.blend, oninput: (e) => { this.blend = +e.target.value; this.applyView(); } });
    this.blendBox = h('div', { class: 'slider', style: { display: 'none' } }, 'Left', this.blendInput, 'Right');
    tb.append(this.blendBox);

    this.pl = makePathBar(this, 'left', 'file');
    this.pr = makePathBar(this, 'right', 'file');
    this.grid = h('div', { class: 'pc-body side' });
    this.panes = {};
    for (const k of ['left', 'right', 'diff', 'one']) {
      const v = h('div', { class: 'pc-view' });
      const cap = h('div', { class: 'cap' });
      v.append(cap);
      this.panes[k] = { el: v, cap, layers: [] };
      this.attachPanZoom(v);
    }
    this.diffCanvas = h('canvas', { class: 'layer' });
    this.status = h('div', { class: 'statusbar' });
    this.el.append(tb, h('div', { class: 'paths' }, this.pl.el, this.pr.el), this.grid, this.status);
    new ResizeObserver(() => { if (this.needFit) this.fit(); else this.applyView(); }).observe(this.grid);
    this.layout();
  }

  focusPath() { setTimeout(() => this.pl.input.focus(), 0); }

  setMode(m) { this.mode = m; this.layout(); }

  layout() {
    for (const k of ['side', 'diff', 'swipe', 'blend']) this.btn[k].classList.toggle('on', this.mode === k);
    this.btn.show3.classList.toggle('on', this.showDiff);
    this.btn.show3.classList.toggle('disabled', this.mode !== 'side');
    this.blendBox.style.display = this.mode === 'blend' ? 'flex' : 'none';
    this.grid.innerHTML = '';
    const P = this.panes;
    for (const p of Object.values(P)) { p.layers.forEach((l) => l.remove()); p.layers = []; $$('.pc-swipe,.empty', p.el).forEach((x) => x.remove()); }
    const mk = (side) => { const im = this.img[side]; if (!im) return null; const c = im.cloneNode(); c.className = 'layer'; c.draggable = false; return c; };
    const put = (pane, layer) => { if (layer) { pane.el.append(layer); pane.layers.push(layer); } };
    const empty = (pane, text) => pane.el.append(h('div', { class: 'empty' }, text));
    if (this.mode === 'side') {
      this.grid.className = 'pc-body side' + (this.showDiff ? ' withdiff' : '');
      put(P.left, mk('left')); put(P.right, mk('right'));
      P.left.cap.textContent = 'Left'; P.right.cap.textContent = 'Right';
      if (!this.img.left) empty(P.left, this.meta.left?.err || 'No left picture');
      if (!this.img.right) empty(P.right, this.meta.right?.err || 'No right picture');
      this.grid.append(P.left.el, P.right.el);
      if (this.showDiff) { put(P.diff, this.diffCanvas); P.diff.cap.textContent = 'Difference'; this.grid.append(P.diff.el); }
    } else {
      this.grid.className = 'pc-body one';
      const one = P.one;
      if (this.mode === 'diff') { put(one, this.diffCanvas); one.cap.textContent = 'Difference (red = different)'; }
      else {
        put(one, mk('left')); const r = mk('right'); put(one, r);
        if (this.mode === 'blend') one.cap.textContent = 'Blend';
        else {
          one.cap.textContent = 'Swipe: left ◂ | ▸ right';
          const line = h('div', { class: 'pc-swipe' });
          line.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            const mv = (ev) => { const b = one.el.getBoundingClientRect(); this.swipe = Math.min(1, Math.max(0, (ev.clientX - b.left) / b.width)); this.applyView(); };
            const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
            addEventListener('mousemove', mv); addEventListener('mouseup', up);
          });
          one.el.append(line); one.swipeLine = line;
        }
      }
      this.grid.append(one.el);
    }
    this.applyView();
  }

  async reload() {
    this.pl.set(this.left); this.pr.set(this.right);
    this.updateTitle();
    await Promise.all(['left', 'right'].map((s) => this.loadSide(s)));
    if (this.left || this.right) this.touchSession();
    for (const s of ['left', 'right']) {
      const m = this.meta[s], im = this.img[s], bar = s === 'left' ? this.pl : this.pr;
      if (!m) bar.setInfo([]);
      else if (m.err) bar.setInfo([m.err]);
      else bar.setInfo([fmtTime(m.mtime), fmtSize(m.size) + ' bytes', m.format + (m.converted ? ' (converted)' : ''), im ? `${im.naturalWidth} × ${im.naturalHeight}` : '']);
    }
    this.computeDiff();
    this.needFit = true;
    this.layout();
    this.fit();
  }

  async loadSide(side) {
    this.img[side] = null; this.meta[side] = null;
    const p = this[side];
    if (!p) return;
    try {
      const r = await rpc.call('image.read', { path: p });
      const im = new Image();
      im.decoding = 'async';
      im.src = r.url;
      await im.decode();
      this.img[side] = im; this.meta[side] = r;
    } catch (e) { this.meta[side] = { err: 'Could not load: ' + e.message }; }
  }

  // Red where pixels differ, dimmed grey picture elsewhere.
  computeDiff() {
    const L = this.img.left, R = this.img.right;
    const st = this.status; st.innerHTML = '';
    const cv = this.diffCanvas;
    if (!L || !R) { cv.width = 1; cv.height = 1; st.append(h('span', null, !L && !R ? 'Pick two pictures to compare.' : 'Only one picture loaded.')); return; }
    const w = Math.max(L.naturalWidth, R.naturalWidth), hh = Math.max(L.naturalHeight, R.naturalHeight);
    const scale = Math.min(1, Math.sqrt(30e6 / (w * hh)));   // keep it fast on huge pictures
    const W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(hh * scale));
    const get = (im) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(im, 0, 0, im.naturalWidth * scale, im.naturalHeight * scale);
      return x.getImageData(0, 0, W, H).data;
    };
    const a = get(L), b = get(R);
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const out = ctx.createImageData(W, H);
    const o = out.data, tol = this.tol;
    let diff = 0, maxd = 0;
    const lw = Math.round(L.naturalWidth * scale), lh = Math.round(L.naturalHeight * scale), rw = Math.round(R.naturalWidth * scale), rh2 = Math.round(R.naturalHeight * scale);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inL = x < lw && y < lh, inR = x < rw && y < rh2;
      let d;
      if (inL !== inR) d = 255;
      else if (!inL) d = 0;
      else d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
      if (d > maxd) maxd = d;
      if (d > tol) { diff++; o[i] = 255; o[i + 1] = 40; o[i + 2] = 50; o[i + 3] = 255; }
      else { const g = ((a[i] + a[i + 1] + a[i + 2]) / 3) * 0.35 + 20; o[i] = o[i + 1] = o[i + 2] = g; o[i + 3] = inL ? 255 : 0; }
    }
    ctx.putImageData(out, 0, 0);
    cv.style.width = w + 'px'; cv.style.height = hh + 'px';   // shown at the pictures' own size
    const pct = diff / (W * H) * 100;
    st.append(...[
      h('span', { class: diff ? 'red' : '' }, diff ? `${pct < 0.01 ? '<0.01' : pct.toFixed(2)}% of pixels differ` : (maxd ? 'Same within tolerance' : '✓ Pixels are identical')),
      h('span', null, `${diff.toLocaleString()} px`),
      h('span', null, `Largest channel difference: ${maxd}`),
      L.naturalWidth !== R.naturalWidth || L.naturalHeight !== R.naturalHeight ? h('span', { class: 'red' }, `Sizes differ: ${L.naturalWidth}×${L.naturalHeight} vs ${R.naturalWidth}×${R.naturalHeight}`) : h('span', null, `${L.naturalWidth} × ${L.naturalHeight}`),
      scale < 1 ? h('span', null, `(compared at ${Math.round(scale * 100)}%)`) : null,
      this.metaSame() ? h('span', null, 'Files are byte-identical') : null].filter(Boolean));
  }

  metaSame() { const a = this.meta.left, b = this.meta.right; return a && b && !a.err && !b.err && a.size === b.size && a.url === b.url; }

  // ---- zoom and pan (shared by all panes) ----
  contentSize() {
    const L = this.img.left, R = this.img.right;
    return { w: Math.max(L ? L.naturalWidth : 0, R ? R.naturalWidth : 0) || 1, h: Math.max(L ? L.naturalHeight : 0, R ? R.naturalHeight : 0) || 1 };
  }
  paneSize() { const p = this.grid.firstElementChild; return p ? { w: p.clientWidth, h: p.clientHeight } : { w: 1, h: 1 }; }
  fit() {
    const c = this.contentSize(), p = this.paneSize();
    if (p.w < 10) return;
    const s = Math.min(1, (p.w - 20) / c.w, (p.h - 20) / c.h);
    this.view = { s, x: (p.w - c.w * s) / 2, y: (p.h - c.h * s) / 2 };
    this.needFit = false;
    this.applyView();
  }
  zoomTo(s, cx, cy) {
    const p = this.paneSize();
    if (cx == null) { cx = p.w / 2; cy = p.h / 2; }
    s = Math.min(64, Math.max(0.02, s));
    const v = this.view;
    const ix = (cx - v.x) / v.s, iy = (cy - v.y) / v.s;
    this.view = { s, x: cx - ix * s, y: cy - iy * s };
    this.needFit = false;
    this.applyView();
  }
  zoomBy(f, cx, cy) { this.zoomTo(this.view.s * f, cx, cy); }
  applyView() {
    const v = this.view;
    for (const p of Object.values(this.panes)) {
      p.el.classList.toggle('pixel', v.s >= 3);
      p.layers.forEach((l, i) => {
        l.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`;
        if (this.mode === 'blend' && p === this.panes.one && i === 1) l.style.opacity = this.blend / 100;
        else l.style.opacity = '';
        if (this.mode === 'swipe' && p === this.panes.one && i === 1) {
          const cut = (this.swipe * p.el.clientWidth - v.x) / v.s;
          l.style.clipPath = `inset(0 0 0 ${Math.max(0, cut)}px)`;
        } else l.style.clipPath = '';
      });
      if (p.swipeLine) p.swipeLine.style.left = this.swipe * 100 + '%';
    }
    const z = Math.round(v.s * 100);
    this.btn.z1.querySelector('span').textContent = z === 100 ? '100%' : z + '%';
  }
  attachPanZoom(el) {
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || !e.shiftKey) this.zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      el.classList.add('dragging');
      const sx = e.clientX, sy = e.clientY, v0 = { ...this.view };
      const mv = (ev) => { this.view = { ...v0, x: v0.x + ev.clientX - sx, y: v0.y + ev.clientY - sy }; this.needFit = false; this.applyView(); };
      const up = () => { el.classList.remove('dragging'); removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    });
    el.addEventListener('dblclick', () => this.fit());
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      ui.menu(e.clientX, e.clientY, [
        { label: 'Fit', key: '0', action: () => this.fit() }, { label: 'Actual size', key: '1', action: () => this.zoomTo(1) },
        '-', { label: 'Open left with default app', disabled: !this.left, action: () => rpc.call('open', { path: this.left }) },
        { label: 'Open right with default app', disabled: !this.right, action: () => rpc.call('open', { path: this.right }) },
        ...App.openWithItems(this.left, 'left'), ...App.openWithItems(this.right, 'right'),
        { label: 'Compare as hex', disabled: !this.left || !this.right, action: () => App.openCompare(this.left, this.right, 'hex', this.fromFolder) },
      ]);
    });
  }

  onKey(e) {
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.key === '+' || e.key === '=') this.zoomBy(1.25);
    else if (e.key === '-') this.zoomBy(0.8);
    else if (e.key === '0') this.fit();
    else if (e.key === '1') this.zoomTo(1);
    else if (e.key === 'Escape' && Settings.v.escCloses) Tabs.close(this);
  }

  onShow() { setTimeout(() => (this.needFit ? this.fit() : this.applyView()), 0); }
};
