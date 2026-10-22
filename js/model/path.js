// path.js — パス（針金1本）のデータ構造と幾何操作（DOM非依存）
//
// path = { id, label, anchors:[{p:[x,y], in:[x,y]|null, out:[x,y]|null}], closed,
//          strokeMm, color, annot:{dx,dy} }
//   ・ハンドル in/out は「絶対座標」（mm）。null = ハンドルなし（そのアンカーでは直線）
//   ・セグメント i は anchors[i] → anchors[(i+1)%n]。閉じたパスは最後→最初の辺も含む
//   ・長さ = 各セグメントのベジェ弧長の合計（閉パスは閉じ辺を含む）
//   ・annot は注記テキストの位置を「パスのバウンディングボックス右上」からのオフセットで持つ

import {
  cubicPoint, cubicLength, cubicBBox, nearestOnCubic, splitCubic, dist, flattenCubic,
} from '../geom/bezier.js';
import { apply } from '../geom/affine.js';

export const DEFAULT_STROKE = 1.2;
export const DEFAULT_COLOR = '#444444';
export const DEFAULT_ANNOT = { dx: 2, dy: -2 };

export function makePath(o = {}) {
  return {
    id: o.id || '',
    label: o.label || '',
    anchors: o.anchors || [],
    closed: !!o.closed,
    strokeMm: o.strokeMm > 0 ? o.strokeMm : DEFAULT_STROKE,
    color: o.color || DEFAULT_COLOR,
    annot: o.annot ? { dx: o.annot.dx, dy: o.annot.dy } : { ...DEFAULT_ANNOT },
  };
}

export const clonePath = (path) => JSON.parse(JSON.stringify(path));

export function anchor(x, y, inH = null, outH = null) {
  return { p: [x, y], in: inH, out: outH };
}

const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

// 4点組のセグメント配列 [[p0,c1,c2,p1], ...]
export function segments(path) {
  const A = path.anchors, n = A.length, segs = [];
  const count = path.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = A[i], b = A[(i + 1) % n];
    segs.push([a.p, a.out || a.p, b.in || b.p, b.p]);
  }
  return segs;
}

export function pathLength(path) {
  let s = 0;
  for (const sg of segments(path)) s += cubicLength(...sg);
  return s;
}

// 曲線そのものの外接矩形（線幅は含まない）。withStroke=true で線幅の半分を足す
export function pathBBox(path, withStroke = false) {
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const segs = segments(path);
  if (!segs.length) {
    for (const a of path.anchors) {
      bb.minX = Math.min(bb.minX, a.p[0]); bb.maxX = Math.max(bb.maxX, a.p[0]);
      bb.minY = Math.min(bb.minY, a.p[1]); bb.maxY = Math.max(bb.maxY, a.p[1]);
    }
  }
  for (const sg of segs) {
    const b = cubicBBox(...sg);
    bb.minX = Math.min(bb.minX, b.minX); bb.maxX = Math.max(bb.maxX, b.maxX);
    bb.minY = Math.min(bb.minY, b.minY); bb.maxY = Math.max(bb.maxY, b.maxY);
  }
  if (!isFinite(bb.minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  if (withStroke) {
    const h = path.strokeMm / 2;
    bb.minX -= h; bb.minY -= h; bb.maxX += h; bb.maxY += h;
  }
  return bb;
}

// SVG の d 属性（mm）。ベジェは C コマンドで、直線は L で出力
export function pathToD(path, digits = 3) {
  const A = path.anchors;
  if (!A.length) return '';
  const f = (v) => { const s = (+v).toFixed(digits); return s.indexOf('.') < 0 ? s : s.replace(/0+$/, '').replace(/\.$/, ''); };
  const pt = (p) => `${f(p[0])} ${f(p[1])}`;
  let d = `M${pt(A[0].p)}`;
  const n = A.length;
  const count = path.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = A[i], b = A[(i + 1) % n];
    if (!a.out && !b.in) { if (!(path.closed && i === n - 1)) d += `L${pt(b.p)}`; } // 閉じ辺の直線は Z に任せる
    else d += `C${pt(a.out || a.p)} ${pt(b.in || b.p)} ${pt(b.p)}`;
  }
  if (path.closed) d += 'Z';
  return d;
}

// 行列を全点に適用（破壊的）
export function transformPath(path, m) {
  for (const a of path.anchors) {
    a.p = apply(m, a.p);
    if (a.in) a.in = apply(m, a.in);
    if (a.out) a.out = apply(m, a.out);
  }
  return path;
}

export function translatePath(path, dx, dy) {
  for (const a of path.anchors) {
    a.p = [a.p[0] + dx, a.p[1] + dy];
    if (a.in) a.in = [a.in[0] + dx, a.in[1] + dy];
    if (a.out) a.out = [a.out[0] + dx, a.out[1] + dy];
  }
  return path;
}

// 向きを逆にする（開パスの先頭から継ぎ足したいときなど）
export function reversePath(path) {
  path.anchors.reverse();
  for (const a of path.anchors) { const t = a.in; a.in = a.out; a.out = t; }
  return path;
}

// 当たり判定用の平坦化点列（閉パスは先頭点で閉じる）
export function flattenPath(path, perSeg = 16) {
  const pts = [];
  const segs = segments(path);
  segs.forEach((sg, i) => {
    const f = flattenCubic(...sg, perSeg);
    if (i > 0) f.shift();
    pts.push(...f);
  });
  if (!segs.length && path.anchors.length) pts.push(path.anchors[0].p);
  return pts;
}

// パス上の最近点: { d, segIndex, t, pt }（アンカーが1個以下なら null）
export function nearestOnPath(path, q) {
  const segs = segments(path);
  let best = null;
  segs.forEach((sg, i) => {
    const r = nearestOnCubic(...sg, q);
    if (!best || r.d < best.d) best = { d: r.d, segIndex: i, t: r.t, pt: r.pt };
  });
  return best;
}

const nz = (h, p) => (h && dist(h, p) > 1e-6 ? h : null);

// セグメント segIndex の t の位置にアンカーを正確に挿入（形は変わらない）。新アンカーの index を返す
export function insertAnchor(path, segIndex, t) {
  const A = path.anchors, n = A.length;
  const a = A[segIndex], b = A[(segIndex + 1) % n];
  const { left, right } = splitCubic(a.p, a.out || a.p, b.in || b.p, b.p, t);
  const m = left[3];
  a.out = nz(left[1], a.p);
  b.in = nz(right[2], b.p);
  const na = { p: m, in: nz(left[2], m), out: nz(right[1], m) };
  A.splice(segIndex + 1, 0, na);
  return segIndex + 1;
}

export function removeAnchor(path, idx) {
  path.anchors.splice(idx, 1);
}

// アンカーが「なめらか」か: 両ハンドルがあり、ほぼ逆向きに一直線
export function isSmooth(a) {
  if (!a.in || !a.out) return false;
  const ix = a.in[0] - a.p[0], iy = a.in[1] - a.p[1];
  const ox = a.out[0] - a.p[0], oy = a.out[1] - a.p[1];
  const li = Math.hypot(ix, iy), lo = Math.hypot(ox, oy);
  if (li < 1e-9 || lo < 1e-9) return false;
  const cross = (ix * oy - iy * ox) / (li * lo);
  const dot = (ix * ox + iy * oy) / (li * lo);
  return Math.abs(cross) < 0.02 && dot < 0;
}

// コーナー → なめらか: 隣のアンカーの方向から接線を推定してハンドルを付ける
// なめらか → コーナー: ハンドルを消す
export function toggleSmooth(path, idx) {
  const A = path.anchors, n = A.length;
  const a = A[idx];
  if (isSmooth(a)) { a.in = null; a.out = null; return 'corner'; }
  const prev = (idx > 0 || path.closed) ? A[(idx - 1 + n) % n] : null;
  const next = (idx < n - 1 || path.closed) ? A[(idx + 1) % n] : null;
  const pp = prev ? prev.p : a.p, np = next ? next.p : a.p;
  let tx = np[0] - pp[0], ty = np[1] - pp[1];
  const tl = Math.hypot(tx, ty);
  if (tl < 1e-9) return 'corner';
  tx /= tl; ty /= tl;
  const dPrev = prev ? dist(prev.p, a.p) : 0, dNext = next ? dist(next.p, a.p) : 0;
  const lenIn = dPrev / 3, lenOut = dNext / 3;
  a.in = prev ? [a.p[0] - tx * lenIn, a.p[1] - ty * lenIn] : null;
  a.out = next ? [a.p[0] + tx * lenOut, a.p[1] + ty * lenOut] : null;
  return 'smooth';
}

// 円（4アンカー）。針金の輪などのデモ・テスト用
export function circlePath(cx, cy, r, extra = {}) {
  const k = 0.5522847498307936 * r;
  return makePath({
    ...extra,
    closed: true,
    anchors: [
      { p: [cx + r, cy], in: [cx + r, cy - k], out: [cx + r, cy + k] },
      { p: [cx, cy + r], in: [cx + k, cy + r], out: [cx - k, cy + r] },
      { p: [cx - r, cy], in: [cx - r, cy + k], out: [cx - r, cy - k] },
      { p: [cx, cy - r], in: [cx - k, cy - r], out: [cx + k, cy - r] },
    ],
  });
}

// 折れ線 → パス（ハンドルなし）
export function polylinePath(points, closed = false, extra = {}) {
  return makePath({ ...extra, closed, anchors: points.map((p) => ({ p: [p[0], p[1]], in: null, out: null })) });
}

export { cubicPoint, same };
