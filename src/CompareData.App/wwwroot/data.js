'use strict';
// Data Compare: structural compare of JSON, XML, YAML and Windows Registry (.reg) files.
// Each file is parsed into a tree, the trees are merged by key (object key order and formatting don't matter),
// and the result is shown as two aligned outlines. Read-only: to edit, use the Text button.
// The parsers (parseJson/parseXml/parseYaml/parseReg) and merge logic are plain functions so they can run under Node for tests.

const DATA_EXT = /\.(json|jsonc|json5|geojson|xml|config|csproj|vbproj|fsproj|props|targets|xaml|resx|svg|plist|xsd|xsl|xslt|nuspec|yaml|yml|reg)$/i;
const DATA_FORMATS = { auto: 'Auto', json: 'JSON', xml: 'XML', yaml: 'YAML', reg: 'Registry' };

// ---------- tree ----------
// o: { t:'o', m: Map(matchKey -> {k: shown key, n: node}) }, a: { t:'a', a:[node], x?: grouped XML elements }, v: { t:'v', ty, raw, v: shown text }
const dO = () => ({ t: 'o', m: new Map() });
const dA = () => ({ t: 'a', a: [] });
const dV = (ty, raw, shown) => ({ t: 'v', ty, raw, v: shown === undefined ? raw : shown });
const dPut = (o, k, n, mk) => o.m.set(mk === undefined ? k : mk, { k, n });

function fromJs(x) {
  if (x === null) return dV('null', 'null');
  if (Array.isArray(x)) { const a = dA(); for (const e of x) a.a.push(fromJs(e)); return a; }
  switch (typeof x) {
    case 'object': { const o = dO(); for (const k of Object.keys(x)) dPut(o, k, fromJs(x[k])); return o; }
    case 'string': return dV('s', x, JSON.stringify(x));
    case 'number': return dV('n', String(x));
    case 'boolean': return dV('b', String(x));
    default: return dV('s', String(x));
  }
}

// ---------- JSON (also tolerates comments and trailing commas) ----------
// Nodes carry ln / ln2 (first and last line, 0-based) so the view can mark differences in the source text.
function parseJson(text) {
  text = text.replace(/^\uFEFF/, '');
  let i = 0, line = 0; const n = text.length;
  const err = (m) => new Error(`Invalid JSON at line ${line + 1}: ${m}`);
  const ws = () => {
    for (; ;) {
      const c = text[i];
      if (c === '\n') { line++; i++; }
      else if (c === ' ' || c === '\t' || c === '\r') i++;
      else if (c === '/' && text[i + 1] === '/') { while (i < n && text[i] !== '\n') i++; }
      else if (c === '/' && text[i + 1] === '*') { const j = text.indexOf('*/', i + 2), e = j < 0 ? n : j + 2; for (let k = i; k < e; k++) if (text[k] === '\n') line++; i = e; }
      else break;
    }
  };
  const str = () => {
    let j = i + 1;
    while (j < n && text[j] !== '"') { if (text[j] === '\n') throw err('unterminated string'); j += text[j] === '\\' ? 2 : 1; }
    if (j >= n) throw err('unterminated string');
    const t = text.slice(i, j + 1); i = j + 1;
    try { return JSON.parse(t); } catch { throw err('bad string ' + t.slice(0, 20)); }
  };
  const val = () => {
    ws();
    const c = text[i], ln = line; let node;
    if (c === '{') {
      i++; node = dO(); ws();
      while (text[i] !== '}') {
        if (text[i] !== '"') throw err('expected a property name');
        const k = str(); ws();
        if (text[i] !== ':') throw err("expected ':'");
        i++;
        dPut(node, k, val()); ws();
        if (text[i] === ',') { i++; ws(); } else if (text[i] !== '}') throw err("expected ',' or '}'");
      }
      i++;
    } else if (c === '[') {
      i++; node = dA(); ws();
      while (text[i] !== ']') {
        if (i >= n) throw err("missing ']'");
        node.a.push(val()); ws();
        if (text[i] === ',') { i++; ws(); } else if (text[i] !== ']') throw err("expected ',' or ']'");
      }
      i++;
    } else if (c === '"') { const t = str(); node = dV('s', t, JSON.stringify(t)); }
    else {
      const m = /^(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|true|false|null)/.exec(text.slice(i, i + 40));
      if (!m) throw err(i >= n ? 'unexpected end' : 'unexpected "' + c + '"');
      i += m[0].length;
      node = m[0] === 'null' ? dV('null', 'null') : /^[tf]/.test(m[0]) ? dV('b', m[0]) : dV('n', String(Number(m[0])));
    }
    node.ln = ln; node.ln2 = line;
    return node;
  };
  const root = val(); ws();
  if (i < n) throw err('unexpected content after the value');
  return root;
}

// ---------- XML ----------
// Start/end lines of every element in document order (a light scan of the markup; the DOM has no positions).
function xmlLines(text) {
  const out = [], stack = [];
  let line = 0, i = 0; const n = text.length;
  const adv = (e) => { for (let k = i; k < e; k++) if (text.charCodeAt(k) === 10) line++; i = e; };
  const tag = /<(\/?)([^\s\/>!?]+)((?:"[^"]*"|'[^']*'|[^>"'])*)>/y;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;
    adv(lt);
    if (text.startsWith('<!--', i)) { const j = text.indexOf('-->', i); adv(j < 0 ? n : j + 3); continue; }
    if (text.startsWith('<![CDATA[', i)) { const j = text.indexOf(']]>', i); adv(j < 0 ? n : j + 3); continue; }
    if (text[i + 1] === '?' || text[i + 1] === '!') { const j = text.indexOf('>', i); adv(j < 0 ? n : j + 1); continue; }
    tag.lastIndex = i;
    const m = tag.exec(text);
    if (!m) { adv(i + 1); continue; }
    const start = line;
    if (m[1]) { const e = stack.pop(); if (e) e.ln2 = start; }
    else { const e = { ln: start, ln2: start }; out.push(e); if (!/\/\s*$/.test(m[3])) stack.push(e); }
    adv(i + m[0].length);
  }
  return out;
}
let xmlMeta = null;   // Map(element -> {ln, ln2}) while parsing
function xmlToNode(el) {
  const meta = xmlMeta && xmlMeta.get(el);
  const o = dO();
  for (const a of el.attributes) dPut(o, '@' + a.name, Object.assign(dV('s', a.value), meta ? { ln: meta.ln, ln2: meta.ln } : {}));
  let text = '';
  const groups = new Map();
  for (const c of el.childNodes) {
    if (c.nodeType === 3 || c.nodeType === 4) text += c.nodeValue;
    else if (c.nodeType === 1) { const g = groups.get(c.tagName); if (g) g.push(c); else groups.set(c.tagName, [c]); }
  }
  text = text.trim();
  const at = (n) => { if (meta) { n.ln = meta.ln; n.ln2 = meta.ln2; } return n; };
  if (!o.m.size && !groups.size) return at(dV('s', text));
  for (const [tag, els] of groups) {
    if (els.length === 1) dPut(o, tag, xmlToNode(els[0]));
    else { const a = dA(); a.x = true; for (const e of els) a.a.push(xmlToNode(e)); a.ln = a.a[0].ln; a.ln2 = a.a[a.a.length - 1].ln2; dPut(o, tag, a); }
  }
  if (text) dPut(o, '#text', at(dV('s', text)));
  return at(o);
}
function parseXml(text) {
  const doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ''), 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error('Invalid XML: ' + err.textContent.trim().split('\n')[0].slice(0, 200));
  const root = dO();
  const els = doc.getElementsByTagName('*'), lines = xmlLines(text);
  xmlMeta = els.length === lines.length ? new Map([...els].map((e, k) => [e, lines[k]])) : null;
  try { dPut(root, doc.documentElement.tagName, xmlToNode(doc.documentElement)); } finally { xmlMeta = null; }
  return root;
}

// ---------- Registry (.reg) ----------
function regString(s) { return s.replace(/\\(["\\])/g, '$1'); }
function parseReg(text) {
  text = text.replace(/^\uFEFF/, '');
  const root = dO();
  const lines = text.split(/\r\n|\r|\n/);
  let cur = null, chain = [];
  for (let i = 0; i < lines.length; i++) {
    const first = i;
    let ln = lines[i].trim();
    if (!ln || ln[0] === ';' || /^(Windows Registry Editor|REGEDIT)/i.test(ln)) continue;
    while (ln.endsWith('\\') && i + 1 < lines.length) ln = ln.slice(0, -1) + lines[++i].trim();
    const km = /^\[(-?)(.*)\]$/.exec(ln);
    if (km) {
      cur = root; chain = [];
      for (const part of km[2].split('\\')) {
        if (!part) continue;
        const mk = '1:' + part.toLowerCase();
        let e = cur.m.get(mk);
        if (!e) { e = { k: part + '\\', n: dO() }; e.n.ln = first; cur.m.set(mk, e); }
        cur = e.n; chain.push(cur);
      }
      for (const c of chain) c.ln2 = i;
      if (km[1]) dPut(cur, '(key deleted)', Object.assign(dV('x', '-'), { ln: first, ln2: first }), '0:\u0000');
      continue;
    }
    if (!cur) continue;
    let name, rest;
    if (ln[0] === '@') { name = ''; rest = ln.slice(1).replace(/^\s*=\s*/, ''); }
    else {
      const m = /^"((?:[^"\\]|\\.)*)"\s*=\s*(.*)$/.exec(ln);
      if (!m) continue;
      name = regString(m[1]); rest = m[2];
    }
    let n;
    const sm = /^"((?:[^"\\]|\\.)*)"$/.exec(rest);
    if (sm) { const s = regString(sm[1]); n = dV('s', s, '"' + s + '"'); }
    else if (rest === '-') n = dV('x', '-', '(delete value)');
    else { const hm = /^([a-z]+(?:\([0-9a-f]+\))?):\s*(.*)$/i.exec(rest); n = hm ? dV(hm[1].toLowerCase(), hm[2].replace(/\s+/g, '').toLowerCase(), hm[1].toLowerCase() + ':' + hm[2].replace(/\s+/g, '').toLowerCase()) : dV('x', rest); }
    n.ln = first; n.ln2 = i;
    for (const c of chain) c.ln2 = i;
    dPut(cur, name === '' ? '(Default)' : name, n, '0:' + name.toLowerCase());
  }
  return root;
}

// ---------- YAML (the commonly used subset) ----------
// Block mappings and sequences, flow [] {}, quoted/plain scalars, | and > block scalars, anchors/aliases/merge keys, multiple documents.
// Not supported: complex keys (? ), directives, tags beyond ignoring them.
function yamlScalar(t) {
  if (t === '' || t === '~' || /^(null|Null|NULL)$/.test(t)) return dV('null', 'null');
  if (/^(true|True|TRUE)$/.test(t)) return dV('b', 'true');
  if (/^(false|False|FALSE)$/.test(t)) return dV('b', 'false');
  if (/^[-+]?\d+$/.test(t)) { const n = +t; return dV('n', Number.isSafeInteger(n) ? String(n) : t.replace(/^\+/, '')); }
  if (/^0x[0-9a-fA-F]+$/.test(t)) return dV('n', String(parseInt(t, 16)));
  if (/^0o[0-7]+$/.test(t)) return dV('n', String(parseInt(t.slice(2), 8)));
  if (/^[-+]?(\.\d+|\d+(\.\d*)?)([eE][-+]?\d+)?$/.test(t)) return dV('n', String(+t));
  if (/^[-+]?\.(inf|Inf|INF)$/.test(t)) return dV('n', t[0] === '-' ? '-.inf' : '.inf');
  if (/^\.(nan|NaN|NAN)$/.test(t)) return dV('n', '.nan');
  return dV('s', t, JSON.stringify(t));
}
function yamlUnquote(t) {
  if (t[0] === "'") return t.slice(1, -1).replace(/''/g, "'");
  const E = { n: '\n', t: '\t', r: '\r', '0': '\0', '"': '"', '\\': '\\', '/': '/', ' ': ' ', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v' };
  return t.slice(1, -1).replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|(.))/gs, (_, x, u, c) => x ? String.fromCharCode(parseInt(x, 16)) : u ? String.fromCharCode(parseInt(u, 16)) : (E[c] ?? c));
}
const yamlStr = (s) => dV('s', s, JSON.stringify(s));
function yamlStripComment(s) {
  let sq = false, dq = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (dq) { if (c === '\\') i++; else if (c === '"') dq = false; }
    else if (sq) { if (c === "'") sq = false; }
    else if (c === '"' && (i === 0 || /[\s\[{,:]/.test(s[i - 1]))) dq = true;
    else if (c === "'" && (i === 0 || /[\s\[{,:]/.test(s[i - 1]))) sq = true;
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
}
function yamlClone(n) {
  if (n.t === 'v') return { ...n };
  if (n.t === 'a') { const a = dA(); a.a = n.a.map(yamlClone); return a; }
  const o = dO(); for (const [mk, e] of n.m) o.m.set(mk, { k: e.k, n: yamlClone(e.n) }); return o;
}

// Flow collections: [a, b, {c: d}]. Returns [node, nextIndex].
function yamlFlow(s, i, anchors) {
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const value = () => {
    ws();
    if (s[i] === '[') {
      i++; const a = dA();
      for (; ;) { ws(); if (i >= s.length) throw new Error('YAML: unterminated [ ]'); if (s[i] === ']') { i++; break; } a.a.push(value()); ws(); if (s[i] === ',') i++; }
      return a;
    }
    if (s[i] === '{') {
      i++; const o = dO();
      for (; ;) {
        ws(); if (i >= s.length) throw new Error('YAML: unterminated { }');
        if (s[i] === '}') { i++; break; }
        const k = flowKey(); ws();
        let v = dV('null', 'null');
        if (s[i] === ':') { i++; ws(); if (s[i] !== ',' && s[i] !== '}') v = value(); }
        dPut(o, k, v); ws(); if (s[i] === ',') i++;
      }
      return o;
    }
    if (s[i] === '"' || s[i] === "'") { const q = s[i]; let j = i + 1; while (j < s.length && s[j] !== q) j += (q === '"' && s[j] === '\\') ? 2 : (q === "'" && s[j] === "'" && s[j + 1] === "'") ? 2 : 1; const t = s.slice(i, j + 1); i = j + 1; return yamlStr(yamlUnquote(t)); }
    let j = i; while (j < s.length && !',]}'.includes(s[j]) && !(s[j] === ':' && (j + 1 >= s.length || /[\s,\]}]/.test(s[j + 1])))) j++;
    const t = s.slice(i, j).trim(); i = j;
    if (t[0] === '*' && anchors[t.slice(1)]) return yamlClone(anchors[t.slice(1)]);
    return yamlScalar(t);
  };
  const flowKey = () => {
    ws();
    if (s[i] === '"' || s[i] === "'") { const n = value(); return n.raw; }
    let j = i; while (j < s.length && !',}'.includes(s[j]) && !(s[j] === ':' && (j + 1 >= s.length || /[\s,}]/.test(s[j + 1])))) j++;
    const t = s.slice(i, j).trim(); i = j; return t;
  };
  const n = value();
  return [n, i];
}

function parseYamlDoc(src, anchors) {
  const L = src.map((o) => {
    const raw = o.t, t = raw.trim();
    const blank = t === '' || t[0] === '#';
    return { raw, no: o.no, blank, ind: raw.length - raw.trimStart().length, s: blank ? '' : yamlStripComment(raw.trim()) };
  });
  let i = 0;
  const skip = () => { while (i < L.length && L[i].blank) i++; };
  const lastNo = () => { let j = Math.min(i, L.length) - 1; while (j > 0 && L[j].blank) j--; return j < 0 ? 0 : L[j].no; };
  const bad = (m) => new Error(`YAML line ${i + 1}: ${m}`);

  // key: rest  ->  { key, rest } or null
  function entry(s) {
    if (s[0] === '"' || s[0] === "'") {
      const q = s[0]; let j = 1;
      while (j < s.length && s[j] !== q) j += (q === '"' && s[j] === '\\') ? 2 : (q === "'" && s[j] === "'" && s[j + 1] === "'") ? 2 : 1;
      const m = /^\s*:(\s+|$)/.exec(s.slice(j + 1));
      return m ? { key: yamlUnquote(s.slice(0, j + 1)), rest: s.slice(j + 1 + m[0].length).trim() } : null;
    }
    if (s[0] === '[' || s[0] === '{' || s[0] === '|' || s[0] === '>' || s[0] === '*' && !/:(\s|$)/.test(s)) return null;
    const m = /^(.*?)\s*:(\s+|$)/.exec(s);
    return m ? { key: m[1], rest: s.slice(m[0].length).trim() } : null;
  }

  function block(minInd) {
    skip();
    if (i >= L.length || L[i].ind < minInd) return dV('null', 'null');
    const ln = L[i], s = ln.s;
    if (s === '-' || s.startsWith('- ')) return seq(ln.ind);
    if (entry(s)) return map(ln.ind);
    i++;
    return inline(s, ln.ind - 1);
  }

  function seq(ind) {
    const a = dA();
    for (; ;) {
      skip();
      if (i >= L.length || L[i].ind !== ind || !(L[i].s === '-' || L[i].s.startsWith('- '))) break;
      const s = L[i].s, rest = s.slice(1).trimStart(), kl = L[i].no;
      const before = a.a.length;
      if (rest === '') { i++; a.a.push(block(ind + 1)); }
      else if (rest[0] === '-' && (rest === '-' || rest[1] === ' ') || entry(rest)) {
        // "- key: v" or "- - x": treat the rest of the line as a nested block at its own column.
        const off = s.length - rest.length;
        L[i] = { ...L[i], ind: ind + off, s: rest };
        a.a.push(block(ind + off));
      } else { i++; a.a.push(inline(rest, ind)); }
      const it = a.a[before]; it.ln = kl; it.ln2 = Math.max(kl, lastNo());
    }
    return a;
  }

  function map(ind) {
    const o = dO(), merges = [];
    for (; ;) {
      skip();
      if (i >= L.length || L[i].ind !== ind) break;
      const e = entry(L[i].s);
      if (!e) { if (L[i].ind === ind && o.m.size) throw bad('expected "key: value"'); break; }
      const kl = L[i].no;
      i++;
      let v;
      if (e.rest === '' || /^(&\S+|!\S*)(\s+(&\S+|!\S*))*$/.test(e.rest)) {
        const anc = /&(\S+)/.exec(e.rest);
        skip();
        if (i < L.length && L[i].ind > ind) v = block(ind + 1);
        else if (i < L.length && L[i].ind === ind && (L[i].s === '-' || L[i].s.startsWith('- '))) v = seq(ind);
        else v = dV('null', 'null');
        if (anc) anchors[anc[1]] = v;
      } else v = inline(e.rest, ind);
      v.ln = kl; v.ln2 = Math.max(kl, lastNo());
      if (e.key === '<<') merges.push(v); else dPut(o, e.key, v);
    }
    for (const mv of merges) for (const src of mv.t === 'a' ? mv.a : [mv]) if (src.t === 'o') for (const [mk, en] of src.m) if (!o.m.has(mk)) o.m.set(mk, { k: en.k, n: yamlClone(en.n) });
    return o;
  }

  // A value that starts on the current line (already consumed). parentInd: indent of the owning key/dash.
  function inline(s, parentInd) {
    let anchor = null;
    for (; ;) {
      const m = /^(?:&(\S+)|!\S*)\s*/.exec(s);
      if (!m || !m[0]) break;
      if (m[1]) anchor = m[1];
      s = s.slice(m[0].length);
    }
    let n;
    if (s === '' ) n = dV('null', 'null');
    else if (s[0] === '*') { const a = anchors[s.slice(1).trim()]; n = a ? yamlClone(a) : yamlStr(s); }
    else if (s[0] === '|' || s[0] === '>') n = blockScalar(s, parentInd);
    else if (s[0] === '[' || s[0] === '{') {
      // May continue on the following lines until the brackets balance.
      let text = s;
      const depth = (t) => { let d = 0, q = null; for (let k = 0; k < t.length; k++) { const c = t[k]; if (q) { if (c === '\\' && q === '"') k++; else if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '[' || c === '{') d++; else if (c === ']' || c === '}') d--; } return d; };
      while (depth(text) > 0 && i < L.length) { text += ' ' + (L[i].blank ? '' : L[i].s); i++; }
      n = yamlFlow(text, 0, anchors)[0];
    }
    else if (s[0] === '"' || s[0] === "'") {
      let text = s;
      const q = s[0];
      const closed = (t) => { let j = 1; while (j < t.length) { if (t[j] === '\\' && q === '"') j += 2; else if (t[j] === q) { if (q === "'" && t[j + 1] === "'") j += 2; else return j; } else j++; } return -1; };
      while (closed(text) < 0 && i < L.length) { text += ' ' + L[i].raw.trim(); i++; }
      const end = closed(text);
      n = yamlStr(yamlUnquote(end < 0 ? text + q : text.slice(0, end + 1)));
    } else {
      // Plain scalar; continuation lines are indented deeper than the parent.
      let text = s;
      while (i < L.length && !L[i].blank && L[i].ind > parentInd && !entry(L[i].s) && !(L[i].s.startsWith('- '))) { text += ' ' + L[i].s; i++; }
      n = yamlScalar(text);
    }
    if (anchor) anchors[anchor] = n;
    return n;
  }

  function blockScalar(head, parentInd) {
    const m = /^([|>])([+-]?)(\d?)([+-]?)/.exec(head);
    const folded = m[1] === '>', chomp = m[2] || m[4], explicit = m[3] ? +m[3] : 0;
    const body = [];
    let blockInd = explicit ? Math.max(parentInd, 0) + explicit : -1;
    while (i < L.length) {
      const ln = L[i];
      if (ln.raw.trim() === '') { body.push(''); i++; continue; }
      if (blockInd < 0) { if (ln.ind <= parentInd) break; blockInd = ln.ind; }
      if (ln.ind < blockInd) break;
      body.push(ln.raw.slice(blockInd)); i++;
    }
    let trail = 0; while (body.length && body[body.length - 1] === '') { body.pop(); trail++; }
    let text;
    if (!folded) text = body.join('\n');
    else {
      text = '';
      for (let k = 0; k < body.length; k++) {
        const cur = body[k];
        if (k > 0) { const prev = body[k - 1]; text += (cur === '' || prev === '' || /^\s/.test(cur) || /^\s/.test(prev)) ? '\n' : ' '; if (prev === '' && cur !== '') text = text.slice(0, -1); }
        text += cur;
      }
    }
    if (body.length) text += chomp === '-' ? '' : chomp === '+' ? '\n'.repeat(trail + 1) : '\n';
    return yamlStr(text);
  }

  const n = block(0);
  skip();
  if (i < L.length) throw bad('unexpected content');
  return n;
}
function parseYaml(text) {
  const docs = []; let cur = [];
  const real = (c) => c.some((x) => x.t.trim() && x.t.trim()[0] !== '#');
  const all = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  for (let no = 0; no < all.length; no++) {
    const ln = all[no];
    if (/^---(\s|$)/.test(ln)) { if (real(cur)) docs.push(cur); cur = []; const rest = ln.slice(3).trim(); if (rest && rest[0] !== '#') cur.push({ t: rest, no }); continue; }
    if (/^\.\.\.\s*$/.test(ln)) { docs.push(cur); cur = []; continue; }
    if (/^%/.test(ln) && !cur.length) continue;
    cur.push({ t: ln, no });
  }
  if (real(cur)) docs.push(cur);
  const anchors = {};
  const nodes = docs.map((d) => parseYamlDoc(d, anchors));
  if (!nodes.length) return dV('null', 'null');
  if (nodes.length === 1) return nodes[0];
  const a = dA(); a.a = nodes; return a;
}

function detectFormat(path, text) {
  const ext = (/\.([^.\\/]+)$/.exec(path || '') || [])[1];
  const e = (ext || '').toLowerCase();
  if (/^(json|jsonc|json5|geojson)$/.test(e)) return 'json';
  if (/^(yaml|yml)$/.test(e)) return 'yaml';
  if (e === 'reg') return 'reg';
  if (DATA_EXT.test(path || '')) return 'xml';
  const t = text.replace(/^\uFEFF/, '').trimStart();
  if (/^(Windows Registry Editor|REGEDIT)/i.test(t)) return 'reg';
  if (t[0] === '{' || t[0] === '[') return 'json';
  if (t[0] === '<') return 'xml';
  return 'yaml';
}
const DATA_PARSERS = { json: parseJson, xml: parseXml, yaml: parseYaml, reg: parseReg };

// ---------- merge ----------
// opts: { ws, ci, arr } (ignore whitespace, ignore case, ignore array order).
// Produces rows [{ depth, key, l, r, st, kids, id, leaf }] where l/r are { k: 'o'|'a'|'v', v, n } or null,
// st is '=' same, '!' changed, '<' left only, '>' right only. sub: some descendant differs.
function dataKey(n, opts) {
  if (n.ty === 's' || n.ty === 'x') {
    let s = n.raw;
    if (opts.ws) s = s.trim().replace(/\s+/g, ' ');
    if (opts.ci) s = s.toLowerCase();
    return n.ty + '\u0001' + s;
  }
  return n.ty + '\u0001' + n.raw;
}
function dataCanon(n, opts) {
  if (n.t === 'v') return dataKey(n, opts);
  if (n.t === 'a') {
    const parts = n.a.map((e) => dataCanon(e, opts));
    if (opts.arr) parts.sort();
    return '[' + parts.join('\u0002') + ']';
  }
  return '{' + [...n.m].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(([mk, e]) => mk + '\u0003' + dataCanon(e.n, opts)).join('\u0002') + '}';
}
const ID_KEYS = ['id', 'name', 'key', '@id', '@name', '@key', 'Id', 'Name', 'Key', '@Id', '@Name', '@Key'];
function dataIdent(n) {
  if (n.t !== 'o') return null;
  for (const k of ID_KEYS) { const e = n.m.get(k); if (e && e.n.t === 'v') return k + '=' + e.n.raw; }
  return null;
}
// Pair up the elements of two arrays. [{a, b, label}]
function pairArrays(A, B, opts) {
  const out = [];
  if (!opts.arr) {
    for (let i = 0; i < Math.max(A.length, B.length); i++) out.push({ a: A[i], b: B[i], label: `[${i}]` });
    return out;
  }
  const idA = A.map(dataIdent), idB = B.map(dataIdent);
  const keyed = A.length && B.length && idA.every(Boolean) && idB.every(Boolean) && new Set(idA).size === A.length && new Set(idB).size === B.length;
  if (keyed) {
    const bi = new Map(idB.map((k, i) => [k, i])), used = new Set();
    A.forEach((a, i) => { const j = bi.get(idA[i]); if (j !== undefined) used.add(j); out.push({ a, b: j === undefined ? undefined : B[j], label: `[${idA[i]}]` }); });
    B.forEach((b, j) => { if (!used.has(j)) out.push({ a: undefined, b, label: `[${idB[j]}]` }); });
    return out;
  }
  const cb = B.map((b) => dataCanon(b, opts)), pool = new Map();
  cb.forEach((c, j) => { const q = pool.get(c); if (q) q.push(j); else pool.set(c, [j]); });
  const usedB = new Set(), matchA = new Array(A.length).fill(-1);
  A.forEach((a, i) => { const q = pool.get(dataCanon(a, opts)); if (q && q.length) { const j = q.shift(); matchA[i] = j; usedB.add(j); } });
  const restB = []; B.forEach((_, j) => { if (!usedB.has(j)) restB.push(j); });
  let ri = 0;
  A.forEach((a, i) => {
    if (matchA[i] >= 0) { out.push({ a, b: B[matchA[i]], label: `[${i}]` }); return; }
    const j = ri < restB.length ? restB[ri++] : -1;
    out.push({ a, b: j >= 0 ? B[j] : undefined, label: `[${i}]` });
  });
  while (ri < restB.length) { const j = restB[ri++]; out.push({ a: undefined, b: B[j], label: `[${j}]` }); }
  return out;
}

const dataSide = (n) => n.t === 'v' ? { k: 'v', v: n.v, n } : { k: n.t, v: n.t === 'o' ? `{${n.m.size}}` : `[${n.a.length}]`, n };

function mergeTrees(a, b, opts, rootKey) {
  const out = [];
  const cmpKeys = (x, y) => x < y ? -1 : x > y ? 1 : 0;
  // Returns true when this subtree has any difference.
  function walk(key, a, b, depth, id) {
    if (a && b) {
      // XML siblings: one element on one side, several on the other.
      if (a.t === 'a' && a.x && b.t !== 'a') { b = Object.assign(dA(), { x: true, a: [b] }); }
      else if (b.t === 'a' && b.x && a.t !== 'a') { a = Object.assign(dA(), { x: true, a: [a] }); }
    }
    if (a && b && a.t === b.t) {
      const row = { depth, key, l: dataSide(a), r: dataSide(b), st: '=', kids: a.t !== 'v', id, leaf: a.t === 'v', sub: false };
      out.push(row);
      if (a.t === 'v') { if (dataKey(a, opts) !== dataKey(b, opts)) row.st = '!'; return row.st !== '='; }
      let any = false;
      if (a.t === 'o') {
        const keys = new Set([...a.m.keys(), ...b.m.keys()]);
        for (const mk of [...keys].sort(cmpKeys)) {
          const ea = a.m.get(mk), eb = b.m.get(mk);
          if (walk((ea || eb).k, ea && ea.n, eb && eb.n, depth + 1, id + '\u0000' + mk)) any = true;
        }
      } else {
        for (const p of pairArrays(a.a, b.a, opts)) if (walk(p.label, p.a, p.b, depth + 1, id + '\u0000' + p.label)) any = true;
      }
      row.sub = any;
      return any;
    }
    if (a && b) { // different kinds: show both summaries, don't descend
      out.push({ depth, key, l: dataSide(a), r: dataSide(b), st: '!', kids: false, id, leaf: true, sub: false });
      return true;
    }
    one(a ? 'l' : 'r', key, a || b, depth, id);
    return true;
  }
  function one(side, key, n, depth, id) {
    const s = dataSide(n);
    const empty = n.t === 'o' ? !n.m.size : n.t === 'a' ? !n.a.length : false;
    const row = { depth, key, l: side === 'l' ? s : null, r: side === 'r' ? s : null, st: side === 'l' ? '<' : '>', kids: n.t !== 'v' && !empty, id, leaf: n.t === 'v' || empty, sub: false };
    out.push(row);
    if (n.t === 'o') for (const mk of [...n.m.keys()].sort(cmpKeys)) { const e = n.m.get(mk); one(side, e.k, e.n, depth + 1, id + '\u0000' + mk); }
    else if (n.t === 'a') n.a.forEach((e, i) => one(side, `[${i}]`, e, depth + 1, id + '\u0000[' + i + ']'));
  }
  if (a && b) walk(rootKey || '', a, b, 0, '');
  else if (a || b) one(a ? 'l' : 'r', rootKey || '', a || b, 0, '');
  return out;
}

if (typeof module !== 'undefined') module.exports = { parseJson, parseXml, parseYaml, parseReg, mergeTrees, detectFormat };

// ---------- view ----------
// Two editable text boxes. Lines that differ (structurally, so key order and formatting don't matter) are tinted
// behind the text: red = changed, blue = only on this side. Edits re-run the comparison; Ctrl+S saves a side that has a file.
const DA_LH = 18, DA_PAD = 4;   // line height and top padding of the text boxes (must match .da-ta in app.css)
if (typeof Views !== 'undefined') Views.data = class DataView extends CompareView {
  constructor(left, right) {
    super('data', left, right);
    this.S = { left: this.emptySide(), right: this.emptySide() };
    this.format = 'auto';
    this.ignoreWhitespace = Settings.v.ignoreWhitespace;
    this.ignoreCase = Settings.v.ignoreCase;
    this.ignoreArrayOrder = false;
    this.txt = { left: '', right: '' };        // text of each side: the file's contents, or what was typed/pasted
    this.typed = { left: false, right: false };   // true when the text no longer comes from a file (or never did)
    this.marks = { left: new Map(), right: new Map() };   // line -> 'd' changed | 'o' only here
    this.words = { left: new Map(), right: new Map() };   // line -> [[from, to]] changed characters inside a changed line
    this.sections = []; this.cur = -1;
    this.build();
  }

  emptySide() { return { tree: null, meta: null, err: null, fmt: '', dirty: false }; }

  build() {
    const tb = h('div', { class: 'toolbar' });
    this.btn = {};
    const add = (k, ic, label, fn, title) => { const b = toolbarButton(ic, label, fn, title); this.btn[k] = b; tb.append(b); return b; };
    add('home', 'home', 'Home', () => Tabs.activate(Home));
    tb.append(toolbarSep());
    add('ws', 'ws', 'Whitespace', () => { this.ignoreWhitespace = !this.ignoreWhitespace; this.recompute(); }, 'Ignore whitespace differences in text values');
    add('case', 'case', 'Case', () => { this.ignoreCase = !this.ignoreCase; this.recompute(); }, 'Ignore case in text values');
    add('arr', 'sync', 'Array Order', () => { this.ignoreArrayOrder = !this.ignoreArrayOrder; this.recompute(); }, 'Ignore the order of list items (matches by id/name/key, then by content)');
    tb.append(toolbarSep());
    add('next', 'next', 'Next Diff', () => this.jump(1), 'F8');
    add('prev', 'prev', 'Prev Diff', () => this.jump(-1), 'F7');
    tb.append(toolbarSep());
    add('save', 'save', 'Save', () => this.save(), 'Save edited files (Ctrl+S)');
    add('swap', 'swap', 'Swap', () => this.swap());
    add('reload', 'refresh', 'Reload', () => this.reload(), 'Reload both files (F5)');
    add('clear', 'del', 'Clear', () => this.clearAll(), 'Clear both sides (paths and text)');
    add('text', 'textv', 'Text', () => App.openCompare(this.left, this.right, 'text', this.fromFolder), 'Open as Text Compare');
    tb.append(toolbarSep());
    this.fmtSel = h('select', { title: 'File format', onchange: (e) => { this.format = e.target.value; this.reparse(); } },
      ...Object.entries(DATA_FORMATS).map(([k, v]) => h('option', { value: k }, v)));
    tb.append(h('div', { class: 'tbfield' }, 'Format ', this.fmtSel));

    this.pl = makePathBar(this, 'left', 'file');
    this.pr = makePathBar(this, 'right', 'file');
    this.banner = h('div', { class: 'tb-banner', style: { display: 'none' } });

    const mk = (side) => {
      const inner = h('div', { class: 'da-inner' }), words = h('div', { class: 'da-inner' });
      const layer = h('div', { class: 'da-layer' }, inner, words);
      const ta = h('textarea', { class: 'da-ta', spellcheck: 'false', wrap: 'off', placeholder: 'Paste or type JSON, XML, YAML or .reg text here, or open a file above',
        oninput: () => this.edited(side),
        onscroll: () => { inner.style.transform = `translateY(${-ta.scrollTop}px)`; words.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`; },
        onkeydown: (e) => {
          if (e.ctrlKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); this.save(); }
          else if (e.key === 'F8' || e.key === 'F7') { e.preventDefault(); this.jump(e.key === 'F8' ? 1 : -1); }
        } });
      return { ta, inner, words, wrap: h('div', { class: 'tb-side' }, h('div', { class: 'da-box' }, layer, ta)) };
    };
    this.P = { l: mk('left'), r: mk('right') };

    this.status = h('div', { class: 'statusbar' });
    this.el.append(tb, h('div', { class: 'paths' }, this.pl.el, this.pr.el), this.banner,
      h('div', { class: 'tb-body' }, this.P.l.wrap, this.P.r.wrap), this.status);
    this.updateButtons();
  }

  focusPath() { setTimeout(() => this.P.l.ta.focus(), 0); }
  ta(side) { return side === 'left' ? this.P.l.ta : this.P.r.ta; }
  isDirty() { return this.S.left.dirty || this.S.right.dirty; }

  updateButtons() {
    this.btn.ws.classList.toggle('on', this.ignoreWhitespace);
    this.btn.case.classList.toggle('on', this.ignoreCase);
    this.btn.arr.classList.toggle('on', this.ignoreArrayOrder);
    this.btn.save.classList.toggle('disabled', !this.isDirty());
    this.btn.text.classList.toggle('disabled', !this.left && !this.right);
    this.fmtSel.value = this.format;
    this.pl.setDirty(this.S.left.dirty);
    this.pr.setDirty(this.S.right.dirty);
  }

  // The user typed, pasted or deleted in a text box.
  edited(side) {
    this.txt[side] = this.ta(side).value;
    if (this[side]) this.S[side].dirty = true; else this.typed[side] = true;
    clearTimeout(this._pt);
    this._pt = setTimeout(() => this.reparse(), 150);
  }

  async reload() {
    if (this.isDirty() && !await ui.confirm('Unsaved changes', 'Reload and discard your changes?', 'Reload', { danger: true })) return;
    this.pl.set(this.left); this.pr.set(this.right);
    this.updateTitle();
    await Promise.all([this.loadSide('left'), this.loadSide('right')]);
    if (this.left || this.right) this.touchSession();
    this.setBoxes();
    this.reparse(true);
  }

  // A side with a file loads it (replacing typed text); a side with no file keeps what was typed.
  async loadSide(side) {
    const p = this[side];
    const S = this.S[side] = this.emptySide();
    if (!p) return;
    this.typed[side] = false;
    try {
      const r = await rpc.call('text.read', { path: p });
      S.meta = r; this.txt[side] = r.text;
    } catch (e) { S.err = e.message; this.txt[side] = ''; }
  }

  setBoxes() { for (const side of ['left', 'right']) { const t = this.ta(side); if (t.value !== this.txt[side]) t.value = this.txt[side]; } }

  parseSide(side) {
    const S = this.S[side], text = this.txt[side];
    const keepErr = S.err && S.meta === null && this[side] && !text;   // file failed to load: keep that message
    if (!keepErr) S.err = null;
    S.tree = null;
    if (!text.trim()) return;
    try { S.fmt = this.format === 'auto' ? detectFormat(this[side], text) : this.format; S.tree = DATA_PARSERS[S.fmt](text); }
    catch (e) { S.err = e.message; }
  }

  infoBars() {
    for (const side of ['left', 'right']) {
      const S = this.S[side], bar = side === 'left' ? this.pl : this.pr;
      if (S.err) bar.setInfo([S.err.split('\n')[0]]);
      else if (this.typed[side]) bar.setInfo(['typed text', S.tree ? DATA_FORMATS[S.fmt] : '']);
      else if (S.meta) bar.setInfo([fmtTime(S.meta.mtime), fmtSize(S.meta.size) + ' bytes', DATA_FORMATS[S.fmt] || S.fmt, (S.meta.encoding || '').toUpperCase() + (S.meta.bom ? ' BOM' : '')]);
      else bar.setInfo([]);
    }
  }

  reparse(first) {
    this.parseSide('left'); this.parseSide('right');
    this.infoBars();
    this.recompute(first);
  }

  recompute(first) {
    const A = this.S.left.tree, B = this.S.right.tree;
    const rows = (A || B) ? mergeTrees(A, B, { ws: this.ignoreWhitespace, ci: this.ignoreCase, arr: this.ignoreArrayOrder }) : [];
    this.marks = { left: new Map(), right: new Map() };
    const mark = (side, n, kind, whole) => {
      if (!n || n.ln === undefined) return;
      const m = this.marks[side], end = whole ? (n.ln2 ?? n.ln) : (n.t === 'v' ? (n.ln2 ?? n.ln) : n.ln);
      for (let k = n.ln; k <= end; k++) if (m.get(k) !== 'd') m.set(k, kind);
    };
    this.words = { left: new Map(), right: new Map() };
    const lines = { left: this.txt.left.split('\n'), right: this.txt.right.split('\n') };
    const wordDiff = (a, b) => {
      // Compare the lines without indentation and trailing comma; ranges are given in the original line's columns.
      const trim = (t) => { t = t.replace(/\r$/, ''); const lead = t.length - t.trimStart().length; return { t: t.trim().replace(/,$/, ''), lead }; };
      const x = trim(a.text), y = trim(b.text);
      if (!x.t || !y.t || x.t === y.t) return;
      const w = Diff.diffWords(x.t, y.t, { ignoreWhitespace: this.ignoreWhitespace, ignoreCase: this.ignoreCase });
      // A single changed word on each side: narrow it to the characters that really differ (Patel -> Patel1 marks only the 1).
      if (w.l.length === 1 && w.r.length === 1) {
        const [lf, lt] = w.l[0], [rf, rt] = w.r[0];
        const sa = x.t.slice(lf, lt), sb = y.t.slice(rf, rt);
        let p = 0; while (p < sa.length && p < sb.length && sa[p] === sb[p]) p++;
        let q = 0; while (q < sa.length - p && q < sb.length - p && sa[sa.length - 1 - q] === sb[sb.length - 1 - q]) q++;
        w.l[0] = [lf + p, lt - q]; w.r[0] = [rf + p, rt - q];
      }
      const put = (side, line, rs, lead) => { if (rs.length) this.words[side].set(line, rs.map(([f, t]) => [f + lead, t + lead])); };
      put('left', a.line, w.l, x.lead); put('right', b.line, w.r, y.lead);
    };
    let nd = 0, nl = 0, nr = 0, same = 0;
    const secs = []; let prevEq = true;
    for (const it of rows) {
      if (it.leaf) { if (it.st === '=') same++; else if (it.st === '<') nl++; else if (it.st === '>') nr++; else nd++; }
      if (it.st === '=') { prevEq = true; continue; }
      if (it.st === '!') {
        mark('left', it.l.n, 'd', true); mark('right', it.r.n, 'd', true);
        const a = it.l.n, b = it.r.n;
        if (a.t === 'v' && b.t === 'v' && a.ln !== undefined && b.ln !== undefined && a.ln === a.ln2 && b.ln === b.ln2)
          wordDiff({ line: a.ln, text: lines.left[a.ln] || '' }, { line: b.ln, text: lines.right[b.ln] || '' });
      }
      else if (it.st === '<') mark('left', it.l.n, 'o', true);
      else mark('right', it.r.n, 'o', true);
      if (prevEq) secs.push({ l: it.l && it.l.n.ln, r: it.r && it.r.n.ln });
      prevEq = false;
    }
    // Navigate in file order (the merge walks keys in sorted order).
    const pos = (x) => x.l ?? x.r ?? 0;
    this.sections = secs.filter((x) => x.l !== undefined || x.r !== undefined).sort((a, b) => pos(a) - pos(b));
    this.stats = { nd, nl, nr, same, both: !!(A && B) };
    this.cur = -1;
    this.paint();
    this.updateButtons();
    this.showBanner();
    this.renderStatus();
    if (first && Settings.v.firstDiffOnLoad && this.sections.length) this.jump(1);
  }

  showBanner() {
    const msgs = [];
    for (const s of ['left', 'right']) if (this.S[s].err) msgs.push(`${s}: ${this.S[s].err}`);
    this.banner.style.display = msgs.length ? '' : 'none';
    this.banner.textContent = msgs.join('  ');
  }

  // Draw the line tints behind each text box.
  paint() {
    for (const [k, side] of [['l', 'left'], ['r', 'right']]) {
      const inner = this.P[k].inner;
      inner.innerHTML = '';
      const cur = this.sections[this.cur];
      const curLine = cur ? (side === 'left' ? cur.l : cur.r) : undefined;
      for (const [line, kind] of this.marks[side]) inner.append(h('div', { class: 'da-hl ' + kind, style: { top: (DA_PAD + line * DA_LH) + 'px' } }));
      if (curLine !== undefined) inner.append(h('div', { class: 'da-cur', style: { top: (DA_PAD + curLine * DA_LH) + 'px' } }));
      inner.style.transform = `translateY(${-this.P[k].ta.scrollTop}px)`;
      const wd = this.P[k].words, ta = this.P[k].ta;
      wd.innerHTML = '';
      const cw = this.charWidth(ta), text = this.txt[side].split('\n');
      const col = (line, idx) => { let c = 0; const t = line || ''; for (let q = 0; q < idx; q++) c += t[q] === '\t' ? 2 - (c % 2) : 1; return c; };
      for (const [line, ranges] of this.words[side]) for (const [f, t] of ranges) {
        const c0 = col(text[line], f), c1 = col(text[line], t);
        wd.append(h('div', { class: 'da-wd', style: { top: (DA_PAD + line * DA_LH) + 'px', left: (8 + c0 * cw) + 'px', width: Math.max(2, (c1 - c0) * cw) + 'px' } }));
      }
      wd.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
    }
  }

  charWidth(ta) {
    const c = this._cv || (this._cv = document.createElement('canvas').getContext('2d'));
    c.font = getComputedStyle(ta).font;
    return c.measureText('MMMMMMMMMM').width / 10;
  }

  renderStatus() {
    const st = this.stats; this.status.innerHTML = '';
    if (!st) return;
    const diffs = st.nd + st.nl + st.nr;
    this.status.append(
      h('span', { class: diffs ? 'red' : '' }, !st.both ? 'Enter data on both sides' : diffs ? `${diffs.toLocaleString()} difference(s)` : '✓ Contents are structurally identical'),
      h('span', null, `${st.nd.toLocaleString()} changed · ${st.nl.toLocaleString()} left only · ${st.nr.toLocaleString()} right only · ${st.same.toLocaleString()} same`),
      h('span', null, `${this.sections.length.toLocaleString()} section(s)`));
  }

  jump(d) {
    if (!this.sections.length) { ui.toast('No differences'); return; }
    let i = this.cur + d;
    if (i < 0 || i >= this.sections.length) {
      if (this.cur >= 0 && !Settings.v.wrapDiffs) { ui.toast(d > 0 ? 'No more differences below' : 'No more differences above'); return; }
      i = d > 0 ? 0 : this.sections.length - 1;
    }
    this.cur = i;
    const sec = this.sections[i];
    for (const [side, line] of [['left', sec.l], ['right', sec.r]]) {
      if (line === undefined) continue;
      const t = this.ta(side);
      t.scrollTop = Math.max(0, (line - 4) * DA_LH);
    }
    this.paint();
  }

  async save() {
    for (const side of ['left', 'right']) {
      const S = this.S[side];
      if (!S.dirty || !this[side]) continue;
      const m = S.meta || { encoding: 'utf-8', bom: false, eol: 'PC' };
      try {
        const r = await rpc.call('text.save', { path: this[side], text: this.txt[side], encoding: m.encoding, bom: m.bom, eol: m.eol, backup: App.backupOpts('save') });
        S.dirty = false; S.meta = { ...m, size: r.size, mtime: r.mtime };
        ui.toast('Saved ' + baseName(this[side]));
      } catch (e) { ui.error(e); }
    }
    this.infoBars(); this.updateButtons(); Tabs.render();
  }

  async setPath(side, p) {
    if (this.S[side].dirty && !await ui.confirm('Unsaved changes', `Discard your changes to ${baseName(this[side])}?`, 'Discard', { danger: true })) { (side === 'left' ? this.pl : this.pr).set(this[side]); return; }
    super.setPath(side, p);
  }

  swap() {
    [this.left, this.right] = [this.right, this.left];
    [this.txt.left, this.txt.right] = [this.txt.right, this.txt.left];
    [this.typed.left, this.typed.right] = [this.typed.right, this.typed.left];
    [this.S.left, this.S.right] = [this.S.right, this.S.left];
    this.pl.set(this.left); this.pr.set(this.right); this.updateTitle();
    this.setBoxes(); this.infoBars(); this.recompute();
  }

  // Empty both sides: paths, text and results.
  clearAll() {
    clearTimeout(this._pt);
    this.left = ''; this.right = '';
    this.txt = { left: '', right: '' }; this.typed = { left: false, right: false };
    this.S = { left: this.emptySide(), right: this.emptySide() };
    this.pl.set(''); this.pr.set(''); this.updateTitle();
    this.setBoxes(); this.infoBars(); this.recompute();
    this.P.l.ta.focus();
  }

  onKey(e) {
    if (e.key === 'F8') { e.preventDefault(); this.jump(1); return; }
    if (e.key === 'F7') { e.preventDefault(); this.jump(-1); return; }
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.ctrlKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); this.save(); }
    if (e.key === 'Escape' && Settings.v.escCloses) Tabs.close(this);
  }
  onShow() { setTimeout(() => this.paint(), 0); }
};
