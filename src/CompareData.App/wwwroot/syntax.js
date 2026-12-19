// Syntax highlighting: a small line-based tokenizer. No dependencies; also runs in Node for tests.
// tokenize(lines, lang) -> one array of [start, end, cls] per line (state such as an open block comment carries across lines).
// html(s, toks, words) -> escaped markup for one line; changed words (.wd) stay plain so they keep their contrast.
const Syntax = (() => {
  const W = (s) => new Set(s.split(' '));
  const MAX_LINES = 100000, MAX_LEN = 4000;
  const NUM = /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?|\.\d+)[A-Za-z%]*/y;
  const ID = /[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*/y;
  const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const C_KW = W('abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach func go goto if implicit import in interface internal is lock namespace new operator out override package params private protected public readonly ref return sealed select sizeof stackalloc static struct super switch this throw try typeof unchecked unsafe using var virtual void volatile when where while yield fn let mut impl trait pub use mod match loop move dyn crate defer chan range fallthrough val fun object companion init lateinit open data sealed inline typealias extends implements instanceof synchronized throws transient final native strictfp null true false nil None self union typedef extern register signed unsigned template typename constexpr nullptr auto inline export module require');
  const C_TYPES = W('bool boolean byte char decimal double float int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 long short object string String sbyte ushort ulong nint nuint dynamic i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 str Self Int Double Float Bool Any Unit Void size_t');
  const JS_KW = W('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new of return super switch this throw try typeof var void while with yield async await static from as null undefined true false NaN Infinity enum implements interface package private protected public readonly abstract declare namespace');
  const PY_KW = W('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False self cls match case');
  const SQL_KW = W('select from where and or not in is null like between join inner outer left right full cross on group by order having limit offset insert into values update set delete create alter drop table index view database primary key foreign references unique default constraint add column as distinct union all case when then else end exists with asc desc top count sum avg min max cast convert begin commit rollback transaction declare exec execute procedure function trigger if while return true false int varchar nvarchar char text date datetime bit decimal float');
  const SH_KW = W('if then else elif fi for while until do done case esac in function select time return exit break continue local export readonly declare unset set shift source alias echo cd test true false');
  const PS_KW = W('begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using var while workflow true false null');
  const LITERALS = W('true false null');
  const YAML_KW = W('true false null yes no on off True False Null ~');

  const JS = { kw: JS_KW, line: ['//'], block: [['/*', '*/']], strings: '"\'`', multi: ['`'], fn: true };
  const CLIKE = { kw: C_KW, types: C_TYPES, line: ['//'], block: [['/*', '*/']], strings: '"\'`', multi: ['`'], fn: true, pre: true };
  const LANGS = {
    js: JS,
    clike: CLIKE,
    json: { kw: LITERALS, line: [], block: [], strings: '"', keyColon: true },
    py: { kw: PY_KW, line: ['#'], block: [], strings: '"\'', multi: ['"""', "'''"], fn: true, extra: [[/@[A-Za-z_][\w.]*/y, 'type']] },
    sql: { kw: SQL_KW, ci: true, line: ['--'], block: [['/*', '*/']], strings: '\'"', esc: false },
    sh: { kw: SH_KW, line: ['#'], block: [], strings: '"\'', extra: [[/\$\{[^}]*\}|\$[A-Za-z_]\w*|\$[@#?*!$0-9-]/y, 'var']] },
    ps1: { kw: PS_KW, ci: true, line: ['#'], block: [['<#', '#>']], strings: '"\'', esc: false,
      extra: [[/\$\{[^}]*\}|\$[\w:]+/y, 'var'], [/[A-Za-z]+-[A-Za-z]+/y, 'fn'], [/(?<=\s)-[A-Za-z]\w*/y, 'prop']] },
    css: { kw: new Set(), line: [], block: [['/*', '*/']], strings: '"\'', id: /-?[A-Za-z_][\w-]*/y,
      extra: [[/@[\w-]+/y, 'kw'], [/#[0-9a-fA-F]{3,8}\b/y, 'num'], [/--[\w-]+/y, 'var'], [/-?[A-Za-z_][\w-]*(?=\s*:(?:\s+\S|[^\sA-Za-z:{]))/y, 'prop']] },
    yaml: { kw: YAML_KW, line: ['#'], block: [], strings: '"\'', esc: false,
      extra: [[/-(?=\s)/y, null], [/[\w.\/][\w.\-\/ ]*?(?=\s*:(?:\s|$))/y, 'prop', true], [/[&*][\w-]+/y, 'var']] },
    ini: { kw: new Set(), line: [';', '#'], block: [], strings: '"\'', esc: false,
      extra: [[/\[[^\]]*\]/y, 'kw', true], [/[^=\s;#\[][^=]*?(?=\s*=)/y, 'prop', true]] },
    xml: { xml: true },
  };

  const EXT = {
    js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js',
    cs: 'clike', java: 'clike', c: 'clike', h: 'clike', cpp: 'clike', cc: 'clike', cxx: 'clike', hpp: 'clike', hh: 'clike', go: 'clike', rs: 'clike',
    kt: 'clike', kts: 'clike', swift: 'clike', dart: 'clike', scala: 'clike', php: 'clike', m: 'clike', vb: 'clike', csx: 'clike',
    json: 'json', jsonc: 'json', webmanifest: 'json',
    py: 'py', pyw: 'py', pyi: 'py',
    sql: 'sql',
    sh: 'sh', bash: 'sh', zsh: 'sh', env: 'sh',
    ps1: 'ps1', psm1: 'ps1', psd1: 'ps1',
    css: 'css', scss: 'css', less: 'css',
    yaml: 'yaml', yml: 'yaml',
    ini: 'ini', cfg: 'ini', conf: 'ini', toml: 'ini', properties: 'ini', editorconfig: 'ini', gitconfig: 'ini',
    xml: 'xml', html: 'xml', htm: 'xml', xhtml: 'xml', svg: 'xml', xaml: 'xml', csproj: 'xml', vbproj: 'xml', fsproj: 'xml', vcxproj: 'xml', props: 'xml',
    targets: 'xml', config: 'xml', resx: 'xml', nuspec: 'xml', plist: 'xml', manifest: 'xml', axml: 'xml', xsd: 'xml', xsl: 'xml', xslt: 'xml', sln: 'ini',
  };

  function langFor(path) {
    if (!path) return null;
    const name = String(path).replace(/[\\/]+$/, '').split(/[\\/]/).pop().toLowerCase();
    const dot = name.lastIndexOf('.');
    return EXT[dot >= 0 ? name.slice(dot + 1) : name] || null;
  }

  // Index just past the closing delimiter d (backslash escapes unless esc === false), or -1 if the line ends first.
  function findClose(s, from, d, esc) {
    for (let i = from; i < s.length; i++) {
      if (esc !== false && s[i] === '\\') { i++; continue; }
      if (s.startsWith(d, i)) return i + d.length;
    }
    return -1;
  }

  function scanGeneric(L, s, st) {
    const toks = [], n = s.length;
    let i = 0;
    if (st) {
      if (st.k === 'c') {
        const e = s.indexOf(st.close);
        if (e < 0) { if (n) toks.push([0, n, 'com']); return [toks, st]; }
        toks.push([0, e + st.close.length, 'com']); i = e + st.close.length;
      } else {
        const e = findClose(s, 0, st.d, L.esc);
        if (e < 0) { if (n) toks.push([0, n, 'str']); return [toks, st]; }
        toks.push([0, e, 'str']); i = e;
      }
    }
    const idRe = L.id || ID;
    outer:
    while (i < n) {
      const c = s[i];
      if (c === ' ' || c === '\t') { i++; continue; }
      for (const lc of L.line) if (s.startsWith(lc, i)) { toks.push([i, n, 'com']); return [toks, null]; }
      for (const [o, cl] of L.block) {
        if (!s.startsWith(o, i)) continue;
        const e = s.indexOf(cl, i + o.length);
        if (e < 0) { toks.push([i, n, 'com']); return [toks, { k: 'c', close: cl }]; }
        toks.push([i, e + cl.length, 'com']); i = e + cl.length; continue outer;
      }
      if (L.multi) for (const d of L.multi) {
        if (!s.startsWith(d, i)) continue;
        const e = findClose(s, i + d.length, d, L.esc);
        if (e < 0) { toks.push([i, n, 'str']); return [toks, { k: 's', d }]; }
        toks.push([i, e, 'str']); i = e; continue outer;
      }
      if (L.strings.includes(c)) {
        let e = findClose(s, i + 1, c, L.esc);
        if (e < 0) e = n;
        let cls = 'str';
        if (L.keyColon && /^\s*:/.test(s.slice(e))) cls = 'prop';
        toks.push([i, e, cls]); i = e; continue;
      }
      if (L.extra) {
        for (const [re, cls, bol] of L.extra) {
          if (bol && !/^\s*(-\s+)*$/.test(s.slice(0, i))) continue;
          re.lastIndex = i;
          const m = re.exec(s);
          if (m && m[0].length) { if (cls) toks.push([i, i + m[0].length, cls]); i += m[0].length; continue outer; }
        }
      }
      if (L.pre && c === '#' && /^\s*$/.test(s.slice(0, i))) {
        const m = /#\s*\w*/y; m.lastIndex = i;
        const r = m.exec(s);
        if (r) { toks.push([i, i + r[0].length, 'kw']); i += r[0].length; continue; }
      }
      if ((c >= '0' && c <= '9') || (c === '.' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
        NUM.lastIndex = i;
        const m = NUM.exec(s);
        if (m) { toks.push([i, i + m[0].length, 'num']); i += m[0].length; continue; }
      }
      idRe.lastIndex = i;
      const m = idRe.exec(s);
      if (m) {
        const w = m[0], end = i + w.length;
        let cls = null;
        if (L.kw.has(L.ci ? w.toLowerCase() : w)) cls = 'kw';
        else if (L.types && L.types.has(w)) cls = 'type';
        else if (L.fn && s[end] === '(') cls = 'fn';
        if (cls) toks.push([i, end, cls]);
        i = end; continue;
      }
      i++;
    }
    return [toks, null];
  }

  function scanXml(s, st) {
    const toks = [], n = s.length;
    const push = (a, b, c) => { if (b > a) toks.push([a, b, c]); };
    const TAG = /<[\/?!]?[A-Za-z_][\w:.\-]*/y, NAME = /[\w:.\-]+/y;
    let i = 0;
    while (i < n) {
      if (!st) {
        const lt = s.indexOf('<', i);
        if (lt < 0) break;
        if (s.startsWith('<!--', lt)) { st = { k: 'b', close: '-->', cls: 'com' }; i = lt; push(lt, lt + 4, 'com'); i = lt + 4; continue; }
        if (s.startsWith('<![CDATA[', lt)) { push(lt, lt + 9, 'str'); st = { k: 'b', close: ']]>', cls: 'str' }; i = lt + 9; continue; }
        TAG.lastIndex = lt;
        const m = TAG.exec(s);
        if (!m) { i = lt + 1; continue; }
        push(lt, lt + m[0].length, 'tag'); i = lt + m[0].length; st = { k: 't' };
      } else if (st.k === 'b') {
        const e = s.indexOf(st.close, i);
        if (e < 0) { push(i, n, st.cls); return [toks, st]; }
        push(i, e + st.close.length, st.cls); i = e + st.close.length; st = null;
      } else if (st.k === 'q') {
        const e = s.indexOf(st.q, i);
        if (e < 0) { push(i, n, 'str'); return [toks, st]; }
        push(i, e + 1, 'str'); i = e + 1; st = { k: 't' };
      } else {
        const c = s[i];
        if (c === ' ' || c === '\t') { i++; continue; }
        if (c === '>') { push(i, i + 1, 'tag'); i++; st = null; }
        else if (s.startsWith('/>', i) || s.startsWith('?>', i)) { push(i, i + 2, 'tag'); i += 2; st = null; }
        else if (c === '"' || c === "'") {
          const e = s.indexOf(c, i + 1);
          if (e < 0) { push(i, n, 'str'); return [toks, { k: 'q', q: c }]; }
          push(i, e + 1, 'str'); i = e + 1;
        } else {
          NAME.lastIndex = i;
          const m = NAME.exec(s);
          if (m) { push(i, i + m[0].length, 'prop'); i += m[0].length; } else i++;
        }
      }
    }
    return [toks, st];
  }

  function tokenize(lines, lang) {
    const L = LANGS[lang];
    if (!L || lines.length > MAX_LINES) return null;
    const out = new Array(lines.length);
    let st = null;
    for (let k = 0; k < lines.length; k++) {
      const s = lines[k];
      if (s.length > MAX_LEN) { out[k] = null; continue; }   // very long lines (minified code): leave plain, keep the state
      const r = L.xml ? scanXml(s, st) : scanGeneric(L, s, st);
      out[k] = r[0].length ? r[0] : null;
      st = r[1];
    }
    return out;
  }

  // Markup for one line. `words` are the [start, end) changed ranges from the word diff (sorted), or null.
  function html(s, toks, words) {
    const seg = (a, b) => {
      let q = a, o = '';
      if (toks) for (const [x, y, c] of toks) {
        if (y <= a) continue;
        if (x >= b) break;
        const xa = Math.max(x, a), yb = Math.min(y, b);
        if (xa > q) o += escHtml(s.slice(q, xa));
        o += '<span class="tok-' + c + '">' + escHtml(s.slice(xa, yb)) + '</span>';
        q = yb;
      }
      return o + (q < b ? escHtml(s.slice(q, b)) : '');
    };
    if (!words || !words.length) return seg(0, s.length);
    let out = '', p = 0;
    for (const [a, b] of words) { out += seg(p, a) + '<span class="wd">' + escHtml(s.slice(a, b)) + '</span>'; p = b; }
    return out + seg(p, s.length);
  }

  return { langFor, tokenize, html, languages: Object.keys(LANGS) };
})();
if (typeof module !== 'undefined') module.exports = Syntax;
