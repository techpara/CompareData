// Line and word diff. Patience anchors (lines unique on both sides) split the problem, Myers fills the gaps.
// diffLines(a, b, opts) -> hunks [{ eq: bool, l0, l1, r0, r1 }] covering both arrays in order.
// diffWords(s1, s2)     -> { l: [[start,end],...], r: [[start,end],...] } changed character ranges.
(function (root) {
  'use strict';

  // Myers O(ND) on int arrays; pushes matched index pairs (absolute) into out, in order.
  // Gives up (no matches) when the edit distance passes dmax, which keeps huge rewrites fast.
  function myers(a, b, a0, a1, b0, b1, out, dmax) {
    const n = a1 - a0, m = b1 - b0;
    if (n === 0 || m === 0) return;
    const max = n + m, off = max + 1;
    const v = new Int32Array(2 * max + 3);
    const trace = [];
    const limit = Math.min(max, dmax);
    for (let d = 0; d <= limit; d++) {
      trace.push(v.slice(off - d, off + d + 1));
      for (let k = -d; k <= d; k += 2) {
        let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[a0 + x] === b[b0 + y]) { x++; y++; }
        v[off + k] = x;
        if (x >= n && y >= m) {
          // Walk back through the snapshots.
          const rev = [];
          let cx = n, cy = m;
          for (let dd = d; dd > 0; dd--) {
            const pv = trace[dd];              // state after step dd-1, k in [-dd..dd]
            const kk = cx - cy;
            const get = (kx) => pv[kx + dd];
            const pk = (kk === -dd || (kk !== dd && get(kk - 1) < get(kk + 1))) ? kk + 1 : kk - 1;
            const px = get(pk), py = px - pk;
            while (cx > px && cy > py && cx > 0 && cy > 0) { cx--; cy--; rev.push(cx, cy); }
            cx = px; cy = py;
          }
          while (cx > 0 && cy > 0) { cx--; cy--; rev.push(cx, cy); }
          for (let i = rev.length - 2; i >= 0; i -= 2) out.push(a0 + rev[i], b0 + rev[i + 1]);
          return;
        }
      }
    }
    // Too different: treat the whole range as changed.
  }

  // Lines that occur exactly once in both ranges, longest increasing run of them (patience sorting).
  function uniqueAnchors(a, b, a0, a1, b0, b1) {
    const ca = new Map(), cb = new Map();
    for (let i = a0; i < a1; i++) { const e = ca.get(a[i]); if (e === undefined) ca.set(a[i], i); else ca.set(a[i], -1); }
    for (let j = b0; j < b1; j++) { const f = cb.get(b[j]); if (f === undefined) cb.set(b[j], j); else cb.set(b[j], -1); }
    const pairs = [];
    for (let i = a0; i < a1; i++) {
      const ia = ca.get(a[i]); if (ia !== i) continue;
      const jb = cb.get(a[i]); if (jb === undefined || jb < 0) continue;
      pairs.push(i, jb);
    }
    const cnt = pairs.length / 2;
    if (cnt === 0) return [];
    // LIS on b-index.
    const tails = [], tailIdx = [], prev = new Int32Array(cnt).fill(-1);
    for (let p = 0; p < cnt; p++) {
      const bj = pairs[2 * p + 1];
      let lo = 0, hi = tails.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < bj) lo = mid + 1; else hi = mid; }
      tails[lo] = bj; tailIdx[lo] = p;
      prev[p] = lo > 0 ? tailIdx[lo - 1] : -1;
    }
    const res = [];
    for (let p = tailIdx[tails.length - 1]; p >= 0; p = prev[p]) res.push([pairs[2 * p], pairs[2 * p + 1]]);
    return res.reverse();
  }

  function matchRange(a, b, a0, a1, b0, b1, out, dmax, usePatience) {
    // Common prefix and suffix.
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) { out.push(a0, b0); a0++; b0++; }
    const suffix = [];
    while (a1 > a0 && b1 > b0 && a[a1 - 1] === b[b1 - 1]) { a1--; b1--; suffix.push(a1, b1); }
    if (a0 < a1 && b0 < b1) {
      const anchors = usePatience ? uniqueAnchors(a, b, a0, a1, b0, b1) : [];
      if (anchors.length) {
        let pa = a0, pb = b0;
        for (const [i, j] of anchors) {
          matchRange(a, b, pa, i, pb, j, out, dmax, usePatience);
          out.push(i, j);
          pa = i + 1; pb = j + 1;
        }
        matchRange(a, b, pa, a1, pb, b1, out, dmax, usePatience);
      } else {
        myers(a, b, a0, a1, b0, b1, out, dmax);
      }
    }
    for (let k = suffix.length - 2; k >= 0; k -= 2) out.push(suffix[k], suffix[k + 1]);
  }

  // Matched pairs -> hunks.
  function toHunks(pairs, n, m) {
    const hunks = [];
    let i = 0, j = 0, p = 0;
    while (i < n || j < m) {
      if (p < pairs.length && pairs[p] === i && pairs[p + 1] === j) {
        const l0 = i, r0 = j;
        while (p < pairs.length && pairs[p] === i && pairs[p + 1] === j) { i++; j++; p += 2; }
        hunks.push({ eq: true, l0, l1: i, r0, r1: j });
      } else {
        const ni = p < pairs.length ? pairs[p] : n, nj = p < pairs.length ? pairs[p + 1] : m;
        hunks.push({ eq: false, l0: i, l1: ni, r0: j, r1: nj });
        i = ni; j = nj;
      }
    }
    return hunks;
  }

  function normalizer(opts) {
    const ws = opts && opts.ignoreWhitespace, cs = opts && opts.ignoreCase;
    if (!ws && !cs) return null;
    return (s) => { if (ws) s = s.replace(/\s+/g, ' ').trim(); if (cs) s = s.toLowerCase(); return s; };
  }

  function diffLines(la, lb, opts) {
    const ids = new Map();
    const norm = normalizer(opts);
    const key = (s) => { const k = norm ? norm(s) : s; let id = ids.get(k); if (id === undefined) { id = ids.size; ids.set(k, id); } return id; };
    const a = Int32Array.from(la, key), b = Int32Array.from(lb, key);
    const pairs = [];
    matchRange(a, b, 0, a.length, 0, b.length, pairs, 4000, true);
    return toHunks(pairs, a.length, b.length);
  }

  // Word-level changes inside a pair of lines.
  const TOKEN = /\w+|\s+|[^\w\s]/g;
  function diffWords(s1, s2, opts) {
    if (s1.length + s2.length > 6000) return { l: s1.length ? [[0, s1.length]] : [], r: s2.length ? [[0, s2.length]] : [] };
    const t1 = s1.match(TOKEN) || [], t2 = s2.match(TOKEN) || [];
    const norm = normalizer(opts);
    const ids = new Map();
    const key = (s) => { let k = norm ? (/^\s+$/.test(s) && opts.ignoreWhitespace ? ' ' : norm(s)) : s; let id = ids.get(k); if (id === undefined) { id = ids.size; ids.set(k, id); } return id; };
    const a = Int32Array.from(t1, key), b = Int32Array.from(t2, key);
    const pairs = [];
    matchRange(a, b, 0, a.length, 0, b.length, pairs, 2000, false);
    const hunks = toHunks(pairs, a.length, b.length);
    const pos = (toks) => { const p = [0]; for (const t of toks) p.push(p[p.length - 1] + t.length); return p; };
    const p1 = pos(t1), p2 = pos(t2);
    const l = [], r = [];
    for (const h of hunks) {
      if (h.eq) continue;
      if (opts && opts.ignoreWhitespace) {
        // Whitespace-only changes don't count.
        const onlyWs = (toks, x0, x1) => { for (let i = x0; i < x1; i++) if (!/^\s+$/.test(toks[i])) return false; return true; };
        if (onlyWs(t1, h.l0, h.l1) && onlyWs(t2, h.r0, h.r1)) continue;
      }
      if (h.l1 > h.l0) l.push([p1[h.l0], p1[h.l1]]);
      if (h.r1 > h.r0) r.push([p2[h.r0], p2[h.r1]]);
    }
    return { l, r };
  }

  // Three-way merge (diff3). Diffs base->left and base->right, then walks both change lists in base order.
  // Changes that overlap or touch each other form one group. Returns regions in order, each with line ranges
  // b (base), l (left) and r (right), as [start, end):
  //   stable    nobody changed it
  //   left      only left changed it    right  only right changed it
  //   both      both made the identical change (auto-resolved)
  //   conflict  both changed it differently
  // Lines that left and right agree on at the edges of a conflict are split off as "both", so conflicts stay small.
  function merge3(base, left, right) {
    const ch = (o) => diffLines(base, o).filter((x) => !x.eq).map((x) => ({ b0: x.l0, b1: x.l1, o0: x.r0, o1: x.r1 }));
    const cl = ch(left), cr = ch(right);
    const same = (a, a0, a1, b, b0, b1) => { if (a1 - a0 !== b1 - b0) return false; for (let k = 0; k < a1 - a0; k++) if (a[a0 + k] !== b[b0 + k]) return false; return true; };
    const regions = [];
    const add = (type, b0, b1, l0, l1, r0, r1) => { if (b1 > b0 || l1 > l0 || r1 > r0) regions.push({ type, b: [b0, b1], l: [l0, l1], r: [r0, r1] }); };
    let bp = 0, offL = 0, offR = 0, i = 0, j = 0;
    while (i < cl.length || j < cr.length) {
      const a = cl[i], b = cr[j];
      const start = a && (!b || a.b0 <= b.b0) ? a.b0 : b.b0;
      add('stable', bp, start, bp + offL, start + offL, bp + offR, start + offR);
      let end = start; const i0 = i, j0 = j;
      for (let grew = true; grew;) {
        grew = false;
        while (i < cl.length && cl[i].b0 <= end) { end = Math.max(end, cl[i].b1); i++; grew = true; }
        while (j < cr.length && cr[j].b0 <= end) { end = Math.max(end, cr[j].b1); j++; grew = true; }
      }
      let dl = 0, dr = 0;
      for (let k = i0; k < i; k++) dl += (cl[k].o1 - cl[k].o0) - (cl[k].b1 - cl[k].b0);
      for (let k = j0; k < j; k++) dr += (cr[k].o1 - cr[k].o0) - (cr[k].b1 - cr[k].b0);
      let l0 = start + offL, l1 = end + offL + dl, r0 = start + offR, r1 = end + offR + dr;
      offL += dl; offR += dr;
      if (i > i0 && j > j0) {
        if (same(left, l0, l1, right, r0, r1)) add('both', start, end, l0, l1, r0, r1);
        else {
          let p = 0; while (l0 + p < l1 && r0 + p < r1 && left[l0 + p] === right[r0 + p]) p++;
          let s = 0; while (l1 - s > l0 + p && r1 - s > r0 + p && left[l1 - s - 1] === right[r1 - s - 1]) s++;
          if (p) add('both', start, start, l0, l0 + p, r0, r0 + p);
          add('conflict', start, end, l0 + p, l1 - s, r0 + p, r1 - s);
          if (s) add('both', end, end, l1 - s, l1, r1 - s, r1);
        }
      } else add(i > i0 ? 'left' : 'right', start, end, l0, l1, r0, r1);
      bp = end;
    }
    add('stable', bp, base.length, bp + offL, left.length, bp + offR, right.length);
    return regions;
  }

  const api = { diffLines, diffWords, merge3 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Diff = api;
})(this);
