// ends.js — 開いたパスの端（最初/最後のアンカー）の操作: 接線・まっすぐのばす・つなぐ（DOM非依存）
//
// 端は which = 'start'（anchors[0]）/ 'end'（最後）で指す。ハンドルは絶対座標（model/path.js 参照）。

import { clonePath, reversePath } from '../model/path.js';
import { dist } from './bezier.js';

export const JOIN_TOL = 0.3;   // この距離（mm）以内の端どうしは1点に統合する

const EPS = 1e-6;

// 端の外向きの単位接線ベクトル [x, y]（パスの外へ向かう向き）。決められなければ null。
// 端のハンドルを優先し、長さ 0 なら隣のアンカーのハンドル、さらに隣の点との向きで代用する
export function endTangent(path, which) {
  const A = path.anchors, n = A.length;
  if (n < 2) return null;
  const end = which === 'end';
  const a = end ? A[n - 1] : A[0];
  const nb = end ? A[n - 2] : A[1];
  const own = end ? a.in : a.out;       // 端自身の「パス内側へ向かう」ハンドル
  const nbh = end ? nb.out : nb.in;     // 隣のアンカーの、端へ向かうハンドル
  for (const q of [own, nbh, nb.p]) {
    if (!q) continue;
    const dx = a.p[0] - q[0], dy = a.p[1] - q[1];
    const l = Math.hypot(dx, dy);
    if (l > EPS) return [dx / l, dy / l];
  }
  return null;
}

// 端から接線方向にまっすぐ len mm のばす（新しいアンカーを1つ足す。形はそのまま延長）。
// 成功で true。決められない（接線が無い・len<=0）なら何もせず false
export function extendEnd(path, which, len) {
  if (!(len > 0)) return false;
  const dir = endTangent(path, which);
  if (!dir) return false;
  const A = path.anchors;
  const end = which === 'end';
  const a = end ? A[A.length - 1] : A[0];
  const na = { p: [a.p[0] + dir[0] * len, a.p[1] + dir[1] * len], in: null, out: null };
  if (end) { a.out = null; A.push(na); }
  else { a.in = null; A.unshift(na); }
  return true;
}

// 端どうしをつなぐ。A を書き換えて結果とする（B は呼び出し側が消す）。
//   ・同じパスの両端（A === B または同じ id）→ 閉じる。2点以上離れていれば直線で閉じ、tol 以内なら1点に統合
//   ・別のパス → A の wa 側の端と B の wb 側の端をつなぐ。tol 以内なら1点に統合（位置は中点、A の in と B の out を残す）、
//     離れていれば直線でつなぐ（つなぎ目の両側のハンドルはなし）
// 返り値: { ok, merged } / つなげないとき { ok:false }（閉じるのに3点未満など）
export function joinEnds(A, wa, B, wb, tol = JOIN_TOL) {
  if (A === B || (A.id && A.id === B.id)) {
    const n = A.anchors.length;
    if (A.closed || n < 3 || wa === wb) return { ok: false };
    const first = A.anchors[0], last = A.anchors[n - 1];
    if (dist(first.p, last.p) <= tol) {
      first.in = last.in ? shift(last.in, first.p, last.p) : null;   // 統合: 先頭の in は最後の in（位置ずれ分だけ平行移動）
      A.anchors.pop();
      A.closed = true;
      return { ok: true, merged: true };
    }
    first.in = null; last.out = null;
    A.closed = true;
    return { ok: true, merged: false };
  }
  if (A.closed || B.closed || A.anchors.length < 1 || B.anchors.length < 1) return { ok: false };
  if (wa === 'start') reversePath(A);        // A は選んだ端が最後に
  const b = clonePath(B);
  if (wb === 'end') reversePath(b);          // B は選んだ端が最初に
  const last = A.anchors[A.anchors.length - 1], first = b.anchors[0];
  let merged = false;
  if (dist(last.p, first.p) <= tol) {
    const mid = [(last.p[0] + first.p[0]) / 2, (last.p[1] + first.p[1]) / 2];
    const inH = last.in ? shift(last.in, mid, last.p) : null;
    const outH = first.out ? shift(first.out, mid, first.p) : null;
    A.anchors.pop();
    b.anchors.shift();
    A.anchors.push({ p: mid, in: inH, out: outH });
    merged = true;
  } else {
    last.out = null; first.in = null;
  }
  A.anchors.push(...b.anchors);
  return { ok: true, merged };
}

// ハンドル h を、点が from → to に動いた分だけ平行移動
function shift(h, to, from) { return [h[0] + to[0] - from[0], h[1] + to[1] - from[1]]; }
