// threshold.js — しきい値二値化（DOM非依存。Web Worker からも node のテストからも使える）
//
// Photo2wire/js/threshold.js から移植し、WireTemplate 用に整理した:
//   ・被写体マスク・境界抽出（thresholdEdges）は使わないので省いた
//   ・invert（明暗反転）と light（細い線を消さない軽いノイズ除去）を追加
//   ・imageData は { data(RGBA), width, height } の素朴なオブジェクトでよい
//
// モード:
//   'standard' 動物・風景: 通常の輝度で二値化
//   'face'     似顔絵: 強めのぼかし + 「絶対的に暗い所」と「周囲より局所的に暗い所」の併用 +
//              赤み（唇）を暗く残す。広い影は拾わず、眉・鼻の影・髪・瞳を残す

// 似顔絵モードの調整定数
const FACE_PREBLUR = 3.5;      // 顔用の強めのぼかし（皺の影を消す）
const FACE_ABS_GAMMA = 0.6;    // 絶対的な暗さの判定（小さいほど本当に暗い所だけ拾う）
const FACE_LOCAL_GAMMA = 1.15; // 局所的な暗さの判定の効き方
const FACE_LOCAL_GAIN = 1.35;  // 局所判定の全体の明るさ（大きいほど拾いにくい）
const LIP_CR_BASE = 140;       // これを超える赤み（Cr）を暗くする
const LIP_DARKEN = 2.2;        // 赤みを暗くする強さ

const BLUR_SIGMA = 1.5;        // 標準モードの二値化前ノイズ除去ぼかし
const MIN_SPECK_FRAC = 0.0003; // これ未満（画面全体に対する面積比）の白/黒の斑点は反転して消す（元は 0.0008）

// 背景のならし（flatten）の調整定数
const FLAT_MIN_BLOCK = 8;      // 背景推定の最大値ブロックの最小サイズ（px）
const FLAT_MAX_BLOCK = 24;     // 同・最大サイズ。ブロックより太い線は背景に溶けるので、画像が大きいときは大きく取る
const FLAT_MIN_BG_FRAC = 0.2;  // 背景がこの割合（背景の最大値に対して）より暗い所は「紙ではない」として白扱い
// 自動しきい値の調整定数
const AUTO_MIN_SEP = 0.5;      // 大津の分離度（クラス間分散/全分散）がこれ未満なら二峰性が弱いとみなす
const AUTO_FALLBACK_FLAT = 0.8 * 255; // 二峰性が弱いときのしきい値（ならし後: 紙=255 の 8 割）
const AUTO_MIN = 40, AUTO_MAX = 235;  // 自動しきい値の範囲
const HYST_MAX_DELTA = 40;     // ヒステリシスの「やや薄い」幅の上限

/**
 * 大津の方法。hist は 256 要素のヒストグラム。
 * 返り値 t は「値 < t が暗い側」になる分割位置（1..255）。
 */
export function otsu(hist) {
  return otsuEx(hist).t;
}

/** otsu に加えて分離度 sep（クラス間分散 / 全分散。0..1、二峰性が強いほど 1 に近い）も返す。 */
export function otsuEx(hist) {
  let total = 0, sumAll = 0;
  for (let i = 0; i < 256; i++) { total += hist[i]; sumAll += i * hist[i]; }
  if (total <= 0) return { t: 128, sep: 0 };
  let w0 = 0, sum0 = 0, bestVar = -1, bestT = 128;
  for (let t = 1; t < 256; t++) { // t 未満をクラス0（暗い側）とする
    w0 += hist[t - 1]; sum0 += (t - 1) * hist[t - 1];
    const w1 = total - w0;
    if (w0 === 0 || w1 === 0) continue;
    const m0 = sum0 / w0, m1 = (sumAll - sum0) / w1;
    const v = w0 * w1 * (m0 - m1) * (m0 - m1);
    if (v > bestVar) { bestVar = v; bestT = t; }
  }
  const mean = sumAll / total;
  let varAll = 0;
  for (let i = 0; i < 256; i++) varAll += hist[i] * (i - mean) * (i - mean);
  const sep = varAll > 0 && bestVar >= 0 ? (bestVar / total) / varAll : 0;
  return { t: bestT, sep };
}

/**
 * 値マップ（0..255 の Float32Array）から自動しきい値を決める。
 * 大津の方法。二峰性が弱い（ほぼ紙だけ・ほぼ無地）ときは固定値にする。
 * @param {boolean} flattened 背景をならした画像か（紙 = 255 なので固定値を高めにする）
 * @returns {{ t:number, sep:number, fallback:boolean }}
 */
export function autoThreshold(values, flattened = false) {
  const hist = new Float64Array(256);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    hist[v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0]++;
  }
  const { t, sep } = otsuEx(hist);
  const fallback = sep < AUTO_MIN_SEP;
  const base = fallback ? (flattened ? AUTO_FALLBACK_FLAT : 128) : t;
  return { t: Math.max(AUTO_MIN, Math.min(AUTO_MAX, base)), sep, fallback };
}

/**
 * 背景のならし: 大きなスケールの明るさ（紙の照明ムラ）を推定して割る。紙の白 ≈ 255、ペン線は暗いまま。
 *   1. ブロック最大値でダウンサンプル（線は細いのでブロック内の最大値は紙の明るさ）
 *   2. 3x3 の最大値で広げ（ブロックより少し太い線を救う）、箱型ぼかしでなめらかに
 *   3. 双線形補間で元の大きさに戻す
 *   4. 元の値 / 背景 × 255（255 で頭打ち）
 * 背景が暗い所（紙の外の暗い机など）はノイズが増幅されるので白扱いにする。
 * 限界: ブロック（画像の 1/40 程度）より広い塗りつぶしは背景とみなされて消える。
 * @param {Float32Array} gray 0..255
 * @returns {Float32Array} 0..255
 */
export function flattenBackground(gray, W, H) {
  const B = Math.max(FLAT_MIN_BLOCK, Math.min(FLAT_MAX_BLOCK, Math.round(Math.min(W, H) / 40)));
  const gw = Math.ceil(W / B), gh = Math.ceil(H / B);
  let g = new Float32Array(gw * gh);
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gw; bx++) {
      let m = 0;
      const y1 = Math.min(H, (by + 1) * B), x1 = Math.min(W, (bx + 1) * B);
      for (let y = by * B; y < y1; y++) {
        const row = y * W;
        for (let x = bx * B; x < x1; x++) if (gray[row + x] > m) m = gray[row + x];
      }
      g[by * gw + bx] = m;
    }
  }
  // 3x3 最大値
  const dil = new Float32Array(g.length);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.max(0, Math.min(gh - 1, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const v = g[yy * gw + Math.max(0, Math.min(gw - 1, x + dx))];
          if (v > m) m = v;
        }
      }
      dil[y * gw + x] = m;
    }
  }
  g = boxBlurLarge(dil, gw, gh, 2, 2);
  let gmax = 0;
  for (let i = 0; i < g.length; i++) if (g[i] > gmax) gmax = g[i];
  const minBg = Math.max(12, FLAT_MIN_BG_FRAC * gmax);

  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, Math.min(gh - 1, (y + 0.5) / B - 0.5));
    const y0 = fy | 0, y1 = Math.min(gh - 1, y0 + 1), ay = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.max(0, Math.min(gw - 1, (x + 0.5) / B - 0.5));
      const x0 = fx | 0, x1 = Math.min(gw - 1, x0 + 1), ax = fx - x0;
      const top = g[y0 * gw + x0] + (g[y0 * gw + x1] - g[y0 * gw + x0]) * ax;
      const bot = g[y1 * gw + x0] + (g[y1 * gw + x1] - g[y1 * gw + x0]) * ax;
      const bg = top + (bot - top) * ay;
      const i = y * W + x;
      out[i] = bg < minBg ? 255 : Math.min(255, (gray[i] / bg) * 255);
    }
  }
  return out;
}

/**
 * 二値化マップを返す（255 = 暗い側 = 線になる側）
 * @param {{data:Uint8ClampedArray, width:number, height:number}} imageData
 * @param {{ threshold?: number, mode?: 'standard'|'face', invert?: boolean, light?: boolean,
 *           flatten?: boolean, auto?: boolean, thrOffset?: number, hyst?: boolean, hystDelta?: number,
 *           ignoreBorderPx?: number, close?: boolean }} opts
 *   light=true: 多数決フィルタを省き、斑点除去も小さくする（中心線モード用。細い線を残す）
 *   flatten=true: 照明ムラをならす（背景で割る。紙 = 255 になる）。似顔絵モードでは無効
 *   auto=true: しきい値を大津の方法で自動決定し、thrOffset（−60..+60 程度）を足す。threshold は使わない。似顔絵モードでは無効
 *   hyst=true: ヒステリシス。しきい値より暗い画素（強）につながる、しきい値+hystDelta までの画素（弱）も線にする。
 *     hystDelta の既定は min(40, 0.5*(255-しきい値))
 *   ignoreBorderPx: 画像の縁のこの幅を地（線なし）にする（紙の端の影などを拾わない）
 *   close=true: 3x3 のクロージング（1px 膨張→収縮）でかすれた隙間を埋める（中心線モード用）
 * @returns {Uint8Array} W*H、線側=255、地=0
 */
export function binarize(imageData, opts = {}) {
  return binarizeEx(imageData, opts).bin;
}

/** binarize に加えて、実際に使ったしきい値も返す。 */
export function binarizeEx(imageData, opts = {}) {
  const mode = opts.mode ?? 'standard';
  const light = !!opts.light;
  const { data, width: W, height: H } = imageData;
  const N = W * H;
  const faceMode = mode === 'face' && !light;

  let blurred;
  if (faceMode) {
    blurred = faceGray(data, W, H);
  } else {
    const gray = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const b = i * 4;
      gray[i] = 0.299 * data[b] + 0.587 * data[b + 1] + 0.114 * data[b + 2];
    }
    blurred = blurSep(gray, W, H, gaussKernel(light ? 0.8 : BLUR_SIGMA));
    if (opts.flatten) blurred = flattenBackground(blurred, W, H);
  }

  let threshold = opts.threshold ?? 128;
  if (opts.auto && !faceMode) {
    threshold = autoThreshold(blurred, !!opts.flatten).t + (opts.thrOffset ?? 0);
  }
  threshold = Math.max(1, Math.min(254, threshold));

  const bin = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (blurred[i] < threshold) bin[i] = 255;

  if (opts.hyst) {
    // 強い画素から、弱い画素（8近傍でつながるもの）へ広げる
    const delta = opts.hystDelta ?? Math.min(HYST_MAX_DELTA, 0.5 * (255 - threshold));
    const weakLimit = threshold + Math.max(0, delta);
    const queue = new Int32Array(N);
    let head = 0, tail = 0;
    for (let i = 0; i < N; i++) if (bin[i]) queue[tail++] = i;
    while (head < tail) {
      const cur = queue[head++];
      const cy = (cur / W) | 0, cx = cur - cy * W;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = cy + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = cx + dx;
          if (xx < 0 || xx >= W) continue;
          const ni = yy * W + xx;
          if (!bin[ni] && blurred[ni] < weakLimit) { bin[ni] = 255; queue[tail++] = ni; }
        }
      }
    }
  }

  if (opts.close) closeBin(bin, W, H);

  if (!light) {
    // 3x3 多数決フィルタ2回でギザつき・孤立画素を除去
    for (let pass = 0; pass < 2; pass++) {
      const next = bin.slice();
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const i = y * W + x;
          let dark = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) if (bin[i + dy * W + dx]) dark++;
          }
          next[i] = dark >= 5 ? 255 : 0;
        }
      }
      bin.set(next);
    }
  }

  const border = Math.max(0, Math.round(opts.ignoreBorderPx ?? 0));
  if (border) clearBorder(bin, W, H, border);
  // 小さな斑点（白の中の黒、黒の中の白）を反転して消す
  removeSpecks(bin, W, H, light ? 6 : Math.max(9, MIN_SPECK_FRAC * N));
  if (opts.invert) for (let i = 0; i < N; i++) bin[i] = bin[i] ? 0 : 255;
  if (border) clearBorder(bin, W, H, border);
  return { bin, threshold };
}

// 画像の縁の幅 b の帯を 0（地）にする
function clearBorder(bin, W, H, b) {
  for (let y = 0; y < H; y++) {
    if (y < b || y >= H - b) { bin.fill(0, y * W, (y + 1) * W); continue; }
    bin.fill(0, y * W, y * W + Math.min(W, b));
    bin.fill(0, y * W + Math.max(0, W - b), (y + 1) * W);
  }
}

// 3x3 クロージング（膨張 → 収縮）。膨張は範囲外を 0、収縮は範囲外を 1 とみなして、画像の縁で形が削れないようにする
function closeBin(bin, W, H) {
  const N = W * H;
  const tmp = new Uint8Array(N), dil = new Uint8Array(N);
  // 膨張: 横 → 縦
  for (let y = 0; y < H; y++) {
    const r = y * W;
    for (let x = 0; x < W; x++) tmp[r + x] = (bin[r + x] || (x > 0 && bin[r + x - 1]) || (x < W - 1 && bin[r + x + 1])) ? 1 : 0;
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      dil[i] = (tmp[i] || (y > 0 && tmp[i - W]) || (y < H - 1 && tmp[i + W])) ? 1 : 0;
    }
  }
  // 収縮: 横 → 縦
  for (let y = 0; y < H; y++) {
    const r = y * W;
    for (let x = 0; x < W; x++) tmp[r + x] = (dil[r + x] && (x === 0 || dil[r + x - 1]) && (x === W - 1 || dil[r + x + 1])) ? 1 : 0;
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      bin[i] = (tmp[i] && (y === 0 || tmp[i - W]) && (y === H - 1 || tmp[i + W])) ? 255 : 0;
    }
  }
}

// 似顔絵用のグレースケール（Photo2wire と同じ。マスクなし版）
function faceGray(data, W, H) {
  const N = W * H;
  const Y = new Float32Array(N);
  const CR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const b = i * 4;
    const y = 0.299 * data[b] + 0.587 * data[b + 1] + 0.114 * data[b + 2];
    Y[i] = y;
    CR[i] = 128 + (data[b] - y) * 0.713;
  }
  const ysm = blurSep(Y, W, H, gaussKernel(FACE_PREBLUR));
  const radius = Math.max(24, Math.round(Math.min(W, H) / 10));
  const avg = boxBlurLarge(ysm, W, H, radius);

  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const yAbs = 255 * Math.pow(ysm[i] / 255, FACE_ABS_GAMMA);
    const ratio = Math.max(0, Math.min(2, (ysm[i] + 4) / (avg[i] + 4)));
    const yLocal = FACE_LOCAL_GAIN * 255 * Math.pow(ratio * 0.5, FACE_LOCAL_GAMMA);
    let v = Math.min(yAbs, yLocal);
    v -= Math.max(0, CR[i] - LIP_CR_BASE) * LIP_DARKEN;
    out[i] = Math.max(0, Math.min(255, v));
  }
  return out;
}

// 面積が minSize 未満の連結成分（4近傍・同値）を反転して消す
function removeSpecks(bin, W, H, minSize) {
  const N = W * H;
  const seen = new Uint8Array(N);
  const queue = new Int32Array(N);
  for (let start = 0; start < N; start++) {
    if (seen[start]) continue;
    const val = bin[start];
    let head = 0, tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    while (head < tail) {
      const cur = queue[head++];
      const cy = (cur / W) | 0, cx = cur - cy * W;
      if (cy > 0) { const ni = cur - W; if (!seen[ni] && bin[ni] === val) { seen[ni] = 1; queue[tail++] = ni; } }
      if (cy < H - 1) { const ni = cur + W; if (!seen[ni] && bin[ni] === val) { seen[ni] = 1; queue[tail++] = ni; } }
      if (cx > 0) { const ni = cur - 1; if (!seen[ni] && bin[ni] === val) { seen[ni] = 1; queue[tail++] = ni; } }
      if (cx < W - 1) { const ni = cur + 1; if (!seen[ni] && bin[ni] === val) { seen[ni] = 1; queue[tail++] = ni; } }
    }
    if (tail < minSize) {
      const inv = val ? 0 : 255;
      for (let q = 0; q < tail; q++) bin[queue[q]] = inv;
    }
  }
}

function gaussKernel(sigma) {
  const radius = Math.ceil(3 * sigma);
  const kern = new Float32Array(2 * radius + 1);
  let sum = 0;
  for (let i = 0; i < kern.length; i++) {
    const x = i - radius;
    kern[i] = Math.exp(-(x * x) / (2 * sigma * sigma));
    sum += kern[i];
  }
  for (let i = 0; i < kern.length; i++) kern[i] /= sum;
  return kern;
}

function blurSep(src, W, H, kernel) {
  const radius = (kernel.length - 1) / 2;
  const tmp = new Float32Array(W * H);
  const dst = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let j = 0; j < kernel.length; j++) {
        const sx = Math.max(0, Math.min(W - 1, x + j - radius));
        v += src[y * W + sx] * kernel[j];
      }
      tmp[y * W + x] = v;
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let j = 0; j < kernel.length; j++) {
        const sy = Math.max(0, Math.min(H - 1, y + j - radius));
        v += tmp[sy * W + x] * kernel[j];
      }
      dst[y * W + x] = v;
    }
  }
  return dst;
}

// 大きな窓の箱型ぼかし（複数回で近似ガウス）。Photo2wire/posterize.js の boxBlurLarge と同じ
function boxBlurLarge(src, W, H, radius, iters = 2) {
  let cur = Float32Array.from(src);
  for (let it = 0; it < iters; it++) {
    const tmp = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let sum = 0;
      for (let x = -radius; x <= radius; x++) sum += cur[row + Math.max(0, Math.min(W - 1, x))];
      for (let x = 0; x < W; x++) {
        tmp[row + x] = sum / (2 * radius + 1);
        const addX = Math.max(0, Math.min(W - 1, x + radius + 1));
        const subX = Math.max(0, Math.min(W - 1, x - radius));
        sum += cur[row + addX] - cur[row + subX];
      }
    }
    const dst = new Float32Array(W * H);
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let y = -radius; y <= radius; y++) sum += tmp[Math.max(0, Math.min(H - 1, y)) * W + x];
      for (let y = 0; y < H; y++) {
        dst[y * W + x] = sum / (2 * radius + 1);
        const addY = Math.max(0, Math.min(H - 1, y + radius + 1));
        const subY = Math.max(0, Math.min(H - 1, y - radius));
        sum += tmp[addY * W + x] - tmp[subY * W + x];
      }
    }
    cur = dst;
  }
  return cur;
}
