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

/**
 * 二値化マップを返す（255 = 暗い側 = 線になる側）
 * @param {{data:Uint8ClampedArray, width:number, height:number}} imageData
 * @param {{ threshold?: number, mode?: 'standard'|'face', invert?: boolean, light?: boolean }} opts
 *   light=true: 多数決フィルタを省き、斑点除去も小さくする（中心線モード用。細い線を残す）
 * @returns {Uint8Array} W*H、線側=255、地=0
 */
export function binarize(imageData, opts = {}) {
  const threshold = opts.threshold ?? 128;
  const mode = opts.mode ?? 'standard';
  const light = !!opts.light;
  const { data, width: W, height: H } = imageData;
  const N = W * H;

  let blurred;
  if (mode === 'face' && !light) {
    blurred = faceGray(data, W, H);
  } else {
    const gray = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const b = i * 4;
      gray[i] = 0.299 * data[b] + 0.587 * data[b + 1] + 0.114 * data[b + 2];
    }
    blurred = blurSep(gray, W, H, gaussKernel(light ? 0.8 : BLUR_SIGMA));
  }

  const bin = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (blurred[i] < threshold) bin[i] = 255;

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

  // 小さな斑点（白の中の黒、黒の中の白）を反転して消す
  removeSpecks(bin, W, H, light ? 6 : Math.max(9, MIN_SPECK_FRAC * N));
  if (opts.invert) for (let i = 0; i < N; i++) bin[i] = bin[i] ? 0 : 255;
  return bin;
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
