// pipeline.js — 写真 → パス（アンカー列）の変換パイプライン（DOM非依存）
//
// 輪郭モード:   二値化（threshold.js）→ クラック追跡 + 単純化（contour.js）→ ベジェ当てはめ（fit.js）
// 中心線モード: 二値化（細い線を残す軽い設定）→ 細線化・骨格たどり（centerline.js）→ ベジェ当てはめ
// 座標はすべて作業画像の画素（px）。mm への換算は呼び出し側（photodialog.js）で行う。
// Web Worker（worker.js）と、Worker が使えないときの同期実行の両方から呼ばれる。

import { binarize } from './threshold.js';
import { traceContours } from './contour.js';
import { thinZS, skeletonPolylines } from './centerline.js';
import { fitCurve } from '../geom/fit.js';

export const DEFAULTS = {
  mode: 'outline',      // 'outline' | 'centerline'
  threshold: 128,       // 0..255。これより暗い画素が線になる側
  invert: false,
  face: false,          // 輪郭モードの似顔絵モード
  smooth: 5,            // 0..10 なめらかさ（大きいほど少ないアンカーで滑らかに）
  minLenPx: 8,          // これより短い（閉じた形は周長が短い）ものを捨てる
};

// なめらかさ 0..10 → 当てはめ許容誤差（px）。0.4 〜 約 3.7
export const tolFromSmooth = (s) => 0.4 * Math.pow(1.25, Math.max(0, Math.min(10, s)));

const polyLen = (pts, closed) => {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (closed && pts.length > 1) s += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
  return s;
};

/**
 * 二値マップ（255=線側）からパスを作る。
 * @returns {Array<{anchors:Array, closed:boolean, length:number}>} length は折れ線の長さ（px）
 */
export function pathsFromBinary(bin, W, H, params = {}) {
  const P = { ...DEFAULTS, ...params };
  const tol = tolFromSmooth(P.smooth);
  const cornerWin = Math.max(3, tol * 2.5);
  const out = [];
  if (P.mode === 'centerline') {
    const skel = thinZS(bin, W, H);
    const lines = skeletonPolylines(skel, W, H, {
      spurPx: Math.max(4, P.minLenPx * 0.6), joinPx: Math.max(6, 3 + tol * 2), smoothIters: 2,
    });
    for (const ln of lines) {
      const length = polyLen(ln.pts, ln.closed);
      if (length < P.minLenPx) continue;
      const anchors = fitCurve(ln.pts, { closed: ln.closed, tol, cornerDeg: 50, cornerWin });
      if (anchors.length >= 2) out.push({ anchors, closed: ln.closed, length });
    }
  } else {
    const loops = traceContours(bin, W, H, { epsilonArea: Math.max(1.5, tol * tol * 0.6), minPerimeter: P.minLenPx });
    for (const loop of loops) {
      const length = polyLen(loop, false);
      const anchors = fitCurve(loop, { closed: true, tol, cornerDeg: 50, cornerWin });
      if (anchors.length >= 2) out.push({ anchors, closed: true, length });
    }
  }
  return out;
}

/**
 * 画像 → パス。
 * @param {{data:Uint8ClampedArray,width:number,height:number}} img RGBA
 * @param {object} params DEFAULTS のキー
 * @returns {{ W:number, H:number, bin:Uint8Array, paths:Array }}
 */
export function traceImage(img, params = {}) {
  const P = { ...DEFAULTS, ...params };
  const W = img.width, H = img.height;
  const bin = binarize(img, {
    threshold: P.threshold, invert: P.invert,
    mode: P.mode === 'outline' && P.face ? 'face' : 'standard',
    light: P.mode === 'centerline',
  });
  const paths = pathsFromBinary(bin, W, H, P);
  return { W, H, bin, paths };
}
