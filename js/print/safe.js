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
// 【下端の予備 slack】iPhone(Safari) は @page の余白を守る一方、ページ箱を 1% ほど拡大して印刷するらしく、
// 安全域ぴったり(−2mm)の高さだと下端が溢れて 2 枚目に切り出される。そこで、ページ箱の高さを
// 「安全域 − slack」にし、設計範囲・1ページ判定・確認バーの置き場所・編集画面の余白線も slack ぶん内側にする。
// slack も端末ごとに保存する（既定は iOS/iPadOS 12mm、それ以外 2mm、0〜30mm）。
//
// 安全余白を使う関数は最後の引数 safe（{left,right,top,bottom,slack}）を省略すると getSafe() を使う
// （テストでは明示的に渡せる。slack が無い safe は 0 として扱う）。

import { storageGet, storageSet, storageRemove } from '../util.js';

export const SAFE_MIN = 3, SAFE_MAX = 40;         // 端末の安全余白として受け付ける範囲(mm)
export const SAFE_DEFAULT = { lr: 15, tb: 20 };   // 標準（Mac・Windows・Android など）
export const SAFE_DEFAULT_IOS = { lr: 15, tb: 25 };   // iPhone / iPad（Safari が上下にヘッダー/フッターを足す）
export const MIN_MARGIN = 3;        // ドキュメント余白入力の下限
export const DEFAULT_MARGIN = 5;    // 新規ドキュメントの既定余白。実効余白は端末の印刷余白との max なので、小さくしておけば端末側の設定だけで決まる
export const SLACK_DEFAULT = 2, SLACK_DEFAULT_IOS = 12;   // 下端の予備(mm)の標準: ページ箱を安全域よりこれだけ低くして 2 枚目への溢れを防ぐ
export const PAGE_SLACK = SLACK_DEFAULT;                  // （旧名。非 iOS の標準値）
export const SLACK_MIN = 0, SLACK_MAX = 30;               // 下端の予備として受け付ける範囲(mm)
export const CALIB_MIN = 80, CALIB_MAX = 120;   // 100mm バーの実測値として受け付ける範囲(mm)
const SAFE_KEY = 'wiretemplate.printmargin.v1';

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

// iPhone / iPad か。iPadOS 13 以降の Safari は UA が Macintosh なので、タッチ点数で見分ける
export function isIOSDevice(ua = '', maxTouchPoints = 0) {
  if (/iPhone|iPad|iPod/.test(ua)) return true;
  return /Macintosh/.test(ua) && maxTouchPoints > 1;
}

// UA に応じた標準の安全余白 { lr, tb, slack }
export function defaultSafe(ua, maxTouchPoints) {
  const ios = isIOSDevice(ua, maxTouchPoints);
  return { ...(ios ? SAFE_DEFAULT_IOS : SAFE_DEFAULT), slack: ios ? SLACK_DEFAULT_IOS : SLACK_DEFAULT };
}

// 安全余白の 1 値を 3〜40mm に丸める（数でなければ d）。0.1mm 刻み
export function clampSafe(v, d) {
  const n = parseFloat(v);
  if (!isFinite(n)) return d;
  return Math.round(Math.min(SAFE_MAX, Math.max(SAFE_MIN, n)) * 10) / 10;
}

// 下端の予備を 0〜30mm に丸める（数でなければ d）。0.1mm 刻み
export function clampSlack(v, d) {
  const n = parseFloat(v);
  if (!isFinite(n)) return d;
  return Math.round(Math.min(SLACK_MAX, Math.max(SLACK_MIN, n)) * 10) / 10;
}
// safe の下端の予備(mm)。slack の無い safe（テスト用の手書きなど）は 0
export const slackOf = (safe) => num(safe && safe.slack, 0);

const toSafe = (lr, tb, slack) => ({ left: lr, right: lr, top: tb, bottom: tb, lr, tb, slack });

let cache = null;
const listeners = new Set();

function loadSafe() {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const d = defaultSafe(nav ? nav.userAgent : '', nav ? nav.maxTouchPoints : 0);
  let lr = d.lr, tb = d.tb, slack = d.slack;
  try {
    const o = JSON.parse(storageGet(SAFE_KEY) || 'null');
    if (o && typeof o === 'object') { lr = clampSafe(o.lr, d.lr); tb = clampSafe(o.tb, d.tb); slack = clampSlack(o.slack, d.slack); }
  } catch (e) { /* 壊れた保存値は標準にする */ }
  return toSafe(lr, tb, slack);
}

// この端末の安全余白 { left, right, top, bottom, lr, tb, slack }（mm）。毎回 localStorage は読まない
export function getSafe() {
  if (!cache) cache = loadSafe();
  return cache;
}
// 保存して通知する。余白は 3〜40、予備は 0〜30 に丸める（数でなければ現在値のまま）。返り値: 保存後の値
export function setSafe({ lr, tb, slack }) {
  const cur = getSafe();
  const nlr = clampSafe(lr, cur.lr), ntb = clampSafe(tb, cur.tb), nsl = clampSlack(slack, cur.slack);
  storageSet(SAFE_KEY, JSON.stringify({ lr: nlr, tb: ntb, slack: nsl }));
  cache = toSafe(nlr, ntb, nsl);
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

// 左右上下ごとの実効余白（mm）= max(ユーザー余白, 安全余白)。下は下端の予備ぶんも内側
export function pageMargins(page, safe = getSafe()) {
  const m = num(+page.margin, 0);
  return {
    left: Math.max(m, safe.left), right: Math.max(m, safe.right),
    top: Math.max(m, safe.top), bottom: Math.max(m, safe.bottom + slackOf(safe)),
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

// ページ箱（印刷する SVG ページの実寸）。安全域の高さから下端の予備を引いたもの。{w,h}
export function pageBox(paper, safe = getSafe()) {
  const a = safeArea(paper, safe);
  return { w: a.w, h: Math.max(1, a.h - slackOf(safe)) };
}

// 100mm バーの実測値 → 範囲内に丸める（数でなければ 100）
export function clampMeasured(v) {
  const n = +v;
  if (!isFinite(n) || n <= 0) return 100;
  return Math.min(CALIB_MAX, Math.max(CALIB_MIN, n));
}

// 補正倍率（SVG を何倍に拡大して出力するか）。実測 87mm → 100/87 ≈ 1.149
export const correctionFactor = (measured) => 100 / clampMeasured(measured);

// 補正後に「設計上の mm」でとれる 1 ページ分の面積。出力は factor 倍に拡大されるので、ページ箱 / factor
export function designArea(paper, factor = 1, safe = getSafe()) {
  const b = pageBox(paper, safe);
  return { w: b.w / factor, h: b.h / factor };
}

// 内容の外接矩形 bb が 1 ページに収まるか。収まるなら、そのページが映す設計座標の範囲(viewBox)を返す。
//   補正なし: bb が安全域の内側なら、用紙上の本来の位置のまま（viewBox = 安全域）。
//   補正あり: 映す範囲が安全域/factor に縮むので、bb が収まるよう左上から必要なだけずらす。
//   opts.center: true なら、bb の中心をページが映す範囲（designArea）の中心に合わせる
//     （用紙上の位置は問わず、収まる内容を上下左右の中央に置く。収まらない場合の判定は同じ）。
// bb が null（内容なし）のときも 1 ページ。返り値: { fits, viewBox:{x,y,w,h} }
export function planSinglePage(bb, paper, factor = 1, tol = 0.3, safe = getSafe(), opts = {}) {
  const sa = safeArea(paper, safe);
  const da = designArea(paper, factor, safe);
  if (!bb) return { fits: true, viewBox: { x: sa.x, y: sa.y, w: da.w, h: da.h } };
  const bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY;
  if (bw > da.w + tol || bh > da.h + tol) return { fits: false, viewBox: null };
  if (opts.center) {
    return { fits: true, viewBox: { x: (bb.minX + bb.maxX) / 2 - da.w / 2, y: (bb.minY + bb.maxY) / 2 - da.h / 2, w: da.w, h: da.h } };
  }
  // 左上は安全域の左上。bb が右・下にはみ出すときだけ、bb の右下が収まる位置までずらす
  const x = Math.min(bb.minX, Math.max(sa.x, bb.maxX - da.w));
  const y = Math.min(bb.minY, Math.max(sa.y, bb.maxY - da.h));
  return { fits: true, viewBox: { x, y, w: da.w, h: da.h } };
}

// ── 位置のずれ補正 ──
// テストページを印刷して、紙の端から印刷された枠までの余白（左・右・上・下 mm）を測った値から、
// 印刷全体を何 mm ずらせば紙の中央に来るかを求める。枠が左に寄っていれば（左 < 右）右へ、上に寄っていれば下へ。
// 空欄・数でない値は「使わない」（その軸は 0）。ずらす量は ±OFFSET_MAX に丸める。
export const OFFSET_MAX = 20;
export function offsetShift({ left, right, top, bottom } = {}) {
  const ok = (v) => v !== '' && v !== null && v !== undefined && isFinite(+v) && +v >= 0;
  const cl = (v) => Math.round(Math.max(-OFFSET_MAX, Math.min(OFFSET_MAX, v)) * 10) / 10;
  return {
    x: ok(left) && ok(right) ? cl((+right - +left) / 2) : 0,
    y: ok(top) && ok(bottom) ? cl((+bottom - +top) / 2) : 0,
  };
}
