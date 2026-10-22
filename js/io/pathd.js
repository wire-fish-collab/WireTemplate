// pathd.js — SVG の path d 属性・基本図形のパーサ（DOM非依存・純粋関数）
//
// 対応コマンド: M L H V C S Q T A Z（絶対・相対とも）。
// すべて3次ベジェのアンカー列に正規化する:
//   ・Q/T は 2/3 の比率で3次に昇格（形は完全に同じ）
//   ・A（円弧）は90°以下の3次ベジェに分割（4/3·tan(θ/4) 法）
//   ・複合パスは M ごとにサブパスに分ける
//   ・終点が始点に一致して終わるサブパスは閉じたパスとして扱う（Z が無くても）
// 出力: [{ anchors:[{p:[x,y], in:[x,y]|null, out:[x,y]|null}], closed }]（ユーザー単位のまま）

const NUM_RE = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const CMD_RE = /[MmLlHhVvCcSsQqTtAaZz]/;

const near = (a, b, e = 1e-9) => Math.abs(a[0] - b[0]) <= e && Math.abs(a[1] - b[1]) <= e;

function makeReader(d) {
  let i = 0;
  const skip = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
  return {
    eof() { skip(); return i >= d.length; },
    peekCmd() { skip(); return i < d.length && CMD_RE.test(d[i]) ? d[i] : null; },
    cmd() { return d[i++]; },
    num() {
      skip(); NUM_RE.lastIndex = i;
      const m = NUM_RE.exec(d);
      if (!m) throw new Error('path d: number expected at ' + i);
      i = NUM_RE.lastIndex;
      return parseFloat(m[0]);
    },
    flag() {
      skip();
      const c = d[i];
      if (c !== '0' && c !== '1') throw new Error('path d: flag expected at ' + i);
      i++;
      return +c;
    },
  };
}

// 楕円弧 → 3次ベジェ列 [[c1,c2,p], ...]（SVG 仕様 F.6.5 の端点→中心パラメータ変換）
export function arcToCubics(x1, y1, rx, ry, phiDeg, fa, fs, x2, y2) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx === 0 || ry === 0) return [[[x1, y1], [x2, y2], [x2, y2]]];
  const phi = (phiDeg * Math.PI) / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx2 = (x1 - x2) / 2, dy2 = (y1 - y2) / 2;
  const x1p = cp * dx2 + sp * dy2, y1p = -sp * dx2 + cp * dy2;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2;
  const cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const th1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dth = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dth > 0) dth -= 2 * Math.PI;
  else if (fs && dth < 0) dth += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2) - 1e-9));
  const delta = dth / n, k = (4 / 3) * Math.tan(delta / 4);
  const pt = (th) => [cx + rx * Math.cos(th) * cp - ry * Math.sin(th) * sp, cy + rx * Math.cos(th) * sp + ry * Math.sin(th) * cp];
  const dv = (th) => [-rx * Math.sin(th) * cp - ry * Math.cos(th) * sp, -rx * Math.sin(th) * sp + ry * Math.cos(th) * cp];
  const out = [];
  for (let i = 0; i < n; i++) {
    const a1 = th1 + i * delta, a2 = a1 + delta;
    const p1 = pt(a1), p2 = i === n - 1 ? [x2, y2] : pt(a2);
    const d1 = dv(a1), d2 = dv(a2);
    out.push([[p1[0] + k * d1[0], p1[1] + k * d1[1]], [p2[0] - k * d2[0], p2[1] - k * d2[1]], p2]);
  }
  return out;
}

export function parsePathD(d) {
  const r = makeReader(d || '');
  const subs = [];
  let cur = null;
  let cx = 0, cy = 0, sx = 0, sy = 0;
  let prev = '', lastC2 = null, lastQ = null;

  const finish = () => {
    if (!cur) return;
    const A = cur.anchors;
    if (A.length >= 3 && near(A[0].p, A[A.length - 1].p, 1e-6)) {
      A[0].in = A[A.length - 1].in; A.pop(); cur.closed = true;
    }
    if (A.length >= 2) subs.push(cur);
    cur = null;
  };
  const start = (x, y) => { finish(); cur = { anchors: [{ p: [x, y], in: null, out: null }], closed: false }; };
  const ensure = () => { if (!cur) start(cx, cy); };
  const lineTo = (x, y) => { ensure(); cur.anchors.push({ p: [x, y], in: null, out: null }); cx = x; cy = y; };
  const cubicTo = (c1, c2, p) => {
    ensure();
    const last = cur.anchors[cur.anchors.length - 1];
    last.out = near(c1, last.p) ? null : c1;
    cur.anchors.push({ p, in: near(c2, p) ? null : c2, out: null });
    cx = p[0]; cy = p[1];
  };

  let cmd = null;
  while (!r.eof()) {
    const c = r.peekCmd();
    if (c) { cmd = r.cmd(); if (cmd === 'Z' || cmd === 'z') {
      if (cur) {
        const A = cur.anchors;
        if (A.length > 1 && near(A[0].p, A[A.length - 1].p, 1e-6)) { A[0].in = A[A.length - 1].in; A.pop(); }
        cur.closed = true;
        if (cur.anchors.length >= 2) subs.push(cur);
        cur = null;
      }
      cx = sx; cy = sy; prev = 'Z'; lastC2 = lastQ = null;
      continue;
    } } else if (!cmd) throw new Error('path d: command expected');
    else if (cmd === 'Z' || cmd === 'z') throw new Error('path d: unexpected number after Z');
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    const ox = rel ? cx : 0, oy = rel ? cy : 0;
    switch (up) {
      case 'M': {
        const x = r.num() + ox, y = r.num() + oy;
        start(x, y); cx = sx = x; cy = sy = y;
        cmd = rel ? 'l' : 'L'; // 続く座標は暗黙の L
        lastC2 = lastQ = null; prev = 'M';
        break;
      }
      case 'L': { lineTo(r.num() + ox, r.num() + oy); lastC2 = lastQ = null; prev = 'L'; break; }
      case 'H': { lineTo(r.num() + ox, cy); lastC2 = lastQ = null; prev = 'H'; break; }
      case 'V': { lineTo(cx, r.num() + oy); lastC2 = lastQ = null; prev = 'V'; break; }
      case 'C': {
        const c1 = [r.num() + ox, r.num() + oy], c2 = [r.num() + ox, r.num() + oy], p = [r.num() + ox, r.num() + oy];
        cubicTo(c1, c2, p); lastC2 = c2; lastQ = null; prev = 'C'; break;
      }
      case 'S': {
        const c1 = (prev === 'C' || prev === 'S') && lastC2 ? [2 * cx - lastC2[0], 2 * cy - lastC2[1]] : [cx, cy];
        const c2 = [r.num() + ox, r.num() + oy], p = [r.num() + ox, r.num() + oy];
        cubicTo(c1, c2, p); lastC2 = c2; lastQ = null; prev = 'S'; break;
      }
      case 'Q': case 'T': {
        let q;
        if (up === 'Q') q = [r.num() + ox, r.num() + oy];
        else q = (prev === 'Q' || prev === 'T') && lastQ ? [2 * cx - lastQ[0], 2 * cy - lastQ[1]] : [cx, cy];
        const p = [r.num() + ox, r.num() + oy];
        const c1 = [cx + (2 / 3) * (q[0] - cx), cy + (2 / 3) * (q[1] - cy)];
        const c2 = [p[0] + (2 / 3) * (q[0] - p[0]), p[1] + (2 / 3) * (q[1] - p[1])];
        cubicTo(c1, c2, p); lastQ = q; lastC2 = null; prev = up; break;
      }
      case 'A': {
        const rx = r.num(), ry = r.num(), rot = r.num(), fa = r.flag(), fs = r.flag();
        const x = r.num() + ox, y = r.num() + oy;
        if (x === cx && y === cy) { prev = 'A'; break; }
        if (rx === 0 || ry === 0) lineTo(x, y);
        else for (const [c1, c2, p] of arcToCubics(cx, cy, rx, ry, rot, fa, fs, x, y)) cubicTo(c1, c2, p);
        lastC2 = lastQ = null; prev = 'A'; break;
      }
      default: throw new Error('path d: bad command ' + cmd);
    }
  }
  finish();
  return subs;
}

// 長さ属性 → ユーザー単位（px=1）。単位なしは数値そのまま。%は 0 扱い
const UNIT_PX = { '': 1, px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16, ex: 8 };
export function parseLength(s) {
  if (s == null) return null;
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*([a-z%]*)\s*$/i.exec(String(s));
  if (!m) return null;
  const unit = m[2].toLowerCase();
  if (unit === '%') return { v: parseFloat(m[1]), unit: '%' };
  return { v: parseFloat(m[1]), unit };
}
export function lengthToUnits(s, def = 0) {
  const L = parseLength(s);
  if (!L) return def;
  if (L.unit === '%') return 0;
  return L.v * (UNIT_PX[L.unit] ?? 1);
}

// 基本図形 → path d 文字列。attr(name) は属性値（文字列 or null）を返す関数
export function shapeToD(tag, attr) {
  const n = (k, def = 0) => lengthToUnits(attr(k), def);
  switch (tag) {
    case 'path': return attr('d') || '';
    case 'rect': {
      const x = n('x'), y = n('y'), w = n('width'), h = n('height');
      if (!(w > 0 && h > 0)) return '';
      let rx = attr('rx') != null ? n('rx') : null, ry = attr('ry') != null ? n('ry') : null;
      if (rx == null && ry != null) rx = ry;
      if (ry == null && rx != null) ry = rx;
      rx = Math.min(Math.max(rx || 0, 0), w / 2); ry = Math.min(Math.max(ry || 0, 0), h / 2);
      if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}`
        + `A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}`
        + `V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
    }
    case 'circle': case 'ellipse': {
      const cx = n('cx'), cy = n('cy');
      let rx, ry;
      if (tag === 'circle') rx = ry = n('r'); else { rx = n('rx'); ry = n('ry'); }
      if (!(rx > 0 && ry > 0)) return '';
      return `M${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}Z`;
    }
    case 'line': return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
    case 'polyline': case 'polygon': {
      const nums = (attr('points') || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
      if (nums.length < 4) return '';
      let d = `M${nums[0]} ${nums[1]}`;
      for (let i = 2; i + 1 < nums.length; i += 2) d += `L${nums[i]} ${nums[i + 1]}`;
      return tag === 'polygon' ? d + 'Z' : d;
    }
    default: return '';
  }
}
