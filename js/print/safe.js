// safe.js — 印刷の「安全域」と印刷補正の計算（DOM非依存。util.js 以外は import しない。テストからも読み込まれる）
//
// なぜ安全域が要るか:
//   印刷ページを用紙いっぱい（フチなし）にすると、プリンターの印字不可領域（機種により3〜6mm）や
//   iPhone(Safari) が自動で付けるヘッダー・フッター（URL・日付）のぶんだけ、ブラウザ/プリンターが
//   ページ全体を「用紙に合わせて」縮小してしまい、100mm が 87mm などで出る。
//   そこで印刷する内容を、用紙から上下左右にたっぷり余白を取った「安全域」の中だけに置き、
//   @page { margin } も同じ値にして、縮小がかからないようにする。
//   それでも端末ごとに残る縮小は、100mm バーの実測値から作る「印刷補正」で打ち消す。
//
// 安全余白は端末ごとに変えられる（getSafe）。iPhone/iPad は印刷時にヘッダー/フッターや独自の余白を
// 足すので上下を広めに、プリンターがもっと広く印刷できる人は狭くできる。ブラウザからプリンターの
// 印刷可能領域は分からないので、端末ごとに localStorage へ保存する（プロジェクトには保存しない）。
// 編集画面の余白の点線も、注記・タイトルの既定位置も、ここから決まる
// （実効余白 = 辺ごとに max(ユーザー余白, 端末の安全余白)）。
//
// 安全余白を使う関数は最後の引数 safe（{left,right,top,bottom}）を省略すると getSafe() を使う
// （テストでは明示的に渡せる）。

import { storageGet, storageSet, storageRemove } from '../util.js';

export const SAFE_MIN = 3, SAFE_MAX = 40;         // 端末の安全余白として受け付ける範囲(mm)
export const SAFE_DEFAULT = { lr: 15, tb: 20 };   // 標準（Mac・Windows・Android など）
export const SAFE_DEFAULT_IOS = { lr: 15, tb: 25 };   // iPhone / iPad（Safari が上下にヘッダー/フッターを足す）
export const MIN_MARGIN = 3;        // ドキュメント余白入力の下限
export const DEFAULT_MARGIN = 20;   // 新規ドキュメントの既定余白
export const PAGE_SLACK = 2;        // ページ枠の高さを用紙の安全域より少し(mm)小さくし、丸め誤差で空白ページが出るのを防ぐ
export const CALIB_MIN = 80, CALIB_MAX = 120;   // 100mm バーの実測値として受け付ける範囲(mm)
const SAFE_KEY = 'wiretemplate.printmargin.v1';

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

// iPhone / iPad か。iPadOS 13 以降の Safari は UA が Macintosh なので、タッチ点数で見分ける
export function isIOSDevice(ua = '', maxTouchPoints = 0) {
  if (/iPhone|iPad|iPod/.test(ua)) return true;
  return /Macintosh/.test(ua) && maxTouchPoints > 1;
}

// UA に応じた標準の安全余白 { lr, tb }
export function defaultSafe(ua, maxTouchPoints) {
  return { ...(isIOSDevice(ua, maxTouchPoints) ? SAFE_DEFAULT_IOS : SAFE_DEFAULT) };
}

// 安全余白の 1 値を 3〜40mm に丸める（数でなければ d）。0.1mm 刻み
export function clampSafe(v, d) {
  const n = parseFloat(v);
  if (!isFinite(n)) return d;
  return Math.round(Math.min(SAFE_MAX, Math.max(SAFE_MIN, n)) * 10) / 10;
}

const toSafe = (lr, tb) => ({ left: lr, right: lr, top: tb, bottom: tb });

let cache = null;
const listeners = new Set();

function loadSafe() {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const d = defaultSafe(nav ? nav.userAgent : '', nav ? nav.maxTouchPoints : 0);
  let lr = d.lr, tb = d.tb;
  try {
    const o = JSON.parse(storageGet(SAFE_KEY) || 'null');
    if (o && typeof o === 'object') { lr = clampSafe(o.lr, d.lr); tb = clampSafe(o.tb, d.tb); }
  } catch (e) { /* 壊れた保存値は標準にする */ }
  return { ...toSafe(lr, tb), lr, tb };
}

// この端末の安全余白 { left, right, top, bottom, lr, tb }（mm）。毎回 localStorage は読まない
export function getSafe() {
  if (!cache) cache = loadSafe();
  return cache;
}
// 保存して通知する。値は 3〜40 に丸める（数でなければ現在値のまま）。返り値: 保存後の値
export function setSafe({ lr, tb }) {
  const cur = getSafe();
  const nlr = clampSafe(lr, cur.lr), ntb = clampSafe(tb, cur.tb);
  storageSet(SAFE_KEY, JSON.stringify({ lr: nlr, tb: ntb }));
  cache = { ...toSafe(nlr, ntb), lr: nlr, tb: ntb };
  for (const fn of listeners) fn(cache);
  return cache;
}
// 標準（UA 別）に戻す
export function resetSafe() {
  storageRemove(SAFE_KEY);
  cache = null;
  const s = getSafe();
  for (const fn of listeners) fn(s);
  return s;
}
export function onSafeChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
// テスト用: 保存値を読み直す
export function _reloadSafe() { cache = null; return getSafe(); }

// 左右上下ごとの実効余白（mm）= max(ユーザー余白, 安全余白)
export function pageMargins(page, safe = getSafe()) {
  const m = num(+page.margin, 0);
  return {
    left: Math.max(m, safe.left), right: Math.max(m, safe.right),
    top: Math.max(m, safe.top), bottom: Math.max(m, safe.bottom),
  };
}

// 実効余白の内側（内容を置ける範囲）。{minX,minY,maxX,maxY}。paper = {w,h}
export function contentBox(paper, page, safe = getSafe()) {
  const m = pageMargins(page, safe);
  return { minX: m.left, minY: m.top, maxX: paper.w - m.right, maxY: paper.h - m.bottom };
}

// 印刷の安全域（用紙 - 安全余白）。{x,y,w,h}
export function safeArea(paper, safe = getSafe()) {
  return {
    x: safe.left, y: safe.top,
    w: paper.w - safe.left - safe.right, h: paper.h - safe.top - safe.bottom,
  };
}

// 100mm バーの実測値 → 範囲内に丸める（数でなければ 100）
export function clampMeasured(v) {
  const n = +v;
  if (!isFinite(n) || n <= 0) return 100;
  return Math.min(CALIB_MAX, Math.max(CALIB_MIN, n));
}

// 補正倍率（SVG を何倍に拡大して出力するか）。実測 87mm → 100/87 ≈ 1.149
export const correctionFactor = (measured) => 100 / clampMeasured(measured);

// 補正後に「設計上の mm」でとれる 1 ページ分の面積。出力は factor 倍に拡大されるので、安全域 / factor
export function designArea(paper, factor = 1, safe = getSafe()) {
  const a = safeArea(paper, safe);
  return { w: a.w / factor, h: a.h / factor };
}

// 内容の外接矩形 bb が 1 ページに収まるか。収まるなら、そのページが映す設計座標の範囲(viewBox)を返す。
//   補正なし: bb が安全域の内側なら、用紙上の本来の位置のまま（viewBox = 安全域）。
//   補正あり: 映す範囲が安全域/factor に縮むので、bb が収まるよう左上から必要なだけずらす。
// bb が null（内容なし）のときも 1 ページ。返り値: { fits, viewBox:{x,y,w,h} }
export function planSinglePage(bb, paper, factor = 1, tol = 0.3, safe = getSafe()) {
  const sa = safeArea(paper, safe);
  const da = designArea(paper, factor, safe);
  if (!bb) return { fits: true, viewBox: { x: sa.x, y: sa.y, w: da.w, h: da.h } };
  const bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY;
  if (bw > da.w + tol || bh > da.h + tol) return { fits: false, viewBox: null };
  // 左上は安全域の左上。bb が右・下にはみ出すときだけ、bb の右下が収まる位置までずらす
  const x = Math.min(bb.minX, Math.max(sa.x, bb.maxX - da.w));
  const y = Math.min(bb.minY, Math.max(sa.y, bb.maxY - da.h));
  return { fits: true, viewBox: { x, y, w: da.w, h: da.h } };
}
