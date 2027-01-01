'use strict';
// CompareData page: tabs, home screen, sessions, settings, shared UI helpers.
// Each compare type lives in its own file (folder.js, text.js, picture.js, hex.js) and registers in Views.

// ---------- small helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const baseName = (p) => { if (!p) return ''; const t = p.replace(/[\\/]+$/, ''); const i = Math.max(t.lastIndexOf('\\'), t.lastIndexOf('/')); return i >= 0 ? t.slice(i + 1) || t : t; };
const dirName = (p) => { const t = (p || '').replace(/[\\/]+$/, ''); const i = Math.max(t.lastIndexOf('\\'), t.lastIndexOf('/')); return i > 0 ? t.slice(0, i) : ''; };
const joinPath = (a, b) => !a ? b : !b ? a : a.replace(/[\\/]+$/, '') + '\\' + b.replace(/^[\\/]+/, '');
const fmtSize = (n) => n == null ? '' : n.toLocaleString('en-US');
const fmtSizeShort = (n) => n == null ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (ms) => { if (ms == null) return ''; const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

const ICONS = {
  tkL: '<rect x="3" y="5" width="5" height="14" fill="#4a7fd0"/><path d="M20 12H11M14 8l-4 4 4 4" stroke="#6ea8ff" stroke-width="2.2" fill="none"/>',
  tkR: '<rect x="16" y="5" width="5" height="14" fill="#3ea565"/><path d="M4 12h9M10 8l4 4-4 4" stroke="#5ec27a" stroke-width="2.2" fill="none"/>',
  tkB: '<rect x="4" y="3" width="16" height="5" fill="#9a9a9a"/><path d="M12 20V10M8 16l4 4 4-4" stroke="#ddd" stroke-width="2.2" fill="none"/>',
  tkLR: '<rect x="3" y="5" width="7" height="14" fill="#4a7fd0"/><rect x="14" y="5" width="7" height="14" fill="#3ea565"/><path d="M10 12h4" stroke="#fff" stroke-width="2"/>',
  mgEdit: '<path d="M4 20l1-5L16 4l4 4L9 19z" fill="none" stroke="#f2b84b" stroke-width="1.8"/>',
  mrgf: '<path d="M6 2h8l5 5v15H6z" fill="#d9d9d9"/><path d="M9 10h4M9 13h6M9 16h4" stroke="#8f6be8" stroke-width="1.3"/><path d="M9 19h6" stroke="#e5484d" stroke-width="1.3"/>',
  home: '<path d="M3 11 12 3l9 8v10h-6v-6H9v6H3z" fill="#e8c06a"/>',
  sessions: '<rect x="3" y="6" width="18" height="14" rx="2" fill="#c9a36b"/><rect x="3" y="4" width="8" height="4" rx="1" fill="#e0bb7c"/>',
  all: '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" stroke="#ddd" stroke-width="2.2"/>',
  diffs: '<path d="M5 9h14M5 15h14" stroke="#ff6b6b" stroke-width="2.4"/><path d="M15 4 9 20" stroke="#ff6b6b" stroke-width="2.4"/>',
  same: '<path d="M5 9h14M5 15h14" stroke="#ddd" stroke-width="2.4"/>',
  minor: '<path d="M3 9c3-3 6 3 9 0s6-3 9 0M3 15c3-3 6 3 9 0s6-3 9 0" fill="none" stroke="#ddd" stroke-width="2"/>',
  rules: '<circle cx="12" cy="7" r="3.5" fill="#d8b98a"/><path d="M5 21v-3a7 4 0 0 1 14 0v3z" fill="#9a6b45"/><rect x="7" y="3" width="10" height="2" rx="1" fill="#555"/>',
  orphans: '<rect x="4" y="5" width="7" height="14" fill="#c39cf0"/><rect x="13" y="5" width="7" height="14" fill="none" stroke="#777" stroke-dasharray="2 2"/>',
  context: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16" stroke="#aaa" stroke-width="1.6"/><rect x="3" y="9" width="18" height="6" fill="none" stroke="#ff6b6b" stroke-width="1.6"/>',
  next: '<path d="M12 4v13M6 12l6 7 6-7" stroke="#f2b84b" stroke-width="2.6" fill="none"/>',
  prev: '<path d="M12 20V7M6 12l6-7 6 7" stroke="#f2b84b" stroke-width="2.6" fill="none"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4" stroke="#ddd" stroke-width="2" fill="none"/>',
  refresh: '<path d="M19 12a7 7 0 1 1-2-5M19 4v4h-4" stroke="#f2b84b" stroke-width="2.2" fill="none"/>',
  copyR: '<path d="M3 12h15M13 6l6 6-6 6" stroke="#f2b84b" stroke-width="2.6" fill="none"/>',
  copyL: '<path d="M21 12H6M11 6l-6 6 6 6" stroke="#f2b84b" stroke-width="2.6" fill="none"/>',
  expand: '<path d="M4 5h16M8 10h12M8 15h12M8 20h12M5 9v12" stroke="#ddd" stroke-width="1.8" fill="none"/>',
  collapse: '<path d="M4 6h16M4 12h16M4 18h16" stroke="#ddd" stroke-width="1.8"/>',
  del: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" stroke="#ff8a8a" stroke-width="1.8" fill="none"/>',
  save: '<path d="M4 4h13l3 3v13H4z" fill="none" stroke="#8fb8ff" stroke-width="1.8"/><rect x="7" y="4" width="9" height="6" fill="#8fb8ff"/><rect x="7" y="14" width="10" height="6" fill="none" stroke="#8fb8ff" stroke-width="1.6"/>',
  undo: '<path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-3" stroke="#ddd" stroke-width="2" fill="none"/>',
  ws: '<path d="M4 17h4M10 17h4M16 17h4" stroke="#aaa" stroke-width="2"/><text x="12" y="12" text-anchor="middle" font-size="9" fill="#ddd" font-family="Segoe UI">a b</text>',
  case: '<text x="12" y="16" text-anchor="middle" font-size="12" fill="#ddd" font-family="Segoe UI" font-weight="600">Aa</text>',
  find: '<circle cx="10" cy="10" r="6" stroke="#ddd" stroke-width="2" fill="none"/><path d="M15 15l5 5" stroke="#ddd" stroke-width="2.4"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" stroke="#ddd" stroke-width="2" fill="none"/>',
  zoom1: '<text x="12" y="16" text-anchor="middle" font-size="10" fill="#ddd" font-family="Segoe UI" font-weight="600">1:1</text>',
  zin: '<circle cx="10" cy="10" r="6" stroke="#ddd" stroke-width="2" fill="none"/><path d="M15 15l5 5M7 10h6M10 7v6" stroke="#ddd" stroke-width="2"/>',
  zout: '<circle cx="10" cy="10" r="6" stroke="#ddd" stroke-width="2" fill="none"/><path d="M15 15l5 5M7 10h6" stroke="#ddd" stroke-width="2"/>',
  sidebyside: '<rect x="3" y="5" width="8" height="14" fill="none" stroke="#ddd" stroke-width="1.8"/><rect x="13" y="5" width="8" height="14" fill="none" stroke="#ddd" stroke-width="1.8"/>',
  diffimg: '<rect x="3" y="5" width="18" height="14" fill="none" stroke="#ddd" stroke-width="1.8"/><circle cx="14" cy="11" r="3" fill="#ff6b6b"/><circle cx="8" cy="15" r="1.6" fill="#ff6b6b"/>',
  swipe: '<rect x="3" y="5" width="18" height="14" fill="none" stroke="#ddd" stroke-width="1.8"/><path d="M12 3v18" stroke="#ffcc66" stroke-width="2"/>',
  blend: '<circle cx="9" cy="12" r="6" fill="#8fb8ff" opacity=".7"/><circle cx="15" cy="12" r="6" fill="#ff6b6b" opacity=".7"/>',
  folder: '<path d="M2 6.5A1.5 1.5 0 0 1 3.5 5H9l2 2h9.5A1.5 1.5 0 0 1 22 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18.5z" fill="#e3b75f"/><path d="M2 9h20v9.5a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18.5z" fill="#f2cd7a"/>',
  file: '<path d="M6 2h8l5 5v15H6z" fill="#d9d9d9"/><path d="M14 2v5h5" fill="#a9a9a9"/>',
  hexf: '<path d="M6 2h8l5 5v15H6z" fill="#d9d9d9"/><text x="12.5" y="17" text-anchor="middle" font-size="6" font-family="Consolas" fill="#3a6fb0" font-weight="700">01</text>',
  imgf: '<path d="M6 2h8l5 5v15H6z" fill="#d9d9d9"/><path d="M8 18l3-4 2 2 2-3 2 5z" fill="#3a9a5a"/><circle cx="10" cy="10" r="1.5" fill="#e0a64a"/>',
  txtf: '<path d="M6 2h8l5 5v15H6z" fill="#d9d9d9"/><path d="M9 11h7M9 14h7M9 17h5" stroke="#3a6fb0" stroke-width="1.3"/>',
  dots: '<circle cx="6" cy="12" r="1.8" fill="#ddd"/><circle cx="12" cy="12" r="1.8" fill="#ddd"/><circle cx="18" cy="12" r="1.8" fill="#ddd"/>',
  browse: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  reveal: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" stroke="currentColor" stroke-width="1.7" fill="none"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z" fill="none" stroke="#ddd" stroke-width="1.7"/>',
  datf: '<path d="M6 2h8l5 5v15H6z" fill="#d9d9d9"/><text x="12.5" y="17" text-anchor="middle" font-size="7" font-family="Consolas" fill="#b8761f" font-weight="700">{}</text>',
  datav: '<text x="12" y="16" text-anchor="middle" font-size="11" fill="#ddd" font-family="Consolas" font-weight="700">{}</text>',
  tblf: '<path d="M6 2h8l5 5v15H6z" fill="#d9d9d9"/><path d="M8 11h9M8 14.5h9M8 18h9M12 9v11" stroke="#3a8a5a" stroke-width="1.4"/>',
  tablev: '<path d="M4 6h16v13H4zM4 11h16M4 15h16M10 6v13" fill="none" stroke="#ddd" stroke-width="1.6"/>',
  hexv: '<text x="12" y="16" text-anchor="middle" font-size="9" fill="#ddd" font-family="Consolas" font-weight="700">0x</text>',
  textv: '<path d="M5 6h14M5 10h14M5 14h10M5 18h12" stroke="#ddd" stroke-width="1.8"/>',
};
const icon = (name, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">${ICONS[name] || ''}</svg>`;

// Big tile icons (home screen).
const TILE_ICONS = {
  folder: `<svg viewBox="0 0 64 64"><path d="M4 14a4 4 0 0 1 4-4h16l5 5h27a4 4 0 0 1 4 4v33a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" fill="#d9a54e"/><path d="M4 22h56v30a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" fill="#f3cf80"/></svg>`,
  sync: `<svg viewBox="0 0 64 64"><path d="M4 14a4 4 0 0 1 4-4h16l5 5h27a4 4 0 0 1 4 4v33a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" fill="#d9a54e"/><path d="M4 22h56v30a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" fill="#f3cf80"/><circle cx="38" cy="40" r="15" fill="#fafafa" stroke="#8f6be8" stroke-width="1.5"/><path d="M29 38a9 9 0 0 1 15-4M47 42a9 9 0 0 1-15 4" fill="none" stroke="#8f6be8" stroke-width="3"/><path d="M45 29v7h-7M31 51v-7h7" fill="none" stroke="#8f6be8" stroke-width="3"/></svg>`,
  text: `<svg viewBox="0 0 64 64"><path d="M8 6h24l10 10v40H8z" fill="#e9e9e9"/><path d="M22 10h24l10 10v40H22z" fill="#fafafa" stroke="#bbb"/><path d="M27 28h24M27 34h24M27 40h20M27 46h24" stroke="#4a7fc0" stroke-width="2.2"/><path d="M27 34h24" stroke="#e05a5a" stroke-width="2.2"/></svg>`,
  picture: `<svg viewBox="0 0 64 64"><rect x="6" y="12" width="30" height="40" rx="2" fill="#fafafa"/><rect x="28" y="12" width="30" height="40" rx="2" fill="#fafafa" stroke="#bbb"/><path d="M31 46l8-11 6 7 5-6 6 10z" fill="#3a9a5a"/><circle cx="37" cy="23" r="4" fill="#e0a64a"/><path d="M9 46l8-11 6 7 3-3" fill="none" stroke="#3a9a5a" stroke-width="3"/></svg>`,
  table: `<svg viewBox="0 0 64 64"><path d="M14 6h26l10 10v42H14z" fill="#fafafa" stroke="#bbb"/><path d="M20 28h24M20 36h24M20 44h24M32 24v26" stroke="#3a8a5a" stroke-width="2.2"/><rect x="33" y="36" width="11" height="8" fill="#e05a5a" opacity=".8"/></svg>`,
  data: `<svg viewBox="0 0 64 64"><path d="M14 6h26l10 10v42H14z" fill="#fafafa" stroke="#bbb"/><text x="32" y="34" text-anchor="middle" font-size="20" font-family="Consolas" font-weight="700" fill="#b8761f">{ }</text><path d="M20 42h14" stroke="#4a7fc0" stroke-width="2.2"/><path d="M20 48h22" stroke="#e05a5a" stroke-width="2.2"/></svg>`,
  merge: `<svg viewBox="0 0 64 64"><rect x="4" y="8" width="16" height="26" rx="2" fill="#fafafa"/><rect x="24" y="8" width="16" height="26" rx="2" fill="#fafafa" stroke="#bbb"/><rect x="44" y="8" width="16" height="26" rx="2" fill="#fafafa"/><path d="M8 16h8M8 22h8M28 16h8M28 22h8M48 16h8M48 22h8" stroke="#4a7fc0" stroke-width="2"/><path d="M12 36v6l20 6M52 36v6L32 48M32 48v8" fill="none" stroke="#8f6be8" stroke-width="2.4"/><rect x="18" y="50" width="28" height="10" rx="2" fill="#fafafa" stroke="#8f6be8"/><path d="M22 55h20" stroke="#e05a5a" stroke-width="2"/></svg>`,
  hex: `<svg viewBox="0 0 64 64"><path d="M14 6h26l10 10v42H14z" fill="#fafafa" stroke="#bbb"/><text x="32" y="30" text-anchor="middle" font-size="11" font-family="Consolas" font-weight="700" fill="#3a6fb0">0101</text><text x="32" y="44" text-anchor="middle" font-size="11" font-family="Consolas" font-weight="700" fill="#e05a5a">1011</text></svg>`,
};
const KIND = {
  merge: { title: 'Merge', icon: 'mrgf', pick: 'file' },
  folder: { title: 'Folder Compare', icon: 'folder', pick: 'folder' },
  sync: { title: 'Folder Sync', icon: 'folder', pick: 'folder' },
  text: { title: 'Text Compare', icon: 'txtf', pick: 'file' },
  picture: { title: 'Picture Compare', icon: 'imgf', pick: 'file' },
  table: { title: 'Table Compare', icon: 'tblf', pick: 'file' },
  data: { title: 'Data Compare', icon: 'datf', pick: 'file' },
  hex: { title: 'Hex Compare', icon: 'hexf', pick: 'file' },
};

// Small colored icons for menus (16x16).
const svg16 = (b) => `<svg viewBox="0 0 16 16" width="16" height="16">${b}</svg>`;
// Filter icon: two bars (left side, right side) in the colors of what is shown.
const bars = (l, r) => svg16(`<rect x="3" y="3" width="4" height="10" fill="${l}"/><rect x="9" y="3" width="4" height="10" fill="${r}"/>`);
const C_DIFF = '#e5484d', C_ORPH = '#8f6be8', C_SAME = '#9a9a9a', C_NONE = '#3a3a3a';
const ICONS_MENU = {
  check: svg16('<path d="M3 8.5l3 3 7-7" fill="none" stroke="#3cc35a" stroke-width="2"/>'),
  dot: svg16('<circle cx="8" cy="8" r="3" fill="#ddd"/>'),
  all: svg16('<path d="M8 2v12M2.8 5l10.4 6M2.8 11l10.4-6" stroke="#ddd" stroke-width="1.8"/>'),
  diffs: svg16('<rect x="1" y="1" width="14" height="14" rx="2" fill="#c0392b"/><path d="M4 6.5h8M4 9.5h8M10 3.5L6 12.5" stroke="#fff" stroke-width="1.4"/>'),
  same: svg16('<path d="M3 6h10M3 10h10" stroke="#ddd" stroke-width="1.8"/>'),
  noOrphans: bars(C_DIFF, C_DIFF), diffsNoOrphans: bars(C_DIFF, C_SAME), orphans: bars(C_ORPH, C_ORPH),
  leftNewer: bars(C_DIFF, C_SAME), rightNewer: bars(C_SAME, C_DIFF),
  leftNewerLeftOrphans: bars(C_DIFF, C_ORPH), rightNewerRightOrphans: bars(C_ORPH, C_DIFF),
  leftOrphans: bars(C_ORPH, C_NONE), rightOrphans: bars(C_NONE, C_ORPH),
  showFolders: svg16('<path d="M1 3h5l1 1h8v10H1z" fill="#d9b55a"/><circle cx="8" cy="9.5" r="2.6" fill="none" stroke="#333" stroke-width="1.3"/>'),
  structure: svg16('<rect x="1" y="1" width="9" height="9" fill="#4a90e2"/><rect x="6" y="6" width="9" height="9" fill="#cfe2fa" stroke="#4a90e2"/>'),
  onlyFiles: svg16('<rect x="2" y="2" width="8" height="10" fill="#cfe2fa" stroke="#4a90e2"/><rect x="6" y="4" width="8" height="10" fill="#fff" stroke="#4a90e2"/>'),
  noStructure: svg16('<circle cx="8" cy="8" r="6" fill="#e5484d"/><path d="M4.5 11.5l7-7" stroke="#fff" stroke-width="1.8"/><rect x="5" y="5.5" width="6" height="5" fill="none" stroke="#fff" stroke-width="1"/>'),
  minor: svg16('<path d="M2 6c2-2 4 2 6 0s4-2 6 0M2 10c2-2 4 2 6 0s4-2 6 0" fill="none" stroke="#ddd" stroke-width="1.4"/>'),
  suppress: svg16('<path d="M2 2h12L9.5 8v5l-3 2V8z" fill="#4a90e2"/><path d="M10 10l5 5M15 10l-5 5" stroke="#e5484d" stroke-width="1.8"/>'),
  compare: svg16('<path d="M1.5 5h6M1.5 8h6M1.5 11h6" stroke="#ddd" stroke-width="1.4"/><text x="9" y="12.5" font-size="10" font-weight="700" fill="#ddd" font-family="Segoe UI,sans-serif">?</text>'),
  copySide: svg16('<path d="M1.5 8h13M4.5 5l-3 3 3 3M11.5 5l3 3-3 3" fill="none" stroke="#f0c24b" stroke-width="2"/>'),
  copyLeft: svg16('<path d="M14.5 8h-12M6.5 4l-4 4 4 4" fill="none" stroke="#f0c24b" stroke-width="2"/>'),
  copyRight: svg16('<path d="M1.5 8h12M9.5 4l4 4-4 4" fill="none" stroke="#f0c24b" stroke-width="2"/>'),
  lineLeft: svg16('<path d="M14.5 8h-12M6.5 4l-4 4 4 4" fill="none" stroke="#4aa3ff" stroke-width="2"/>'),
  lineRight: svg16('<path d="M1.5 8h12M9.5 4l4 4-4 4" fill="none" stroke="#4aa3ff" stroke-width="2"/>'),
  moveSide: svg16('<path d="M1.5 8h13M4.5 5l-3 3 3 3M11.5 5l3 3-3 3" fill="none" stroke="#e5484d" stroke-width="2"/>'),
  copyFolder: svg16('<path d="M6 2h3l1 1h5v7H6z" fill="none" stroke="#bbb"/><path d="M5 15V8.5M2 11l3-3 3 3" fill="none" stroke="#f0c24b" stroke-width="2"/>'),
  moveFolder: svg16('<path d="M6 2h3l1 1h5v7H6z" fill="none" stroke="#bbb"/><path d="M5 15V8.5M2 11l3-3 3 3" fill="none" stroke="#e5484d" stroke-width="2"/>'),
  del: svg16('<path d="M3 3l10 10M13 3L3 13" stroke="#e5484d" stroke-width="2.2"/>'),
  rename: svg16('<rect x="1" y="5" width="10" height="6" fill="none" stroke="#9ab"/><path d="M13 2v12M11 2h4M11 14h4" stroke="#ddd" stroke-width="1.2"/>'),
  attrs: svg16('<rect x="2" y="2" width="12" height="12" rx="1" fill="none" stroke="#bbb"/><path d="M5 6h6M5 9h6M5 12h4" stroke="#bbb"/>'),
  touch: svg16('<rect x="1" y="2" width="10" height="10" fill="#dde" stroke="#556"/><circle cx="11.5" cy="11.5" r="3.8" fill="#4a90e2" stroke="#fff"/><path d="M11.5 9.5v2h1.6" stroke="#fff"/>'),
  exclude: svg16('<circle cx="8" cy="8" r="5.5" fill="none" stroke="#bbb" stroke-width="1.5"/><path d="M4 12L12 4" stroke="#bbb" stroke-width="1.5"/>'),
  newFolder: svg16('<path d="M1 4h5l1 1h8v9H1z" fill="#d9b55a"/><path d="M11 7v5M8.5 9.5h5" stroke="#fff" stroke-width="1.6"/>'),
  copyName: svg16('<rect x="5" y="1" width="9" height="11" fill="none" stroke="#bbb"/><rect x="2" y="4" width="9" height="11" fill="#2d2d2d" stroke="#bbb"/>'),
  refresh: svg16('<path d="M13 8a5 5 0 1 1-1.5-3.6" fill="none" stroke="#f0c24b" stroke-width="1.8"/><path d="M13 2v3.5H9.5" fill="none" stroke="#f0c24b" stroke-width="1.8"/>'),
  sync: svg16('<path d="M2 6h11l-3-3M14 10H3l3 3" fill="none" stroke="#4a90e2" stroke-width="1.8"/>'),
  explorer: svg16('<path d="M1 3h5l1 1h8v10H1z" fill="#d9b55a"/><rect x="1" y="6" width="14" height="8" fill="#f0c24b"/>'),
  open: svg16('<path d="M3 1h7l3 3v11H3z" fill="#eee" stroke="#889"/><path d="M5.5 8h5M8 5.5L10.5 8 8 10.5" fill="none" stroke="#4a90e2" stroke-width="1.4"/>'),
  text: svg16('<path d="M3 1h7l3 3v11H3z" fill="#eee" stroke="#889"/><path d="M5 7h6M5 9.5h6M5 12h4" stroke="#4a90e2"/>'),
  hex: svg16('<path d="M3 1h7l3 3v11H3z" fill="#eee" stroke="#889"/><text x="4" y="11" font-size="5.5" fill="#c33" font-family="Consolas,monospace">01</text>'),
  picture: svg16('<rect x="1" y="2" width="14" height="12" fill="#eee" stroke="#889"/><path d="M2 13l4-5 3 3 2-2 3 4z" fill="#3cae5a"/><circle cx="11" cy="5.5" r="1.4" fill="#f0a020"/>'),
  cmd: svg16('<rect x="1" y="2" width="14" height="12" fill="#111" stroke="#888"/><path d="M3 6l2.5 2L3 10M7 11h4" fill="none" stroke="#ddd" stroke-width="1.3"/>'),
  cut: svg16('<circle cx="4.5" cy="12" r="2.3" fill="none" stroke="#bbb" stroke-width="1.4"/><circle cx="11.5" cy="12" r="2.3" fill="none" stroke="#bbb" stroke-width="1.4"/><path d="M5.8 10.3L11 2M10.2 10.3L5 2" stroke="#bbb" stroke-width="1.4"/>'),
  paste: svg16('<rect x="2" y="2.5" width="10" height="12" rx="1" fill="#c9a25a"/><rect x="5" y="1" width="4" height="3" rx="1" fill="#888"/><rect x="6" y="6" width="8" height="9" fill="#eee" stroke="#889"/>'),
  columns: svg16('<rect x="1" y="2" width="14" height="12" fill="none" stroke="#ccc"/><path d="M6 2v12M10.5 2v12M1 5h14" stroke="#ccc"/>'),
  legend: svg16('<rect x="1" y="2" width="4" height="3" fill="#e5484d"/><rect x="1" y="6.5" width="4" height="3" fill="#a78bfa"/><rect x="1" y="11" width="4" height="3" fill="#ccc"/><path d="M7 3.5h8M7 8h8M7 12.5h8" stroke="#aaa" stroke-width="1.2"/>'),
  log: svg16('<rect x="2" y="1" width="12" height="14" fill="#2a2a2a" stroke="#aaa"/><path d="M4.5 4.5h7M4.5 7.5h7M4.5 10.5h5" stroke="#6fcf97" stroke-width="1.2"/>'),
  toolbar: svg16('<rect x="1" y="3" width="14" height="10" fill="none" stroke="#aaa"/><rect x="1" y="3" width="14" height="4" fill="#4a90e2"/><path d="M3.5 5h1.5M6.5 5h1.5M9.5 5h1.5" stroke="#fff" stroke-width="1.3"/>'),
  expandAll: svg16('<path d="M2 3h12M2 8h12M2 13h12" stroke="#aaa" stroke-width="1.3"/><path d="M5 5.5 8 8.5 11 5.5M5 10.5 8 13.5 11 10.5" fill="none" stroke="#e8c06a" stroke-width="1.4"/>'),
  collapseAll: svg16('<path d="M2 3h12M2 13h12" stroke="#aaa" stroke-width="1.3"/><path d="M5 6.5 8 3.5 11 6.5M5 9.5 8 12.5 11 9.5" fill="none" stroke="#e8c06a" stroke-width="1.4"/>'),
  selAll: svg16('<path d="M2.5 8.5l3.5 3.5 7-8" fill="none" stroke="#ddd" stroke-width="2"/>'),
  selFiles: svg16('<path d="M2.5 8.5l3.5 3.5 7-8" fill="none" stroke="#ddd" stroke-width="2"/><rect x="9" y="8" width="6" height="7.5" fill="#cfd8e8"/>'),
  fullRefresh: svg16('<path d="M13.5 8a5.5 5.5 0 1 1-1.8-4.1M13.5 2.5v3.5H10" fill="none" stroke="#e5484d" stroke-width="1.8"/>'),
  replace: svg16('<text x="0" y="8" font-size="8" font-weight="700" fill="#8ab4f8">ab</text><text x="6" y="15" font-size="8" font-weight="700" fill="#e8c06a">cd</text>'),
  closeTab: svg16('<rect x="1.5" y="3" width="13" height="10" rx="1" fill="none" stroke="#aaa"/><path d="M1.5 6h13" stroke="#aaa"/><path d="M6 8.2l4 3.6M10 8.2l-4 3.6" stroke="#e5484d" stroke-width="1.5"/>'),
  exit: svg16('<path d="M7 2H2v12h5" fill="none" stroke="#aaa" stroke-width="1.4"/><path d="M6 8h8.5M11.5 5l3 3-3 3" fill="none" stroke="#e5484d" stroke-width="1.7"/>'),
  nextTab: svg16('<rect x="1" y="4" width="9" height="8" rx="1" fill="#4a4a4a" stroke="#888"/><path d="M9 8h6M12.5 5.5 15 8l-2.5 2.5" fill="none" stroke="#4aa3ff" stroke-width="1.6"/>'),
  prevTab: svg16('<rect x="6" y="4" width="9" height="8" rx="1" fill="#4a4a4a" stroke="#888"/><path d="M7 8H1M3.5 5.5 1 8l2.5 2.5" fill="none" stroke="#4aa3ff" stroke-width="1.6"/>'),
  home: svg16('<path d="M1.5 8 8 2l6.5 6v6.5h-4v-4h-5v4h-4z" fill="#e8c06a"/>'),
  options: svg16('<circle cx="8" cy="8" r="2.3" fill="none" stroke="#ccc" stroke-width="1.5"/><path d="M8 1v2.4M8 12.6V15M1 8h2.4M12.6 8H15M3 3l1.7 1.7M11.3 11.3 13 13M13 3l-1.7 1.7M4.7 11.3 3 13" stroke="#ccc" stroke-width="1.6"/>'),
  clearLeft: svg16('<rect x="1" y="2" width="6" height="12" fill="#4a90e2"/><rect x="9" y="2" width="6" height="12" fill="none" stroke="#888"/><path d="M2.3 6.5l3.4 3M5.7 6.5l-3.4 3" stroke="#fff" stroke-width="1.4"/>'),
  keyboard: svg16('<rect x="0.5" y="3.5" width="15" height="9" rx="1.5" fill="none" stroke="#ccc"/><path d="M3 6.5h1M5.5 6.5h1M8 6.5h1M10.5 6.5h1M3 9h1M12 6.5h1M12 9h1M5.5 9h5" stroke="#ccc" stroke-width="1.3"/>'),
  about: svg16('<circle cx="8" cy="8" r="6.5" fill="#3a78c9"/><path d="M8 7v4.5" stroke="#fff" stroke-width="1.8"/><circle cx="8" cy="4.6" r="1.1" fill="#fff"/>'),
  save: svg16('<rect x="1.5" y="1.5" width="13" height="13" rx="1" fill="#4a7fd0"/><rect x="4" y="1.5" width="8" height="5" fill="#eee"/><rect x="4" y="9" width="8" height="5.5" fill="#dfe8f6"/>'),
  props: svg16('<rect x="2" y="1" width="12" height="14" fill="#eee" stroke="#889"/><path d="M4.5 5h7M4.5 8h7M4.5 11h4" stroke="#4a90e2" stroke-width="1.3"/>'),
};

// ---------- bridge to the app ----------
const rpc = (() => {
  let seq = 0;
  const pending = new Map(), handlers = {};
  const wv = window.chrome && window.chrome.webview;
  const dispatch = (m) => {
    if (m && m.id) {
      const p = pending.get(m.id); if (!p) return;
      pending.delete(m.id);
      m.ok ? p.res(m.result) : p.rej(new Error(m.error || 'Failed'));
    } else if (m && m.event) (handlers[m.event] || []).forEach((f) => { try { f(m.data); } catch (e) { console.error(e); } });
  };
  if (wv) wv.addEventListener('message', (e) => dispatch(e.data));
  return {
    call(method, args = {}) {
      if (window.DevMock) return window.DevMock(method, args);
      if (!wv) return Promise.reject(new Error('CompareData page is not running inside the app'));
      const id = ++seq;
      return new Promise((res, rej) => { pending.set(id, { res, rej }); wv.postMessage({ id, method, args }); });
    },
    on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); },
    off(ev, fn) { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); },
    emit: dispatch,
    wv,
  };
})();

// ---------- UI helpers: modal, context menu, toast ----------
const ui = {
  modal({ title, body, buttons = [{ label: 'OK', value: true, primary: true }], width, onOpen }) {
    return new Promise((resolve) => {
      const bg = h('div', { class: 'modal-bg' });
      const foot = h('div', { class: 'foot' });
      const box = h('div', { class: 'modal', style: width ? { width: width + 'px' } : null },
        h('h3', null, title), h('div', { class: 'body' }, body), foot);
      const close = (v) => { bg.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
      for (const b of buttons) foot.append(h('button', { class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''), onclick: () => close(typeof b.value === 'function' ? b.value() : b.value) }, b.label));
      const key = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); close(undefined); }
        if (e.key === 'Enter' && !(e.target && e.target.tagName === 'TEXTAREA')) {
          const p = buttons.find((b) => b.primary); if (p) { e.preventDefault(); e.stopPropagation(); close(typeof p.value === 'function' ? p.value() : p.value); }
        }
      };
      document.addEventListener('keydown', key, true);
      bg.append(box);
      bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(undefined); });
      document.body.append(bg);
      setTimeout(() => { (box.querySelector('input,textarea,select') || box.querySelector('.btn.primary'))?.focus(); onOpen && onOpen(box); }, 0);
    });
  },
  confirm(title, text, ok = 'OK', opts = {}) {
    const body = h('div', null, h('div', null, text));
    if (opts.list && opts.list.length) body.append(h('pre', null, opts.list.slice(0, 200).join('\n') + (opts.list.length > 200 ? `\n… and ${opts.list.length - 200} more` : '')));
    return ui.modal({ title, body, buttons: [{ label: 'Cancel', value: false }, { label: ok, value: true, primary: true, danger: opts.danger }] }).then((v) => !!v);
  },
  alert(title, text) { return ui.modal({ title, body: h('div', null, text) }); },
  prompt(title, label, value = '') {
    const inp = h('input', { value, style: { width: '100%' } });
    return ui.modal({ title, body: h('div', { class: 'field' }, h('span', null, label), inp), buttons: [{ label: 'Cancel', value: null }, { label: 'OK', value: () => inp.value, primary: true }] });
  },
  // items: { label, key, icon (svg markup), check, disabled, action, sub: [items] } | '-' | null
  menu(x, y, items, parent) {
    if (!parent) $$('.ctx').forEach((m) => m.remove());
    const m = h('div', { class: 'ctx' + (parent ? ' sub' : '') });
    const root = parent ? parent.root : m;
    m.root = root;
    let open = null;
    const closeSub = () => { if (open) { open.close(); open = null; } };
    const hasIcons = items.some((it) => it && it !== '-' && (it.icon || it.check != null));
    for (const it of items) {
      if (!it) continue;
      if (it === '-') { m.append(h('div', { class: 'sep' })); continue; }
      // A checked item with its own icon shows the icon in a highlighted box; without an icon it shows a check mark.
      const ic = hasIcons ? h('span', { class: 'mi' + (it.check && it.icon ? ' on' : ''), html: it.icon || (it.check ? ICONS_MENU.check : '') }) : null;
      const row = h('div', { class: 'it' + (it.disabled ? ' dis' : '') + (it.sub ? ' has-sub' : '') + (it.bold ? ' def' : ''), onmousedown: (e) => e.stopPropagation() },
        ic, h('span', { class: 'lb' }, it.label), it.key ? h('span', { class: 'k' }, it.key) : null, it.sub ? h('span', { class: 'arr' }, '▸') : null);
      if (it.sub) {
        const show = () => {
          if (open && open.row === row) return;
          closeSub();
          const r = row.getBoundingClientRect();
          const sm = ui.menu(r.right - 2, r.top - 4, it.sub, m);
          const sr = sm.getBoundingClientRect();
          if (r.right - 2 + sr.width > innerWidth) sm.style.left = Math.max(0, r.left - sr.width + 2) + 'px';
          open = { row, close: () => sm.close() };
        };
        row.addEventListener('mouseenter', show);
        row.addEventListener('click', show);
      } else {
        row.addEventListener('mouseenter', closeSub);
        row.addEventListener('click', () => { root.close(); it.action && it.action(); });
      }
      m.append(row);
    }
    document.body.append(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(0, Math.min(x, innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(0, Math.min(y, innerHeight - r.height - 4)) + 'px';
    m.close = () => { closeSub(); m.remove(); };
    if (!parent) {
      const off = (e) => { if (e.type === 'keydown') { if (e.key !== 'Escape') return; e.stopPropagation(); e.preventDefault(); } m.close(); document.removeEventListener('mousedown', off); document.removeEventListener('keydown', off, true); };
      setTimeout(() => { document.addEventListener('mousedown', off); document.addEventListener('keydown', off, true); }, 0);
    }
    return m;
  },
  toast(text, err) {
    const t = h('div', { class: 'toast' + (err ? ' err' : '') }, text);
    document.body.append(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, err ? 5000 : 2600);
  },
  error(e) { console.error(e); ui.toast(e && e.message ? e.message : String(e), true); },
};

// ---------- settings and sessions ----------
const DEFAULTS = {
  // Startup / Explorer integration
  restoreTabs: false, lastTabs: [],
  contextMenu: true,
  menuSelectLeft: true, menuCompareTo: true, menuCompareSelected: true, menuCompareHead: true,
  hideSelectLeftWhenSaved: false,
  // Tabs
  openNextToActive: false, warnCloseMultiple: true,
  // Appearance
  colors: { same: '#c8c8c8', orphan: '#c39cf0', newer: '#ff6b6b', older: '#e3a0a0', textChange: '#4c2125', textWord: '#8f2f36', textAdd: '#22304a' },
  useStripes: true, colorFolders: true,
  // Text editing
  autoIndent: true, findCurrentWord: true, contextLines: 3, tabSize: 4, fontSize: 13,
  ignoreWhitespace: false, ignoreCase: false, syntaxHighlight: true,
  // Next difference
  firstDiffOnLoad: false, nextDiffAfterCopy: false, wrapDiffs: false, noMoreDiffMsg: true,
  // Backups
  backupBeforeCopy: false, backupBeforeSave: false, backupStyle: '~ext', backupFolder: '',
  // File operations
  confirmCopy: true, confirmOverwriteNewer: true, confirmDelete: true,
  // Open with
  openWith: [],
  // Tweaks
  escCloses: true, maxSessions: 100, maxMru: 15, largeButtons: true,
  excludes: '.git\\; .vs\\; bin\\; obj\\; node_modules\\; *.user; *.suo',
  folderMode: 'quick',
  logSummary: true, logDetail: false, logWarning: true, logDebug: false, logMax: 100000, logFile: '',
  filterPresets: [
    { name: 'All files', mask: '' },
    { name: 'Code (skip build output)', mask: '.git\\; .vs\\; bin\\; obj\\; node_modules\\; packages\\; *.user; *.suo' },
    { name: 'My Defaults', mask: '.claude\\; .git\\; .gitlab\\; .vs\\; docs\\; packages\\; Tests\\; CustomControls\\' },
  ],
};
// ---------- Log panel: one message list shared by all views ----------
// kinds: summary (one line per operation), detail (per file), warning (errors, stops), debug. Options → Tweaks → Log Panel picks which are kept.
const Log = {
  items: [], subs: new Set(),
  on: (kind) => !!Settings.v['log' + kind[0].toUpperCase() + kind.slice(1)],
  fmt(e) {
    const d = e.t, p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}  ${e.text}`;
  },
  add(kind, text) {
    if (!this.on(kind)) return;
    const e = { t: new Date(), kind, text };
    this.items.push(e);
    const max = Math.max(100, +Settings.v.logMax || 100000);
    if (this.items.length > max) this.items.splice(0, this.items.length - max);
    for (const f of this.subs) f(e);
    if (Settings.v.logFile) this.queue(this.fmt(e) + '\r\n');
  },
  // File logging is batched: one append at a time, in order, with whatever piled up meanwhile.
  _q: [], _busy: false,
  queue(line) { this._q.push(line); if (!this._busy) this.flush(); },
  async flush() {
    this._busy = true;
    try {
      while (this._q.length) {
        const text = this._q.join(''); this._q.length = 0;
        const path = Settings.v.logFile; if (!path) break;
        try { await rpc.call('log.write', { path, text, append: true }); this._warned = false; }
        catch (e) { if (!this._warned) { this._warned = true; ui.toast('Cannot write log file: ' + (e.message || e), true); } this._q.length = 0; break; }
      }
    } finally { this._busy = false; }
  },
  clear() { this.items.length = 0; for (const f of this.subs) f(null); },
  async saveAs() {
    const path = await rpc.call('pickSaveFile', { initial: 'CompareData log.txt' });
    if (!path) return;
    try { await rpc.call('log.write', { path, text: this.items.map((e) => this.fmt(e)).join('\r\n') + '\r\n', append: false }); ui.toast('Log saved'); } catch (e) { ui.error(e); }
  },
};

// The docked panel (folder view). Returns the element; it follows Log until removed from the page.
function logPanel() {
  const list = h('div', { class: 'lp-list vscroll' });
  const grip = h('div', { class: 'lp-grip', title: 'Drag to resize' });
  const btn = (art, title, fn) => h('button', { class: 'lp-btn', title, onclick: fn, html: ICONS_MENU[art] || art });
  const side = h('div', { class: 'lp-side' },
    btn('options', 'Log options (Tweaks)', () => Options.show('tweaks')),
    btn('save', 'Save log to a file…', () => Log.saveAs()),
    btn('del', 'Clear log', () => Log.clear()));
  const el = h('div', { class: 'fc-log' }, grip, h('div', { class: 'lp-body' }, side, list));
  const row = (e) => h('div', { class: 'lp-row ' + e.kind }, Log.fmt(e));
  const MAXDOM = 1500;
  const draw = () => { list.innerHTML = ''; for (const e of Log.items.slice(-MAXDOM)) list.append(row(e)); list.scrollTop = list.scrollHeight; };
  const sub = (e) => {
    if (!el.isConnected && el.__seen) { Log.subs.delete(sub); return; }
    el.__seen = el.__seen || el.isConnected;
    if (!e) { draw(); return; }
    const stick = list.scrollTop + list.clientHeight >= list.scrollHeight - 30;
    list.append(row(e));
    while (list.children.length > MAXDOM) list.firstChild.remove();
    if (stick) list.scrollTop = list.scrollHeight;
  };
  Log.subs.add(sub); draw();
  let y0 = 0, h0 = 0;
  grip.addEventListener('mousedown', (ev) => {
    y0 = ev.clientY; h0 = el.offsetHeight; ev.preventDefault();
    const mv = (m) => { el.style.height = Math.max(50, Math.min(window.innerHeight * 0.7, h0 + y0 - m.clientY)) + 'px'; };
    const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  });
  el.redraw = draw;
  return el;
}

const Settings = {
  v: { ...DEFAULTS },
  async load() {
    try {
      const t = await rpc.call('store.get', { name: 'settings' });
      if (t) { const j = JSON.parse(t); Object.assign(this.v, j); this.v.colors = { ...DEFAULTS.colors, ...(j.colors || {}) }; }
    } catch { }
    this.apply();
  },
  save() { this.apply(); return rpc.call('store.set', { name: 'settings', text: JSON.stringify(this.v, null, 2) }).catch(ui.error); },
  apply() {
    document.documentElement.style.setProperty('--tab', this.v.tabSize);
    const fs = Math.max(9, Math.min(22, +this.v.fontSize || 13));
    document.documentElement.style.setProperty('--rh', Math.round(fs * 1.4) + 'px');
    let st = $('#dyn-style'); if (!st) { st = h('style', { id: 'dyn-style' }); document.head.append(st); }
    const c = this.v.colors || DEFAULTS.colors;
    const root = document.documentElement.style;
    root.setProperty('--same', c.same); root.setProperty('--purple', c.orphan); root.setProperty('--red', c.newer); root.setProperty('--older', c.older);
    root.setProperty('--redbg', c.textChange); root.setProperty('--redhi', c.textWord); root.setProperty('--bluebg', c.textAdd);
    root.setProperty('--hatch', this.v.useStripes ? 'repeating-linear-gradient(135deg, #2f2f2f 0 4px, #363636 4px 8px)' : '#2c2c2c');
    st.textContent = `.tc-pane, .hx-list, .tc-pane .edit { font-size: ${fs}px; }` + (this.v.colorFolders ? '' : ' .fc-row .nm.s-diff.dir, .fc-row .nm.s-same.dir { color: var(--text); font-weight: 400; }');
  },
  excludeList() { return this.v.excludes.split(/[;\n]/).map((s) => s.trim()).filter(Boolean); },
};

const Sessions = {
  list: [],
  async load() {
    try { const t = await rpc.call('store.get', { name: 'sessions' }); if (t) this.list = JSON.parse(t) || []; } catch { this.list = []; }
  },
  save: debounce(function () { rpc.call('store.set', { name: 'sessions', text: JSON.stringify(Sessions.list) }).catch(() => { }); }, 400),
  // Remember a compare (auto-saved); same kind + paths updates the existing one.
  touch(kind, left, right, extra = {}) {
    if (!left && !right) return null;
    const key = (s) => (s || '').toLowerCase();
    let s = this.list.find((x) => x.kind === kind && key(x.left) === key(left) && key(x.right) === key(right));
    if (!s) { s = { id: uid(), kind, left, right }; this.list.unshift(s); }
    s.used = Date.now();
    Object.assign(s, extra);
    // Keep named sessions, and the 300 most recent others.
    const auto = this.list.filter((x) => !x.name).sort((a, b) => b.used - a.used);
    const drop = new Set(auto.slice(Math.max(10, +Settings.v.maxSessions || 100)).map((x) => x.id));
    this.list = this.list.filter((x) => !drop.has(x.id));
    this.save();
    Home.render();
    return s;
  },
  remove(...ids) {
    const gone = new Set(ids);
    this.list = this.list.filter((x) => !gone.has(x.id));
    for (const v of Tabs.list) if (v.session && gone.has(v.session.id)) v.session = null;   // an open tab must not keep writing to a deleted entry
    this.save(); Home.render();
  },
  recentPaths(kind) {
    const out = new Set();
    for (const s of [...this.list].sort((a, b) => b.used - a.used)) {
      if (kind && KIND[kind].pick !== KIND[s.kind].pick) continue;
      if (s.left) out.add(s.left); if (s.right) out.add(s.right);
      if (out.size >= (+Settings.v.maxMru || 15)) break;
    }
    return [...out];
  },
};

// ---------- file drops (paths come from the app) ----------
const Drops = {
  map: new Map(),
  // el gets data-drop; fn(paths) is called with the dropped paths.
  add(el, fn) {
    const id = uid();
    el.dataset.drop = id;
    this.map.set(id, fn);
    el.addEventListener('dragenter', () => el.classList.add('drag'));
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drag'); });
    el.addEventListener('drop', () => el.classList.remove('drag'));
  },
};
document.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const files = e.dataTransfer && e.dataTransfer.files;
  if (!files || !files.length) return;
  const target = e.target.closest && e.target.closest('[data-drop]');
  const id = target ? target.dataset.drop : 'global';
  if (rpc.wv && rpc.wv.postMessageWithAdditionalObjects) rpc.wv.postMessageWithAdditionalObjects({ drop: id }, files);
});
rpc.on('drop', (d) => {
  const paths = (d && d.paths) || [];
  if (!paths.length) return;
  const fn = Drops.map.get(d.target);
  if (fn) fn(paths); else App.openPaths(paths);
});

// ---------- virtual list (fixed row height) ----------
class VList {
  // scroller: element with overflow:auto. render(i) -> element for row i (positioned by VList).
  constructor(scroller, render, opts = {}) {
    this.sc = scroller; this.render = render; this.count = 0; this.opts = opts;
    this.spacer = h('div', { class: 'vspacer' });
    scroller.append(this.spacer);
    this.rows = new Map();
    this.raf = 0;
    scroller.addEventListener('scroll', () => this.schedule());
    new ResizeObserver(() => this.schedule()).observe(scroller);
  }
  get rh() { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rh')) || 18; }
  setCount(n, width) {
    this.count = n;
    this.spacer.style.height = n * this.rh + 'px';
    this.spacer.style.width = width ? width + 'px' : '100%';
    this.spacer.style.minWidth = '100%';
    this.refresh();
  }
  schedule() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); }
  refresh() { for (const el of this.rows.values()) el.remove(); this.rows.clear(); this.draw(); }
  visibleRange() {
    const rh = this.rh, top = this.sc.scrollTop, hgt = this.sc.clientHeight;
    return [Math.max(0, Math.floor(top / rh)), Math.min(this.count, Math.ceil((top + hgt) / rh))];
  }
  draw() {
    const rh = this.rh;
    let [a, b] = this.visibleRange();
    a = Math.max(0, a - 10); b = Math.min(this.count, b + 10);
    for (const [i, el] of this.rows) if (i < a || i >= b) { el.remove(); this.rows.delete(i); }
    for (let i = a; i < b; i++) {
      if (this.rows.has(i)) continue;
      const el = this.render(i);
      el.classList.add('vrow');
      el.style.top = i * rh + 'px';
      el.style.width = '100%';
      this.spacer.append(el);
      this.rows.set(i, el);
    }
    this.opts.onDraw && this.opts.onDraw();
  }
  redrawRow(i) { const el = this.rows.get(i); if (el) { el.remove(); this.rows.delete(i); } this.draw(); }
  scrollTo(i, mode = 'center') {
    const rh = this.rh, hgt = this.sc.clientHeight, top = this.sc.scrollTop;
    if (mode === 'ensure') {
      if (i * rh < top) this.sc.scrollTop = i * rh;
      else if ((i + 1) * rh > top + hgt) this.sc.scrollTop = (i + 1) * rh - hgt;
    } else if (mode === 'top') this.sc.scrollTop = Math.max(0, i * rh - rh * 2);
    else this.sc.scrollTop = Math.max(0, i * rh - hgt / 3);
  }
}

// ---------- shared compare-view pieces ----------
function toolbarButton(iconName, label, onclick, title) {
  return h('div', { class: 'tb', title: title || label, onclick, html: icon(iconName) + `<span>${esc(label)}</span>` });
}
// Toolbar button with a ▾ menu. With onclick the caret alone opens the menu (split button); without, the whole button does.
// art is an ICONS name or raw svg markup. Returns the element with setArt(art) / setLabel(text).
function toolbarDrop(art, label, items, title, onclick) {
  const ic = h('span', { class: 'ic' }), lb = h('span', null, label), dd = h('span', { class: 'dd', title: 'More' }, '▾');
  const b = h('div', { class: 'tb drop' + (onclick ? ' split' : ''), title: title || label }, ic, h('div', { class: 'tbl' }, lb, dd));
  b.setArt = (a) => { ic.innerHTML = a.startsWith('<') ? a : icon(a); };
  b.setLabel = (t) => { lb.textContent = t; };
  b.setArt(art);
  let menu = null, skip = false;
  const open = () => {
    const r = b.getBoundingClientRect(); b.classList.add('open');
    const m = menu = ui.menu(r.left, r.bottom + 1, items());
    const obs = new MutationObserver(() => { if (!m.isConnected) { b.classList.remove('open'); if (menu === m) menu = null; obs.disconnect(); } });
    obs.observe(document.body, { childList: true });
  };
  // Clicking the button while its menu is open just closes the menu.
  b.addEventListener('mousedown', (e) => { if (menu) { e.stopPropagation(); menu.close(); skip = true; } });
  b.addEventListener('click', (e) => { if (skip) { skip = false; return; } if (!onclick || dd.contains(e.target)) open(); else onclick(e); });
  return b;
}
function toolbarSep() { return h('div', { class: 'tbsep' }); }

// Path box for one side: edit + Enter, browse, reveal, optional save; info line under it.
function makePathBar(view, side, pick) {
  const listId = 'dl-' + uid();
  const input = h('input', { list: listId, spellcheck: 'false', placeholder: side === 'left' ? 'Left side: type a path, browse, or drop here' : 'Right side: type a path, browse, or drop here' });
  const dl = h('datalist', { id: listId });
  input.addEventListener('focus', () => { dl.innerHTML = ''; for (const p of Sessions.recentPaths(view.kind)) dl.append(h('option', { value: p })); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); view.setPath(side, input.value.trim().replace(/^"|"$/g, '')); } if (e.key === 'Escape') { input.value = view[side] || ''; input.blur(); } });
  const save = h('div', { class: 'ibtn save hidden', title: 'Save (Ctrl+S)', html: icon('save', 16), onclick: () => view.save && view.save(side) });
  const browse = h('div', { class: 'ibtn', title: 'Browse', html: icon('browse', 16), onclick: async () => {
    try {
      const p = await rpc.call(pick === 'folder' ? 'pickFolder' : 'pickFile', { initial: view[side] || view[side === 'left' ? 'right' : 'left'] || '' });
      if (p) view.setPath(side, p);
    } catch (e) { ui.error(e); }
  } });
  const archive = pick === 'folder' ? h('div', { class: 'ibtn', title: 'Open an archive (zip, 7z, rar, tar, docx, xlsx…) as a folder', html: icon('file', 16), onclick: async () => {
    try {
      const p = await rpc.call('pickArchive', { initial: view[side] || view[side === 'left' ? 'right' : 'left'] || '' });
      if (p) view.setPath(side, p);
    } catch (e) { ui.error(e); }
  } }) : null;
  const reveal = h('div', { class: 'ibtn', title: 'Show in Explorer', html: icon('reveal', 16), onclick: () => view[side] && rpc.call('reveal', { path: view[side] }) });
  const info = h('div', { class: 'info' });
  const el = h('div', { class: 'pathbar' }, h('div', { class: 'row' }, input, dl, save, browse, archive, reveal), info);
  Drops.add(el, (paths) => {
    if (paths.length >= 2) { view.setPaths(paths[0], paths[1]); return; }
    view.setPath(side, paths[0]);
  });
  return {
    el, input, info, save,
    set(path) { input.value = path || ''; input.title = path || ''; },
    setInfo(parts) { info.innerHTML = ''; for (const p of parts.filter(Boolean)) info.append(h('span', null, p)); },
    setDirty(d) { save.classList.toggle('hidden', !d); },
  };
}

function busyOverlay(parent, text, onCancel) {
  const msg = h('div', { class: 'msg' }, '');
  const box = h('div', { class: 'box' }, h('div', null, h('span', { class: 'spinner' }), text), msg,
    onCancel ? h('div', { style: { textAlign: 'right' } }, h('button', { class: 'btn', onclick: onCancel }, 'Stop')) : null);
  const el = h('div', { class: 'busy' }, box);
  parent.style.position = 'relative';
  parent.append(el);
  return { set(t) { msg.textContent = t; }, close() { el.remove(); } };
}

// ---------- views registry and tabs ----------
const Views = {}; // kind -> class (registered by folder.js, text.js, picture.js, hex.js)

const Tabs = {
  list: [], active: null,
  bar: null, host: null,
  init() { this.bar = $('#tabbar'); this.host = $('#views'); },
  add(view, activate = true) {
    const ai = this.list.indexOf(this.active);
    if (Settings.v.openNextToActive && ai >= 0) this.list.splice(ai + 1, 0, view); else this.list.push(view);
    view.el.classList.add('view');
    this.host.append(view.el);
    this.render();
    if (activate) this.activate(view);
    return view;
  },
  activate(view) {
    if (this.active && this.active !== view) { this.active.el.classList.remove('active'); this.active.onHide && this.active.onHide(); }
    this.active = view;
    view.el.classList.add('active');
    view.onShow && view.onShow();
    this.render();
    rpc.call('setTitle', { title: (view === Home ? '' : view.title() + ' - ') + 'CompareData' }).catch(() => { });
  },
  async close(view) {
    if (view === Home) return;
    if (view.isDirty && view.isDirty()) {
      if (!await ui.confirm('Unsaved changes', `Close "${view.title()}" without saving?`, 'Close without saving', { danger: true })) return;
    }
    let resolved = true;
    if (view.mergeMode) resolved = await ui.confirm('Merge', `Mark "${baseName(view.out || view.left)}" as resolved? Git will keep the saved file.`, 'Resolved');
    const i = this.list.indexOf(view);
    if (i < 0) return;
    this.list.splice(i, 1);
    if (view.waitId) rpc.call('wait.done', { id: view.waitId, ok: resolved }).catch(() => { });
    view.dispose && view.dispose();
    view.el.remove();
    if (this.active === view) this.activate(this.list[Math.max(0, i - 1)] || Home);
    this.render();
  },
  cycle(d) { const i = this.list.indexOf(this.active); this.activate(this.list[(i + d + this.list.length) % this.list.length]); },
  rememberTabs: debounce(() => {
    const t = Tabs.list.filter((v) => v !== Home && (v.left || v.right)).map((v) => v.kind === 'merge' ? { kind: v.kind, left: v.left, right: v.right, base: v.base, out: v.out } : { kind: v.kind, left: v.left, right: v.right, ...(v.fromFolder ? { fromFolder: true } : {}) });
    if (JSON.stringify(t) === JSON.stringify(Settings.v.lastTabs || [])) return;
    Settings.v.lastTabs = t; Settings.save();
  }, 800),
  render() {
    if (!this.bar) return;
    if (this.started) this.rememberTabs();
    this.bar.innerHTML = '';
    for (const v of this.list) {
      const t = h('div', { class: 'tab' + (v === this.active ? ' active' : ''), title: v.tooltip ? v.tooltip() : v.title(),
        onmousedown: (e) => { if (e.button === 1) { e.preventDefault(); this.close(v); } else if (e.button === 0) this.activate(v); },
        oncontextmenu: (e) => { e.preventDefault(); if (v !== Home) ui.menu(e.clientX, e.clientY, [
          { label: 'Close', key: 'Ctrl+W', action: () => this.close(v) },
          { label: 'Close other tabs', action: async () => {
            const others = this.list.filter((x) => x !== v && x !== Home);
            if (others.length > 1 && Settings.v.warnCloseMultiple && !await ui.confirm('Close tabs', `Close ${others.length} tabs?`, 'Close')) return;
            for (const x of others) await this.close(x);
          } },
          '-', { label: 'Copy left path', action: () => navigator.clipboard.writeText(v.left || '') },
          { label: 'Copy right path', action: () => navigator.clipboard.writeText(v.right || '') },
        ]); } },
      h('span', { html: v === Home ? icon('home', 14) : icon(KIND[v.kind].icon, 14) }),
      h('span', { class: 't' }, v.title()),
      v.isDirty && v.isDirty() ? h('span', { class: 'dirty' }, '●') : null,
      v !== Home ? h('span', { class: 'x', onmousedown: (e) => { e.stopPropagation(); this.close(v); } }, '×') : null);
      this.bar.append(t);
    }
  },
};

// Base for compare views: paths, session, title.
class CompareView {
  constructor(kind, left, right) {
    this.kind = kind; this.left = left || ''; this.right = right || '';
    this.id = uid();
    this.el = h('div');
  }
  title() {
    if (!this.left && !this.right) return KIND[this.kind].title;
    return `${baseName(this.left) || '…'} <--> ${baseName(this.right) || '…'}`;
  }
  tooltip() { return `${KIND[this.kind].title}\n${this.left || '(none)'}\n${this.right || '(none)'}`; }
  // fromFolder: a file pair opened from a folder compare. It belongs to that folder's session, so it is not auto-saved
  // on its own - until the user points the tab at another file.
  touchSession() { if (!this.fromFolder) this.session = Sessions.touch(this.kind, this.left, this.right); Tabs.render(); }
  setPath(side, p) { this.fromFolder = false; this[side] = p; this.reload(); }
  setPaths(l, r) { this.fromFolder = false; this.left = l; this.right = r; this.reload(); }
  swap() { [this.left, this.right] = [this.right, this.left]; this.reload(); }
  async reload() { }
  updateTitle() { Tabs.render(); if (Tabs.active === this) rpc.call('setTitle', { title: this.title() + ' - CompareData' }).catch(() => { }); }
}

// ---------- home ----------
const Home = {
  kind: 'home',
  el: null, selected: null, filter: '', open: { saved: true, auto: true, g0: true },
  title: () => 'Home',
  left: null,
  init() {
    this.tree = h('div', { class: 'tree' });
    const search = h('input', { placeholder: 'Filter sessions', oninput: (e) => { this.filter = e.target.value.toLowerCase(); this.renderTree(); } });
    this.info = h('div', { class: 'sessinfo' });
    this.leftNote = h('div');
    const tiles = h('div', { class: 'tiles' });
    for (const k of ['folder', 'sync', 'text', 'merge', 'table', 'data', 'picture', 'hex']) {
      const t = h('div', { class: 'tile', title: `New ${KIND[k].title}`, onclick: () => App.newCompare(k), html: TILE_ICONS[k] }, h('span', null, KIND[k].title));
      Drops.add(t, (paths) => App.newCompare(k, paths[0], paths[1] || '', { base: paths[2] || '' }));
      tiles.append(t);
    }
    const main = h('div', { class: 'main' }, this.info, this.leftNote,
      h('div', { class: 'tiles-wrap' },
        h('div', { class: 'hint' }, 'Drag folders or files onto a session icon', h('br'), 'or click a session icon to begin:'),
        tiles,
        h('div', { class: 'hint', style: { fontSize: '12px', color: 'var(--dim)' } }, 'Drop two items anywhere on this page to compare them. In Explorer, right-click → "Select Left Side to Compare", then right-click another item → "Compare to …".')));
    this.el = h('div', null, h('div', { class: 'home' },
      h('div', { class: 'side' }, h('h3', null, 'Sessions'), this.tree, h('div', { class: 'bottom' }, search)),
      main));
    Drops.add(main, (paths) => App.openPaths(paths));
  },
  onShow() { this.refreshLeft(); },
  async refreshLeft() {
    try { this.menuState = await rpc.call('menu.state'); } catch { this.menuState = null; }
    const l = this.menuState && this.menuState.left;
    this.leftNote.innerHTML = '';
    if (l) {
      this.leftNote.append(h('div', { class: 'leftnote' },
        h('span', { html: icon(l.isDir ? 'folder' : 'file', 16) }),
        h('span', null, 'Left side selected: '), h('span', { class: 'p', title: l.path }, l.path),
        h('span', { style: { flex: 1 } }),
        h('button', { class: 'btn', onclick: async () => { const p = await rpc.call(l.isDir ? 'pickFolder' : 'pickFile', { initial: l.path }); if (p) { await rpc.call('left.clear'); App.openCompare(l.path, p); this.refreshLeft(); } } }, 'Compare to…'),
        h('button', { class: 'btn', onclick: async () => { await rpc.call('left.clear'); this.refreshLeft(); } }, 'Clear')));
    }
  },
  groups() {
    const now = new Date(); const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const f = this.filter;
    const match = (s) => !f || (s.name || '').toLowerCase().includes(f) || (s.left || '').toLowerCase().includes(f) || (s.right || '').toLowerCase().includes(f);
    const saved = Sessions.list.filter((s) => s.name && match(s)).sort((a, b) => a.name.localeCompare(b.name));
    const auto = Sessions.list.filter((s) => !s.name && match(s)).sort((a, b) => b.used - a.used);
    const buckets = new Map();
    for (const s of auto) {
      const days = Math.max(0, Math.ceil((day0 - s.used) / 86400000));
      const label = s.used >= day0 ? 'Today' : days <= 1 ? 'Yesterday' : days <= 6 ? `${days} days ago` : 'More than 6 days ago';
      if (!buckets.has(label)) buckets.set(label, []);
      buckets.get(label).push(s);
    }
    return { saved, buckets };
  },
  renderTree() {
    const t = this.tree; t.innerHTML = '';
    const { saved, buckets } = this.groups();
    const node = (depth, label, opts = {}) => {
      const n = h('div', { class: 'tnode' + (opts.sel ? ' sel' : ''), style: { paddingLeft: 6 + depth * 16 + 'px' }, title: opts.title || '' },
        h('span', { class: 'tw' }, opts.toggle == null ? '' : opts.toggle ? '▾' : '▸'),
        h('span', { html: opts.icon || icon('sessions', 15) }),
        h('span', { class: 'nm' }, label),
        opts.count != null ? h('span', { class: 'ct' }, opts.count) : null);
      if (opts.onclick) n.addEventListener('click', opts.onclick);
      if (opts.ondbl) n.addEventListener('dblclick', opts.ondbl);
      if (opts.onctx) n.addEventListener('contextmenu', (e) => { e.preventDefault(); opts.onctx(e); });
      t.append(n);
    };
    const sess = (s, depth) => node(depth, s.name || `${baseName(s.left) || '…'} <--> ${baseName(s.right) || '…'}`, {
      icon: icon(KIND[s.kind] ? KIND[s.kind].icon : 'file', 15), sel: this.selected === s.id, title: `${s.left}\n${s.right}`,
      onclick: () => { this.selected = s.id; this.renderTree(); this.renderInfo(); },
      ondbl: () => App.openSession(s),
      onctx: (e) => { this.selected = s.id; this.renderTree(); this.renderInfo(); ui.menu(e.clientX, e.clientY, [
        { label: 'Open', action: () => App.openSession(s) },
        { label: s.name ? 'Rename…' : 'Save as named session…', action: () => this.rename(s) },
        s.name ? { label: 'Move back to auto-saved', action: () => { delete s.name; Sessions.save(); this.render(); } } : null,
        '-', { label: 'Delete', action: () => this.del(s) }]); },
    });
    const tog = (k) => () => { this.open[k] = !this.open[k]; this.renderTree(); };
    node(0, 'New', { toggle: this.open.new, onclick: tog('new'), icon: icon('sessions', 15) });
    if (this.open.new) for (const k of Object.keys(KIND)) node(1, KIND[k].title, { icon: icon(KIND[k].icon, 15), onclick: () => App.newCompare(k) });
    if (saved.length) {
      node(0, 'Saved', { toggle: this.open.saved, onclick: tog('saved'), count: saved.length });
      if (this.open.saved) for (const s of saved) sess(s, 1);
    }
    // Right-click on "Auto-saved" or one of its date groups. Named sessions are never touched.
    const groupMenu = (e, label, list) => ui.menu(e.clientX, e.clientY, [
      { label: 'Clear Contents', icon: ICONS_MENU.del, disabled: !list.length, action: () => this.clearAuto(label, list) },
      '-',
      { label: 'Expand All', action: () => this.expandAuto(buckets, true) },
      { label: 'Collapse All', action: () => this.expandAuto(buckets, false) }]);
    node(0, 'Auto-saved', { toggle: this.open.auto, onclick: tog('auto'), onctx: (e) => groupMenu(e, 'Auto-saved', [...buckets.values()].flat()) });
    if (this.open.auto) {
      let gi = 0;
      for (const [label, list] of buckets) {
        const key = 'g' + gi++;
        const k2 = 'b:' + label;
        const isOpen = this.open[k2] ?? (key === 'g0' || !!this.filter);
        node(1, label, { toggle: isOpen, count: list.length, onclick: () => { this.open[k2] = !isOpen; this.renderTree(); }, onctx: (e) => groupMenu(e, label, list) });
        if (isOpen) for (const s of list) sess(s, 2);
      }
      if (!buckets.size) t.append(h('div', { style: { padding: '4px 40px', color: 'var(--dim)' } }, this.filter ? 'No matches' : 'Nothing yet'));
    }
  },
  renderInfo() {
    const s = Sessions.list.find((x) => x.id === this.selected);
    this.info.innerHTML = '';
    if (!s) { this.info.append(h('div', { style: { color: 'var(--dim)', paddingTop: '6px' } }, 'Pick a session on the left, or start a new compare below.')); return; }
    this.info.append(
      h('h2', null, h('span', { html: icon(KIND[s.kind].icon, 18) }), s.name || `${baseName(s.left)} <--> ${baseName(s.right)}`),
      h('div', { class: 'p' }, KIND[s.kind].title + ' · last used ' + fmtTime(s.used)),
      h('div', { class: 'p' }, s.left || '(no left side)'),
      h('div', { class: 'p' }, s.right || '(no right side)'),
      s.kind === 'merge' ? h('div', { class: 'p' }, 'Base: ' + (s.base || '(none)') + '\nOutput: ' + (s.out || '(none)')) : null,
      h('div', { class: 'acts' },
        h('button', { class: 'btn primary', onclick: () => App.openSession(s) }, 'Open'),
        h('button', { class: 'btn', onclick: () => this.rename(s) }, s.name ? 'Rename' : 'Save as…'),
        h('button', { class: 'btn', onclick: () => this.del(s) }, 'Delete')));
  },
  async rename(s) {
    const n = await ui.prompt(s.name ? 'Rename session' : 'Save session', 'Name', s.name || `${baseName(s.left)} <--> ${baseName(s.right)}`);
    if (n == null) return;
    if (n.trim()) s.name = n.trim(); else delete s.name;
    Sessions.save(); this.render();
  },
  expandAuto(buckets, on) {
    if (on) this.open.auto = true;
    for (const label of buckets.keys()) this.open['b:' + label] = on;
    this.renderTree();
  },
  async clearAuto(label, list) {
    const what = `${list.length} auto-saved session(s)${this.filter ? ' matching the search' : ''}`;
    if (!await ui.confirm('Clear Contents', `Remove ${what} from "${label}"? Saved (named) sessions and your files are not affected.`, 'Clear', { danger: true })) return;
    const ids = list.filter((s) => !s.name).map((s) => s.id);
    if (ids.includes(this.selected)) this.selected = null;
    Sessions.remove(...ids);
  },
  async del(s) { Sessions.remove(s.id); if (this.selected === s.id) this.selected = null; this.render(); },
  render() { if (!this.el) return; this.renderTree(); this.renderInfo(); },
};

// ---------- app ----------
const PDF_EXT_RE = /\.pdf$/i; // compared as extracted text (read-only)
const TABLE_EXT_RE = /\.(csv|tsv|tab|xlsx|xlsm)$/i;
// Archives open as folders (read-only). Office files are zips too, but compare as tables/text unless opened "as archive".
const ARCHIVE_EXT_RE = /\.(zip|7z|rar|tar|tgz|tbz2?|txz|tar\.(gz|bz2|xz)|jar|war|ear|apk|nupkg|vsix|whl|epub|aar)$/i;
const ZIPLIKE_EXT_RE = /\.(zip|jar|war|ear|apk|nupkg|vsix|whl|epub|aar|docx|docm|dotx|xlsx|xlsm|xltx|pptx|pptm|potx|odt|ods|odp|odg)$/i;
const ARCHIVE_PATH_RE = new RegExp(ZIPLIKE_EXT_RE.source.replace(/\$$/, '(?:[\\\\/]|$)'), 'i');   // a path that is, or lies inside, an archive
const IMAGE_EXT = /\.(png|jpe?g|jfif|gif|bmp|webp|ico|svg|avif|tiff?|heic|heif|jxr|wdp|dds|cur)$/i;
const App = {
  newCompare(kind, left = '', right = '', extra = null) {
    const v = new Views[kind](left, right, extra);
    v.fromFolder = !!(extra && extra.fromFolder) && KIND[kind].pick !== 'folder';
    Tabs.add(v);
    if (left || right || (extra && extra.base)) v.reload(); else v.focusPath && v.focusPath();
    return v;
  },
  async detect(left, right) {
    const info = await rpc.call('info', { paths: [left, right].filter(Boolean) });
    const L = left ? info[0] : null, R = right ? info[left ? 1 : 0] : null;
    const any = L || R;
    if (L && !L.exists && R && !R.exists) throw new Error('Neither path exists:\n' + left + '\n' + right);
    // File on one side and folder on the other: compare with the same-named file in the folder.
    if (L && R && L.exists && R.exists && L.isDir !== R.isDir) {
      if (L.isDir) left = joinPath(left, baseName(right)); else right = joinPath(right, baseName(left));
      return { kind: IMAGE_EXT.test(left) ? 'picture' : (TABLE_EXT_RE.test(left) || TABLE_EXT_RE.test(right)) ? 'table' : (L.binary || R.binary) ? 'hex' : 'text', left, right };
    }
    const dir = (L && L.exists && L.isDir) || (R && R.exists && R.isDir) || (!L?.exists && !R?.exists && any && any.isDir);
    if (dir) return { kind: 'folder', left, right };
    if (IMAGE_EXT.test(left || '') || IMAGE_EXT.test(right || '')) return { kind: 'picture', left, right };
    if (TABLE_EXT_RE.test(left || '') || TABLE_EXT_RE.test(right || '')) return { kind: 'table', left, right };
    if (PDF_EXT_RE.test(left || '') && PDF_EXT_RE.test(right || '')) return { kind: 'text', left, right };
    if ((L && L.binary) || (R && R.binary)) return { kind: 'hex', left, right };
    return { kind: 'text', left, right };
  },
  async openCompare(left, right, kind, fromFolder = false) {
    try {
      if (!kind) ({ kind, left, right } = await this.detect(left, right));
      // Reuse an open tab for the same compare.
      const k = (s) => (s || '').toLowerCase();
      const open = Tabs.list.find((v) => v.kind === kind && k(v.left) === k(left) && k(v.right) === k(right));
      if (open) { Tabs.activate(open); return open; }
      return this.newCompare(kind, left, right, { fromFolder });
    } catch (e) { ui.error(e); }
  },
  // Three-way merge: left and right changed base; the result goes to out.
  openMerge(left, right, base, out) {
    const k = (s) => (s || '').toLowerCase();
    const open = Tabs.list.find((v) => v.kind === 'merge' && k(v.left) === k(left) && k(v.right) === k(right) && k(v.base) === k(base));
    if (open) { Tabs.activate(open); return open; }
    return this.newCompare('merge', left, right, { base, out });
  },
  // git difftool / mergetool: the git process waits until this tab is closed (Tabs.close reports it).
  async openForGit(r) {
    const v = r.base != null ? this.openMerge(r.left, r.right, r.base, r.out) : await this.openCompare(r.left, r.right);
    if (!v) { rpc.call('wait.done', { id: r.wait, ok: false }).catch(() => { }); return; }
    if (v.waitId) rpc.call('wait.done', { id: v.waitId, ok: false }).catch(() => { });   // same compare asked for again
    v.waitId = r.wait; v.mergeMode = !!r.merge;
  },
  // Sessions saved before Table Compare existed remember 'text' for CSV files: open those as a table.
  sessionKind(kind, l, r) { return kind === 'text' && (TABLE_EXT_RE.test(l || '') || TABLE_EXT_RE.test(r || '')) ? 'table' : kind; },
  openSession(s) { if (s.kind === 'merge') return this.openMerge(s.left, s.right, s.base || '', s.out || ''); return this.openCompare(s.left, s.right, this.sessionKind(s.kind, s.left, s.right)); },
  openPaths(paths) {
    if (paths.length >= 2) this.openCompare(paths[0], paths[1]);
    else if (paths.length === 1) this.openCompare(paths[0], '');
  },
  dirtyViews() { return Tabs.list.filter((v) => v.isDirty && v.isDirty()); },
  async exit() {
    const d = this.dirtyViews();
    if (d.length && !await ui.confirm('Unsaved changes', `${d.length} file compare(s) have unsaved changes. Exit anyway?`, 'Exit without saving', { danger: true })) return;
    rpc.call('closeAnswer', { close: true });
  },
  options() { return Options.show(); },
  openWithItems(path, label) {
    return (Settings.v.openWith || []).filter((o) => o.cmd).map((o) => ({ label: `Open ${label ? label + ' ' : ''}with ${o.desc || o.cmd}`, disabled: !path, action: () => rpc.call('openWithCmd', { cmd: o.cmd, path }).catch(ui.error) }));
  },
  backupOpts(kind) {
    const v = Settings.v;
    const on = kind === 'copy' ? v.backupBeforeCopy : v.backupBeforeSave;
    return on ? { style: v.backupStyle, folder: v.backupFolder } : null;
  },
  shortcuts() {
    const rows = [['Ctrl+W', 'Close tab'], ['Ctrl+Tab / Ctrl+Shift+Tab', 'Next / previous tab'], ['F5', 'Refresh'], ['Ctrl+F5', 'Full refresh (also forgets expanded folders and selection)'], ['F8 or Ctrl+↓', 'Next difference'], ['Shift+F8 or Ctrl+↑', 'Previous difference'], ['F7', 'Text: Align With · Folder: Compare To'], ['F6', 'Folder: Align With'], ['Ctrl+R / Ctrl+L', 'Copy to right / left (section or selection)'], ['Click, Shift+click', 'Text: select lines (then Ctrl+C / X / V, Del, Ctrl+Shift+I / U)'],
      ['Ctrl+S', 'Save edited text'], ['Ctrl+Z', 'Undo text edit'], ['Ctrl+F / F3', 'Find in text'], ['Double-click a line', 'Edit that line'], ['Alt+→ / Alt+←', 'Copy current difference to right / left'],
      ['F9 / Shift+F9', 'Merge: next / previous unresolved conflict'], ['Alt+← / Alt+↓ / Alt+→', 'Merge: take left / base / right for the current section'],
      ['Enter', 'Folder compare: open the selected files'], ['Ctrl+wheel, +/−, 0', 'Picture compare: zoom, fit']];
    ui.alert('Keyboard shortcuts', h('table', { style: { borderSpacing: '14px 4px' } }, ...rows.map(([k, d]) => h('tr', null, h('td', { style: { color: 'var(--dim)', whiteSpace: 'nowrap' } }, k), h('td', null, d)))));
  },
};

// ---------- menubar ----------
function buildMenubar() {
  const menus = {
    Session: () => [
      ...Object.keys(KIND).map((k) => ({ label: 'New ' + KIND[k].title, icon: icon(KIND[k].icon, 16), action: () => App.newCompare(k) })),
      '-', { label: 'Home', icon: ICONS_MENU.home, action: () => Tabs.activate(Home) },
      { label: 'Close tab', icon: ICONS_MENU.closeTab, key: 'Ctrl+W', action: () => Tabs.close(Tabs.active) },
      '-', { label: 'Exit', icon: ICONS_MENU.exit, action: () => App.exit() }],
    Edit: () => (Tabs.active && Tabs.active.editMenu) ? Tabs.active.editMenu() : [{ label: 'Nothing to edit in this view', disabled: true }],
    Search: () => (Tabs.active && Tabs.active.searchMenu) ? Tabs.active.searchMenu() : [{ label: 'Nothing to search in this view', disabled: true }],
    View: () => [
      ...((Tabs.active && Tabs.active.viewMenu) ? [...Tabs.active.viewMenu(), '-'] : []),
      { label: 'Next tab', icon: ICONS_MENU.nextTab, key: 'Ctrl+Tab', action: () => Tabs.cycle(1) },
      { label: 'Previous tab', icon: ICONS_MENU.prevTab, key: 'Ctrl+Shift+Tab', action: () => Tabs.cycle(-1) },
      { label: 'Refresh', icon: ICONS_MENU.refresh, key: 'F5', action: () => Tabs.active.reload && Tabs.active.reload() }],
    Tools: () => [
      { label: 'Options…', icon: ICONS_MENU.options, action: () => App.options() },
      { label: 'Clear the selected left side', icon: ICONS_MENU.clearLeft, action: async () => { await rpc.call('left.clear'); Home.refreshLeft(); ui.toast('Left side cleared'); } }],
    Help: () => [
      { label: 'Keyboard shortcuts', icon: ICONS_MENU.keyboard, action: () => App.shortcuts() },
      { label: 'About CompareData', icon: ICONS_MENU.about, action: () => ui.alert('CompareData', 'Compare folders, text, pictures and binary files side by side.\nSettings and sessions: %AppData%\\CompareData') }],
  };
  const bar = $('#menubar');
  for (const [name, items] of Object.entries(menus)) {
    const m = h('div', null, name);
    m.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      const r = m.getBoundingClientRect();
      m.classList.add('open');
      const menu = ui.menu(r.left, r.bottom, items());
      const obs = new MutationObserver(() => { if (!menu.isConnected) { m.classList.remove('open'); obs.disconnect(); } });
      obs.observe(document.body, { childList: true });
    });
    bar.append(m);
  }
}

// ---------- keys ----------
document.addEventListener('keydown', (e) => {
  if ($('.modal-bg')) return;
  const v = Tabs.active;
  if (e.ctrlKey && e.key === 'Tab') { e.preventDefault(); Tabs.cycle(e.shiftKey ? -1 : 1); return; }
  if (e.ctrlKey && (e.key === 'w' || e.key === 'W' || e.key === 'F4')) { e.preventDefault(); Tabs.close(v); return; }
  // Ctrl+R is "Copy to Right" in Folder Compare; F5 refreshes everywhere.
  if (e.key === 'F5' && e.ctrlKey && v && v.fullRefresh) { e.preventDefault(); v.fullRefresh(); return; }
  if (e.key === 'F5' || (e.ctrlKey && (e.key === 'r' || e.key === 'R') && !(v && (v.kind === 'folder' || v.kind === 'sync' || v.kind === 'text')))) { e.preventDefault(); v.reload && v.reload(); return; }
  if (v && v.onKey) v.onKey(e);
});
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('input,textarea')) e.preventDefault(); });

// ---------- requests from the app (command line, Explorer menu) ----------
rpc.on('request', (r) => {
  if (!r) return;
  if (r.type === 'open' && r.wait) App.openForGit(r);
  else if (r.type === 'open' && r.base != null) App.openMerge(r.left, r.right, r.base, r.out || '');
  else if (r.type === 'open') App.openCompare(r.left, r.right);
  else if (r.type === 'left') { Home.refreshLeft(); ui.toast('Left side selected. Right-click another item → "Compare to …"'); }
});
rpc.on('closing', async () => {
  const d = App.dirtyViews();
  if (!d.length) { rpc.call('closeAnswer', { close: true }); return; }
  const ok = await ui.confirm('Unsaved changes', `${d.length} file compare(s) have unsaved changes. Close anyway?`, 'Close without saving', { danger: true });
  rpc.call('closeAnswer', { close: ok });
});

// ---------- start ----------
async function start() {
  buildMenubar();
  Tabs.init();
  await Settings.load();
  await Sessions.load();
  Home.init();
  Tabs.add(Home);
  Home.render();
  Home.refreshLeft();
  document.body.classList.toggle('small-buttons', Settings.v.largeButtons === false);
  if (Settings.v.restoreTabs) for (const t of Settings.v.lastTabs || []) if (Views[t.kind]) App.newCompare(App.sessionKind(t.kind, t.left, t.right), t.left, t.right, t);
  Tabs.started = true;
  rpc.call('ready').catch(() => { });
}
window.addEventListener('DOMContentLoaded', start);
