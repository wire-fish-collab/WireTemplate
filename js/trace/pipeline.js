// pipeline.js — 写真 → パス（アンカー列）の変換パイプライン（DOM非依存）
//
// 輪郭モード:   二値化（threshold.js）→ クラック追跡 + 単純化（contour.js）→ ベジェ当てはめ（fit.js）
// 中心線モード: 二値化（細い線を残す軽い設定）→ 細線化・骨格たどり（centerline.js）→ ベジェ当てはめ
// 座標はすべて作業画像の画素（px）。mm への換算は呼び出し側（photodialog.js）で行う。
// Web Worker（worker.js）と、Worker が使えないときの同期実行の両方から呼ばれる。
//
// ── オプション（traceImage / pathsFromBinary の params。すべて省略可。括弧内は既定）──
// 従来からあるもの:
//   mode         'outline' | 'centerline'              ('outline')
//   threshold    0..255。これより暗い画素が線になる      (128)。autoThr が true のときは使わない
//   invert       明暗反転                               (false)
//   face         輪郭モードの似顔絵モード                (false)。flatten / autoThr / hyst は似顔絵では無効
//   smooth       0..10 なめらかさ                       (5)
//   minLenPx     これより短いパスを捨てる（px）          (8)
// 照明ムラ・かすれ対策（threshold.js。写真を紙の四隅で補正したあと向け。どれも既定は OFF = 従来どおり）:
//   flatten      照明ムラを補正する（背景で割って紙 = 255 にそろえる）                 (false)
//   autoThr      しきい値を大津の方法で自動決定する。threshold は無視され、             (false)
//                thrOffset が「自動値からの調整」になる
//   thrOffset    autoThr 時の調整。−60..+60 程度。正で線を多く拾う（明るい側へ）       (0)
//   hyst         ヒステリシス。濃い画素につながる「やや薄い」画素も線に残す            (false)
//   hystDelta    ヒステリシスの「やや薄い」幅。省略時 min(40, 0.5*(255−しきい値))      (自動)
//   ignoreBorderPx 画像の縁のこの幅（px）を無視する（紙の端の影対策）。mm → px は呼び出し側 (0)
//   close        中心線モードで 3x3 クロージングをかけてかすれを埋める。               (自動)
//                省略時は「中心線モードで flatten / autoThr / hyst のどれかが ON」のとき true
// 交差・一筆書き（centerline.js。中心線モードのみ）:
//   junction     近い分岐点を1つの交差点にまとめ、枝の向きを線幅の 2.5 倍離れた所で測り、    (true)
//                最もまっすぐな枝どうしを通り抜けにする。false で従来の素朴な扱い
//   euler        一筆書き優先。骨格全体を最少本数の道に分ける（X 字は通り抜ける）          (false)
//   gapPx        端点どうしをつなぐ最大距離（px）。向きが合う条件は従来どおり。             (自動 = max(6, 3 + tol*2))
// 戻り値: { W, H, bin, paths, info:{ threshold, strokeWidth, count } }
//   paths[i] = { anchors, closed, length(px) }。info.count = paths.length（「12 本」の表示用）、
//   info.threshold = 実際に使ったしきい値、info.strokeWidth = 見積もった線の太さ（px、中心線モードのみ）

import { binarizeEx } from './threshold.js';
import { traceContours } from './contour.js';
import { thinZS, skeletonPolylines, estimateStrokeWidth } from './centerline.js';
import { fitCurve } from '../geom/fit.js';

export const DEFAULTS = {
  mode: 'outline',      // 'outline' | 'centerline'
  threshold: 128,       // 0..255。これより暗い画素が線になる側
  invert: false,
  face: false,          // 輪郭モードの似顔絵モード
  smooth: 5,            // 0..10 なめらかさ（大きいほど少ないアンカーで滑らかに）
  minLenPx: 8,          // これより短い（閉じた形は周長が短い）ものを捨てる
  flatten: false,       // 照明ムラの補正（背景で割る）
  autoThr: false,       // しきい値の自動決定（大津）
  thrOffset: 0,         // autoThr 時の調整
  hyst: false,          // ヒステリシス
  ignoreBorderPx: 0,    // 画像の縁を無視する幅（px）
  close: null,          // null = 自動（中心線モードで新しい二値化オプションが ON のとき true）
  junction: true,       // 中心線: 交差点のまとめと通り抜けの改良
  euler: false,         // 中心線: 一筆書き優先
  gapPx: null,          // 中心線: 端点どうしをつなぐ距離（px）。null = 自動
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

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
  return tracePaths(bin, W, H, params).paths;
}

// pathsFromBinary の本体。線の太さの見積もりも返す
function tracePaths(bin, W, H, params = {}) {
  const P = { ...DEFAULTS, ...params };
  let strokeWidth = null;
  const tol = tolFromSmooth(P.smooth);
  const cornerWin = Math.max(3, tol * 2.5);
  const out = [];
  if (P.mode === 'centerline') {
    const skel = thinZS(bin, W, H);
    const sk = {
      spurPx: Math.max(4, P.minLenPx * 0.6), joinPx: Math.max(6, 3 + tol * 2), smoothIters: 2,
    };
    if (P.gapPx != null && isFinite(P.gapPx)) sk.gapPx = Math.max(0, P.gapPx);
    if (P.junction || P.euler) {
      strokeWidth = estimateStrokeWidth(bin, skel, W, H);
      sk.clusterPx = Math.max(4, 3 * strokeWidth); // 浅い角度(約 30°)の交差は分岐点が線幅の 3〜4 倍離れる
      sk.dirPx = clamp(2.5 * strokeWidth, 10, 24);
      sk.spurPx = Math.max(sk.spurPx, 2.5 * strokeWidth); // 鋭角の頂点(星の先など)にできる短い枝を落とす
      sk.throughDeg3 = 35;
      sk.throughDeg4 = 60;
    }
    sk.euler = !!P.euler;
    const lines = skeletonPolylines(skel, W, H, sk);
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
  return { paths: out, strokeWidth };
}

/**
 * 画像 → パス。
 * @param {{data:Uint8ClampedArray,width:number,height:number}} img RGBA
 * @param {object} params DEFAULTS のキー
 * @returns {{ W:number, H:number, bin:Uint8Array, paths:Array, info:{threshold:number, strokeWidth:number|null, count:number} }}
 */
export function traceImage(img, params = {}) {
  const P = { ...DEFAULTS, ...params };
  const W = img.width, H = img.height;
  const centerline = P.mode === 'centerline';
  const { bin, threshold } = binarizeEx(img, {
    threshold: P.threshold, invert: P.invert,
    mode: P.mode === 'outline' && P.face ? 'face' : 'standard',
    light: centerline,
    flatten: !!P.flatten, auto: !!P.autoThr, thrOffset: P.thrOffset, hyst: !!P.hyst,
    ignoreBorderPx: P.ignoreBorderPx,
    close: centerline && (P.close ?? !!(P.flatten || P.autoThr || P.hyst)),
  });
  const { paths, strokeWidth } = tracePaths(bin, W, H, P);
  return { W, H, bin, paths, info: { threshold, strokeWidth, count: paths.length } };
}
