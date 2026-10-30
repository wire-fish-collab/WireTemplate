// photoplan.js — 写真取り込みダイアログの「紙の四隅・出力サイズ・保存設定」の計算（DOM非依存）
//
//   quadAspect(q)                     … 四角形の縦横比（幅 / 高さ。上下・左右の辺の平均）
//   choosePaperOrient(aspect, pw, ph) … 四角形の縦横比に合う向き（縦 / 横）と、その向きの用紙寸法
//   isConvexQuad(q, minArea)          … 四隅が凸四角形（ホモグラフィが安定する形）か
//   isFullQuad(q, W, H, eps)          … 四隅が画像の四隅とほぼ一致（= 補正しない）か
//   fullQuad(W, H, inset)             … 画像全体（縁から inset の割合だけ内側）の四隅 [TL,TR,BR,BL]
//   aspectDiff(a, b)                  … 縦横比どうしの差（相対。0 = 同じ）
//   sanitizeSettings(o)               … localStorage から読んだ設定を安全な値に直す
// 四隅の並びは warp.js と同じ [TL, TR, BR, BL]。

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** 四角形 q の縦横比（幅 / 高さ）。上下の辺・左右の辺をそれぞれ平均する。 */
export function quadAspect(q) {
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  return h > 0 ? w / h : 1;
}

/**
 * 四角形の縦横比に合う向きを選ぶ。紙の寸法 (pw × ph) は縦横どちらで渡してもよい。
 * @returns {{ orient:'portrait'|'landscape', w:number, h:number }} 縦: w ≤ h、横: w > h
 */
export function choosePaperOrient(aspect, pw, ph) {
  const lo = Math.min(pw, ph), hi = Math.max(pw, ph);
  return aspect > 1 ? { orient: 'landscape', w: hi, h: lo } : { orient: 'portrait', w: lo, h: hi };
}

/** 2つの縦横比の相対差（|a/b − 1|）。 */
export const aspectDiff = (a, b) => (b > 0 ? Math.abs(a / b - 1) : Infinity);

/**
 * 凸四角形か（4辺の向きがすべて同じ回り方で、面積が minArea 以上）。
 * 四隅を交差させたり、一直線に潰したときは false（その形では補正できない）。
 */
export function isConvexQuad(q, minArea = 1) {
  let sign = 0, area = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cr) < 1e-9) return false;
    const s = cr > 0 ? 1 : -1;
    if (sign && s !== sign) return false;
    sign = s;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2 >= minArea;
}

/** 四隅が画像の四隅から eps 画素以内か。 */
export function isFullQuad(q, W, H, eps = 1) {
  const c = [[0, 0], [W, 0], [W, H], [0, H]];
  for (let i = 0; i < 4; i++) if (dist(q[i], c[i]) > eps) return false;
  return true;
}

/** 画像全体の四隅。inset は縁からの割合（0.02 = 2%）。 */
export function fullQuad(W, H, inset = 0) {
  const x = W * inset, y = H * inset;
  return [[x, y], [W - x, y], [W - x, H - y], [x, H - y]];
}

// ── 保存する設定 ──
export const SETTINGS_KEY = 'wt.photo.settings.v1';
const num = (v, lo, hi, d) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

export const DEFAULT_SETTINGS = {
  mode: 'centerline',   // 利用者は線を描いて撮るので、中心線を既定にする
  outSel: 'paper',      // 'paper' | 'custom'
  flat: true,           // 照明ムラを補正（flatten + 自動しきい値 + ヒステリシス）
  off: 0,               // 線の拾い方（−60..+60）
  thr: 128,             // 補正しないときの絶対しきい値
  invert: false,
  face: false,
  smooth: 5,
  minMm: 3,
  strokeMm: 1.2,
  euler: true,
  gapMm: 1.5,
  borderMm: 3,
  keep: false,
};

/** localStorage の JSON 文字列（または読み込み済みオブジェクト）を安全な設定にする。壊れていれば既定値。 */
export function sanitizeSettings(o) {
  if (typeof o === 'string') { try { o = JSON.parse(o); } catch (e) { o = null; } }
  const d = DEFAULT_SETTINGS;
  if (!o || typeof o !== 'object') return { ...d };
  return {
    mode: o.mode === 'outline' ? 'outline' : 'centerline',
    outSel: o.outSel === 'custom' ? 'custom' : 'paper',
    flat: bool(o.flat, d.flat),
    off: Math.round(num(o.off, -60, 60, d.off)),
    thr: Math.round(num(o.thr, 0, 255, d.thr)),
    invert: bool(o.invert, d.invert),
    face: bool(o.face, d.face),
    smooth: Math.round(num(o.smooth, 0, 10, d.smooth)),
    minMm: num(o.minMm, 0, 30, d.minMm),
    strokeMm: num(o.strokeMm, 0.05, 20, d.strokeMm),
    euler: bool(o.euler, d.euler),
    gapMm: num(o.gapMm, 0, 5, d.gapMm),
    borderMm: num(o.borderMm, 0, 15, d.borderMm),
    keep: bool(o.keep, d.keep),
  };
}
