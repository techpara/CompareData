'use strict';
// The Rules button of a folder compare: "Session Settings - Folder Compare" with six tabs
// (Specs, Comparison, Handling, Name Filters, Other Filters, Misc). Everything here is stored in view.rules and
// saved with the session; "Use as default…" also stores it in the settings for new folder compares.

Views.folder.prototype.rulesDialog = async function () {
  const v = this;
  const w = JSON.parse(JSON.stringify({ ...DEFAULT_RULES, ...v.rules }));
  const st = { l: v.left, r: v.right, desc: v.desc || '', noL: !!v.noEdit.l, noR: !!v.noEdit.r, exFiles: [], exDirs: [], scope: 'view' };
  for (const e of splitMasks(v.excludes)) (e.endsWith('\\') ? st.exDirs : st.exFiles).push(e.replace(/\\+$/, ''));
  const deps = [];
  const upd = () => deps.forEach((f) => f());

  // ---------- small control helpers ----------
  const chk = (label, get, set, opt = {}) => {
    const inp = h('input', { type: 'checkbox', checked: get() ? true : null, onchange: (e) => { set(e.target.checked); upd(); } });
    const el = h('label', { class: 'sd-chk' + (opt.sub ? ' sub' : '') }, inp, h('span', null, label));
    if (opt.title) el.title = opt.title;
    if (opt.off) deps.push(() => { const off = !!opt.off(); inp.disabled = off; el.classList.toggle('dis', off); });
    return el;
  };
  const wchk = (label, key, opt) => chk(label, () => w[key], (x) => { w[key] = x; }, opt);
  const radio = (label, name, value, opt = {}) => {
    const inp = h('input', { type: 'radio', name, checked: w.cmode === value ? true : null, onchange: () => { w.cmode = value; upd(); } });
    const el = h('label', { class: 'sd-chk sub' }, inp, h('span', null, label));
    if (opt.off) deps.push(() => { const off = !!opt.off(); inp.disabled = off; el.classList.toggle('dis', off); });
    return el;
  };
  const numIn = (get, set, opt = {}) => {
    const inp = h('input', { type: 'number', min: 0, max: opt.max || 100000, value: get(), style: { width: '70px' }, onchange: (e) => set(Math.max(0, +e.target.value || 0)) });
    if (opt.off) deps.push(() => { inp.disabled = !!opt.off(); });
    return inp;
  };
  const area = (get, set, rows = 6) => h('textarea', { rows, spellcheck: 'false', class: 'sd-area', oninput: (e) => set(e.target.value) }, get());
  const title = (t) => h('div', { class: 'sd-title' }, t);
  const note = (t) => h('div', { class: 'sd-note' }, t);

  // ---------- Specs ----------
  const pathRow = (key, label) => {
    const inp = h('input', { class: 'sd-wide', value: st[key], spellcheck: 'false', oninput: (e) => { st[key] = e.target.value.trim(); } });
    const btn = h('button', { class: 'btn', title: 'Browse…', onclick: async () => { const p = await rpc.call('pickFolder', { initial: st[key] }); if (p) { st[key] = p; inp.value = p; } } }, '…');
    return h('div', { class: 'sd-field' }, h('span', null, label), h('div', { class: 'sd-row' }, inp, btn));
  };
  const specs = h('div', null,
    pathRow('l', 'Left folder:'), chk('Disable editing', () => st.noL, (x) => { st.noL = x; }, { title: 'Copy, move, delete and rename are blocked on this side' }),
    pathRow('r', 'Right folder:'), chk('Disable editing', () => st.noR, (x) => { st.noR = x; }, { title: 'Copy, move, delete and rename are blocked on this side' }),
    h('div', { class: 'sd-field' }, h('span', null, 'Description:'), area(() => st.desc, (x) => { st.desc = x; }, 8)));

  // ---------- Comparison ----------
  const ATTRS = [['readonly', 'Read-only'], ['hidden', 'Hidden'], ['system', 'System'], ['archive', 'Archive']];
  const attrChk = ([k, label]) => chk(label, () => w.attrs.includes(k), (x) => { w.attrs = w.attrs.filter((a) => a !== k); if (x) w.attrs.push(k); });
  const radios = 'cm' + uid();
  const comparison = h('div', null,
    title('Quick tests:'),
    wchk('Compare file size', 'size'),
    wchk('Compare timestamps', 'time'),
    h('div', { class: 'sd-row sub' }, numIn(() => w.tol, (x) => { w.tol = x; }, { off: () => !w.time, max: 3600 }), h('span', null, 'second tolerance')),
    wchk('Ignore daylight saving difference (1 hour)', 'dst', { sub: true, off: () => !w.time }),
    wchk('Ignore timezone differences', 'tz', { sub: true, off: () => !w.time }),
    h('div', { class: 'sd-row' }, h('span', null, 'Compare file attributes:'), ...ATTRS.map(attrChk)),
    wchk('Compare filename case', 'nameCase', { title: 'Report "A.txt" and "a.txt" as two different files' }),
    wchk('Align filenames with different extensions', 'extAlign', { title: 'Pairs "a.txt" on one side with "a.bak" on the other when nothing else matches' }),
    wchk('Align filenames with different Unicode normalization forms', 'unicode'),
    h('div', { class: 'sd-hr' }),
    title('Requires opening files:'),
    chk('Ignore line-ending differences (CRLF / LF) in text files', () => w.eol !== false, (x) => { w.eol = x; }, { title: 'Two text files that differ only in their line endings are shown as the same. Files that differ in size are opened to check this.' }),
    wchk('Compare contents', 'contents'),
    radio('Binary comparison', radios, 'binary', { off: () => !w.contents }),
    radio('Text comparison (ignore line endings and trailing spaces)', radios, 'text', { off: () => !w.contents }),
    wchk('Skip if quick tests indicate files are the same', 'skipSame', { sub: true, off: () => !w.contents }),
    h('div', { class: 'sd-row sub' }, numIn(() => w.threads, (x) => { w.threads = x; }, { off: () => !w.contents, max: 64 }), h('span', null, 'compare threads (0 = automatic; use 1 for a single spinning hard disk)')),
    wchk('Override quick test results', 'override', { title: 'On: the contents decide even when size or time differ. Off: files that fail the quick tests are different without being opened.', off: () => !w.contents }));

  // ---------- Handling ----------
  const handling = h('div', null,
    title('Folder handling:'),
    wchk('Expand subfolders when loading session', 'expand'),
    wchk('Only expand subfolders with differences', 'expandDiffs', { sub: true, off: () => !w.expand }),
    wchk('Skip hidden files and folders', 'skipHidden'),
    wchk('Follow symbolic links and junctions', 'followLinks'),
    h('div', { class: 'sd-hr' }),
    title('Automatic refresh:'),
    h('div', { class: 'sd-row' }, numIn(() => w.refresh, (x) => { w.refresh = x; }, { max: 1440 }), h('span', null, 'minutes (0 = off)  — the compare runs again while this tab is open')));

  // ---------- Name Filters ----------
  const nf = { incFiles: splitMasks(w.incFiles).join('\n') || '*.*', incDirs: splitMasks(w.incDirs).join('\n') || '*', exFiles: st.exFiles.join('\n'), exDirs: st.exDirs.join('\n') };
  const nfAreas = {};
  const nfBox = (key, label) => { const a = area(() => nf[key], (x) => { nf[key] = x; }, 7); nfAreas[key] = a; return h('div', { class: 'sd-field' }, h('span', null, label), a); };
  const presetName = h('input', { placeholder: 'Preset name', spellcheck: 'false', style: { width: '160px', flex: '0 0 auto' } });
  const nameFilters = h('div', null,
    h('div', { class: 'sd-grid2' }, nfBox('incFiles', 'Include files:'), nfBox('exFiles', 'Exclude files:'), nfBox('incDirs', 'Include folders:'), nfBox('exDirs', 'Exclude folders:')),
    note('One mask per line (or separated by ;). * and ? work. Include: only names that match are compared. Exclude: matching names are skipped. A mask with a \\ in it is matched against the path from the top folder.'),
    h('div', { class: 'sd-row' },
      h('button', { class: 'btn', onclick: () => { Object.assign(nf, { incFiles: '*.*', incDirs: '*', exFiles: '', exDirs: '' }); for (const k in nfAreas) nfAreas[k].value = nf[k]; } }, 'Clear'),
      presetName,
      h('button', { class: 'btn', title: 'Save the exclude lists under this name', onclick: async () => {
        const name = presetName.value.trim();
        if (!name) { presetName.focus(); return; }
        const mask = [...splitMasks(nf.exFiles), ...splitMasks(nf.exDirs).map((x) => x.replace(/\\+$/, '') + '\\')].join('; ');
        (Settings.v.filterPresets = Settings.v.filterPresets || []).push({ name, mask });
        await Settings.save(); v.fillPresets(); presetName.value = ''; ui.toast(`Added preset "${name}"`);
      } }, 'Add To Presets')));

  // ---------- Other Filters ----------
  const KINDS = [['sizeMin', 'Size at least', 'KB'], ['sizeMax', 'Size at most', 'KB'], ['newerDays', 'Modified in the last', 'days'], ['olderDays', 'Modified more than', 'days ago']];
  const fbox = h('div', { class: 'sd-list' });
  const renderFilters = () => {
    fbox.replaceChildren();
    w.filters.forEach((f, i) => {
      const unit = h('span', null, (KINDS.find((k) => k[0] === f.kind) || KINDS[0])[2]);
      fbox.append(h('div', { class: 'sd-row' },
        h('select', { onchange: (e) => { f.kind = e.target.value; unit.textContent = KINDS.find((k) => k[0] === f.kind)[2]; } }, ...KINDS.map(([k, l]) => h('option', { value: k, selected: f.kind === k ? true : null }, l))),
        h('input', { type: 'number', min: 0, value: f.v, style: { width: '90px' }, onchange: (e) => { f.v = Math.max(0, +e.target.value || 0); } }), unit,
        h('button', { class: 'btn', title: 'Remove', onclick: () => { w.filters.splice(i, 1); renderFilters(); } }, '−')));
    });
    if (!w.filters.length) fbox.append(h('div', { class: 'sd-note' }, 'No filters. Click + to hide files by size or age.'));
  };
  renderFilters();
  const otherFilters = h('div', null, fbox,
    h('div', { class: 'sd-row' }, h('button', { class: 'btn', title: 'Add a filter', onclick: () => { w.filters.push({ kind: 'sizeMin', v: 0 }); renderFilters(); } }, '+')),
    note('Files that do not pass every filter are left out of the compare (folders are not affected).'),
    h('div', { class: 'sd-hr' }),
    wchk('Exclude protected operating system files (Recommended)', 'skipSystem', { title: 'Files that are both Hidden and System, like desktop.ini and Thumbs.db' }));

  // ---------- Misc ----------
  const abox = h('div', { class: 'sd-list' });
  const renderAligns = () => {
    abox.replaceChildren(h('div', { class: 'sd-row sd-head' }, h('span', null, 'Left'), h('span', null, 'Right')));
    w.aligns.forEach((a, i) => abox.append(h('div', { class: 'sd-row' },
      h('input', { value: a.l, placeholder: '*.htm', spellcheck: 'false', oninput: (e) => { a.l = e.target.value.trim(); } }),
      h('input', { value: a.r, placeholder: '*.html', spellcheck: 'false', oninput: (e) => { a.r = e.target.value.trim(); } }),
      h('button', { class: 'btn', title: 'Remove', onclick: () => { w.aligns.splice(i, 1); renderAligns(); } }, '−'))));
  };
  renderAligns();
  const misc = h('div', null, title('Alignment overrides:'), abox,
    h('div', { class: 'sd-row' }, h('button', { class: 'btn', title: 'Add a pair', onclick: () => { w.aligns.push({ l: '', r: '' }); renderAligns(); } }, '+')),
    note('Pairs a left-only file with a right-only file when everything matches except the name part that differs. The part covered by the first * must be the same on both sides: "*.htm" ↔ "*.html" pairs index.htm with index.html.'));

  // ---------- tabs ----------
  const TABS = [['specs', 'Specs', specs], ['cmp', 'Comparison', comparison], ['handling', 'Handling', handling], ['names', 'Name Filters', nameFilters], ['other', 'Other Filters', otherFilters], ['misc', 'Misc', misc]];
  const panes = TABS.map(([id, , el]) => h('div', { class: 'sd-pane', 'data-t': id }, el));
  const tabs = h('div', { class: 'sd-tabs' });
  const show = (id) => {
    Views.folder.lastRulesTab = id;
    TABS.forEach(([k], i) => { tabs.children[i].classList.toggle('on', k === id); panes[i].style.display = k === id ? '' : 'none'; });
  };
  TABS.forEach(([id, label]) => tabs.append(h('button', { class: 'sd-tab', onclick: () => show(id) }, label)));
  const body = h('div', { class: 'sd-wrap' }, tabs, ...panes);
  upd(); show(Views.folder.lastRulesTab || 'cmp');

  const scope = h('select', { class: 'sd-scope', onchange: (e) => { st.scope = e.target.value; } },
    h('option', { value: 'view' }, 'Use for this view only'), h('option', { value: 'default' }, 'Use as default for new folder compares'));

  const ok = await ui.modal({
    title: 'Session Settings - Folder Compare', width: 620, body,
    buttons: [{ label: 'Cancel', value: false }, { label: 'OK', value: true, primary: true }],
    onOpen: (box) => { box.querySelector('.foot').prepend(scope); scope.style.marginRight = 'auto'; },
  });
  if (!ok) return;

  // ---------- apply ----------
  w.incFiles = splitMasks(nf.incFiles).join('; ');
  w.incDirs = splitMasks(nf.incDirs).join('; ');
  if (/^(\*|\*\.\*)$/.test(w.incFiles)) w.incFiles = '';
  if (/^\*$/.test(w.incDirs)) w.incDirs = '';
  w.aligns = w.aligns.filter((a) => a.l && a.r);
  w.refresh = Math.max(0, +w.refresh || 0);
  w.tol = Math.max(0, +w.tol || 0);
  const excludes = [...splitMasks(nf.exFiles), ...splitMasks(nf.exDirs).map((x) => x.replace(/\\+$/, '') + '\\')].join('; ');

  v.rules = w;
  v.desc = st.desc;
  v.noEdit = { l: st.noL, r: st.noR };
  v.excludes = excludes; v.exInput.value = excludes;
  v._expanded = false;
  if (st.scope === 'default') {
    Settings.v.folderRules = JSON.parse(JSON.stringify(w));
    Settings.v.excludes = excludes;
    await Settings.save();
    ui.toast('Saved as the default for new folder compares');
  }
  v.modeSel.value = v.mode;
  if (st.l !== v.left || st.r !== v.right) v.setPaths(st.l, st.r);   // also resets alignments and reloads
  else await v.reload();
  v.updateButtons();
};
