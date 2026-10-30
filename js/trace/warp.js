// warp.js — 紙の四隅の自動検出と射影変換（パース補正）（DOM非依存）
//
// 写真に写った紙（四角形）を、真上から見た長方形の画像に直す。
//   detectPaperQuad(img)         … 明るい紙と暗い背景を大津の方法で分け、最大の明るい領域の四隅を求める
//   homography(src4, dst4)       … 4点 → 4点の射影変換（3x3 行列、行優先の長さ9配列）
//   applyH(H, x, y)              … 行列で点を変換
//   warpQuad(img, quad, w, h)    … 四角形 quad を w×h の長方形に写した画像（逆写像 + 双線形補間）
//   rectify(img, quad, mmW, mmH, maxPx) … 用紙寸法（mm）から出力サイズを決めて補正。{ img, pxPerMm }
// 画像は { data(RGBA の Uint8ClampedArray), width, height } の素朴なオブジェクトでよい。
// 四隅 quad は [[x,y] ×4] で、並びは 左上・右上・右下・左下（TL, TR, BR, BL）。座標は元画像の画素
// （画素の角が整数）。

import { otsu } from './threshold.js';

const DETECT_LONG_EDGE = 300; // 検出は長辺をこの程度に縮小して行う
const MIN_PAPER_FRAC = 0.15;  // 紙の領域が画像のこの割合未満なら「見つからない」

/**
 * 紙の四隅を自動検出する。
 * 明るい紙と暗い背景を大津の方法で2値化し、最大の明るい連結領域（4近傍）を紙とみなす。
 * 四隅は領域の画素の x+y と x−y の極値から取る（左上 = x+y 最小、右下 = 最大、右上 = x−y 最大、左下 = 最小）。
 * 限界: 紙が45°近くまで大きく回転していると極値が角にならない（UI の四隅ハンドルで直す）。
 * @returns {Array<[number,number]>|null} [TL,TR,BR,BL]。紙らしい領域がなければ null（全面を使う）
 */
export function detectPaperQuad(img) {
  const { data, width: W, height: H } = img;
  if (!(W > 1 && H > 1)) return null;
  const s = Math.max(1, Math.max(W, H) / DETECT_LONG_EDGE);
  const dw = Math.max(2, Math.round(W / s)), dh = Math.max(2, Math.round(H / s));
  const sx = W / dw, sy = H / dh; // 縮小1画素あたりの元画素数

  // 面積平均で縮小した輝度
  const sum = new Float32Array(dw * dh), cnt = new Uint16Array(dw * dh);
  for (let y = 0; y < H; y++) {
    const dy = Math.min(dh - 1, (y / sy) | 0);
    for (let x = 0; x < W; x++) {
      const dx = Math.min(dw - 1, (x / sx) | 0);
      const b = (y * W + x) * 4, k = dy * dw + dx;
      sum[k] += 0.299 * data[b] + 0.587 * data[b + 1] + 0.114 * data[b + 2];
      cnt[k]++;
    }
  }
  const lum = new Float32Array(dw * dh);
  const hist = new Float64Array(256);
  for (let k = 0; k < lum.length; k++) {
    lum[k] = cnt[k] ? sum[k] / cnt[k] : 0;
    hist[Math.min(255, Math.max(0, Math.round(lum[k])))]++;
  }
  const t = otsu(hist); // 輝度 >= t が明るい側（紙）
  const bright = new Uint8Array(dw * dh);
  for (let k = 0; k < bright.length; k++) if (lum[k] >= t) bright[k] = 1;

  // 最大の明るい連結領域（4近傍）
  const label = new Int32Array(dw * dh);
  const queue = new Int32Array(dw * dh);
  let bestId = 0, bestSize = 0, id = 0;
  for (let st = 0; st < bright.length; st++) {
    if (!bright[st] || label[st]) continue;
    id++;
    let head = 0, tail = 0;
    queue[tail++] = st; label[st] = id;
    while (head < tail) {
      const cur = queue[head++];
      const cy = (cur / dw) | 0, cx = cur - cy * dw;
      if (cy > 0 && bright[cur - dw] && !label[cur - dw]) { label[cur - dw] = id; queue[tail++] = cur - dw; }
      if (cy < dh - 1 && bright[cur + dw] && !label[cur + dw]) { label[cur + dw] = id; queue[tail++] = cur + dw; }
      if (cx > 0 && bright[cur - 1] && !label[cur - 1]) { label[cur - 1] = id; queue[tail++] = cur - 1; }
      if (cx < dw - 1 && bright[cur + 1] && !label[cur + 1]) { label[cur + 1] = id; queue[tail++] = cur + 1; }
    }
    if (tail > bestSize) { bestSize = tail; bestId = id; }
  }
  if (bestSize < MIN_PAPER_FRAC * dw * dh) return null;

  // 照明ムラで紙の片側が暗いと、そこが Otsu の明るい側から外れて角が欠ける。
  // 最大領域から「背景平均としきい値の中間」以上の画素へ広げる（ヒステリシス）
  let bgSum = 0, bgN = 0;
  for (let k = 0; k < lum.length; k++) if (lum[k] < t) { bgSum += lum[k]; bgN++; }
  if (bgN) {
    const tLow = (bgSum / bgN + t) / 2;
    let head = 0, tail = 0;
    for (let k = 0; k < label.length; k++) if (label[k] === bestId) queue[tail++] = k;
    while (head < tail) {
      const cur = queue[head++];
      const cy = (cur / dw) | 0, cx = cur - cy * dw;
      const nb = [cy > 0 ? cur - dw : -1, cy < dh - 1 ? cur + dw : -1, cx > 0 ? cur - 1 : -1, cx < dw - 1 ? cur + 1 : -1];
      for (const n of nb) {
        if (n < 0 || label[n] === bestId || lum[n] < tLow) continue;
        label[n] = bestId; queue[tail++] = n;
      }
    }
  }

  // 極値の画素（画素の角を座標にする: TL=(x,y) TR=(x+1,y) BR=(x+1,y+1) BL=(x,y+1)）
  let minS = Infinity, maxS = -Infinity, minD = Infinity, maxD = -Infinity;
  let tl = null, br = null, tr = null, bl = null;
  for (let k = 0; k < label.length; k++) {
    if (label[k] !== bestId) continue;
    const y = (k / dw) | 0, x = k - y * dw;
    const a = x + y, d = x - y;
    if (a < minS) { minS = a; tl = [x, y]; }
    if (a > maxS) { maxS = a; br = [x + 1, y + 1]; }
    if (d > maxD) { maxD = d; tr = [x + 1, y]; }
    if (d < minD) { minD = d; bl = [x, y + 1]; }
  }
  const up = (p) => [Math.max(0, Math.min(W, p[0] * sx)), Math.max(0, Math.min(H, p[1] * sy))];
  const quad = [up(tl), up(tr), up(br), up(bl)];
  // 四角形の面積が小さすぎる・向きがおかしいときは使わない
  if (quadArea(quad) < 0.1 * W * H) return null;
  return quad;
}

// 符号つき面積（画面座標で TL→TR→BR→BL が時計回りなら正）
function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p = q[i], r = q[(i + 1) % 4];
    a += p[0] * r[1] - r[0] * p[1];
  }
  return a / 2;
}

/**
 * 4点 → 4点の射影変換（ホモグラフィ）。h33 = 1 として 8 元連立方程式を部分ピボット選択のガウス消去で解く。
 * @returns {number[]|null} 長さ9の行優先 3x3 行列。点が一直線上などで解けなければ null
 */
export function homography(src4, dst4) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src4[i], [u, v] = dst4[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  const n = 8;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    if (p !== c) { const t = A[p]; A[p] = A[c]; A[c] = t; }
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      if (f === 0) continue;
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = new Array(8);
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r][n];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * h[k];
    h[r] = s / A[r][r];
  }
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/** 行列 H で点 (x,y) を変換する。 */
export function applyH(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/**
 * 四角形 quad（TL,TR,BR,BL）を outW×outH の長方形に写した画像を返す。
 * 出力の各画素の中心を逆写像で元画像に戻し、双線形補間で色を取る（範囲外は端の色で埋める）。
 */
export function warpQuad(img, quad, outW, outH) {
  outW = Math.max(1, Math.round(outW)); outH = Math.max(1, Math.round(outH));
  const { data, width: W, height: H } = img;
  const Hm = homography([[0, 0], [outW, 0], [outW, outH], [0, outH]], quad); // 出力 → 元画像
  const out = new Uint8ClampedArray(outW * outH * 4);
  if (!Hm) { out.fill(255); return { data: out, width: outW, height: outH }; }
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = Hm;
  for (let y = 0; y < outH; y++) {
    const py = y + 0.5;
    const rx = h1 * py + h2, ry = h4 * py + h5, rw = h7 * py + h8;
    for (let x = 0; x < outW; x++) {
      const px = x + 0.5;
      const w = h6 * px + rw;
      // 元画像の座標（画素の角が整数）→ 画素中心基準へ
      let fx = (h0 * px + rx) / w - 0.5, fy = (h3 * px + ry) / w - 0.5;
      if (fx < 0) fx = 0; else if (fx > W - 1) fx = W - 1;
      if (fy < 0) fy = 0; else if (fy > H - 1) fy = H - 1;
      const x0 = fx | 0, y0 = fy | 0;
      const x1 = x0 + 1 < W ? x0 + 1 : x0, y1 = y0 + 1 < H ? y0 + 1 : y0;
      const ax = fx - x0, ay = fy - y0;
      const i00 = (y0 * W + x0) * 4, i10 = (y0 * W + x1) * 4, i01 = (y1 * W + x0) * 4, i11 = (y1 * W + x1) * 4;
      const o = (y * outW + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = data[i00 + c] + (data[i10 + c] - data[i00 + c]) * ax;
        const bot = data[i01 + c] + (data[i11 + c] - data[i01 + c]) * ax;
        out[o + c] = top + (bot - top) * ay + 0.5;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, width: outW, height: outH };
}

/**
 * 用紙の寸法（mm）から出力サイズを決めて補正する。
 * 1mm あたりの画素数は「元画像での四角形の大きさ相当（それ以上に拡大しても情報は増えない）」と
 * 「長辺が maxPx 以下」の小さい方。quad が null のときは画像全体を使う。
 * @returns {{ img:{data,width,height}, pxPerMm:number }}
 */
export function rectify(img, quad, mmW, mmH, maxPx = 1600) {
  const q = quad || [[0, 0], [img.width, 0], [img.width, img.height], [0, img.height]];
  const d = (a, b) => Math.hypot(q[a][0] - q[b][0], q[a][1] - q[b][1]);
  // 元画像での四角形の辺の長さ（上下・左右の平均）から、素の解像度（px/mm）を見積もる
  const nativeW = (d(0, 1) + d(3, 2)) / 2, nativeH = (d(0, 3) + d(1, 2)) / 2;
  const native = Math.max(nativeW / mmW, nativeH / mmH);
  const cap = maxPx / Math.max(mmW, mmH);
  const pxPerMm = Math.max(0.05, Math.min(cap, native > 0 ? native : cap));
  const outW = Math.max(1, Math.round(mmW * pxPerMm)), outH = Math.max(1, Math.round(mmH * pxPerMm));
  return { img: warpQuad(img, q, outW, outH), pxPerMm: outW / mmW };
}
