// safe.js — 印刷の「安全域」と印刷補正の計算（DOM非依存・import なし。テストからも読み込まれる）
//
// なぜ安全域が要るか:
//   印刷ページを用紙いっぱい（フチなし）にすると、プリンターの印字不可領域（機種により3〜6mm）や
//   iPhone(Safari) が自動で付けるヘッダー・フッター（URL・日付）のぶんだけ、ブラウザ/プリンターが
//   ページ全体を「用紙に合わせて」縮小してしまい、100mm が 87mm などで出る。
//   そこで印刷する内容を、用紙から上下左右にたっぷり余白を取った「安全域」の中だけに置き、
//   @page { margin } も同じ値にして、縮小がかからないようにする。
//   それでも端末ごとに残る縮小は、100mm バーの実測値から作る「印刷補正」で打ち消す。
//
// この定数が全体の基準（js/print/print.js が re-export する）。編集画面の余白の点線も、
// 注記・タイトルの既定位置も、ここから決まる（実効余白 = max(ユーザー余白, 安全余白)）。

export const SAFE = { left: 15, right: 15, top: 20, bottom: 20 };   // mm
export const MIN_MARGIN = 15;       // 余白入力の下限（左右の安全余白に合わせる）
export const DEFAULT_MARGIN = 20;   // 新規ドキュメントの既定余白
export const PAGE_SLACK = 1;        // ページ枠の高さを用紙の安全域より少し(mm)小さくし、丸め誤差で空白ページが出るのを防ぐ
export const CALIB_MIN = 80, CALIB_MAX = 120;   // 100mm バーの実測値として受け付ける範囲(mm)

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

// 左右上下ごとの実効余白（mm）= max(ユーザー余白, 安全余白)
export function pageMargins(page) {
  const m = num(+page.margin, 0);
  return {
    left: Math.max(m, SAFE.left), right: Math.max(m, SAFE.right),
    top: Math.max(m, SAFE.top), bottom: Math.max(m, SAFE.bottom),
  };
}

// 実効余白の内側（内容を置ける範囲）。{minX,minY,maxX,maxY}。paper = {w,h}
export function contentBox(paper, page) {
  const m = pageMargins(page);
  return { minX: m.left, minY: m.top, maxX: paper.w - m.right, maxY: paper.h - m.bottom };
}

// 印刷の安全域（用紙 - 安全余白）。{x,y,w,h}
export function safeArea(paper) {
  return {
    x: SAFE.left, y: SAFE.top,
    w: paper.w - SAFE.left - SAFE.right, h: paper.h - SAFE.top - SAFE.bottom,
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
export function designArea(paper, factor = 1) {
  const a = safeArea(paper);
  return { w: a.w / factor, h: a.h / factor };
}

// 内容の外接矩形 bb が 1 ページに収まるか。収まるなら、そのページが映す設計座標の範囲(viewBox)を返す。
//   補正なし: bb が安全域の内側なら、用紙上の本来の位置のまま（viewBox = 安全域）。
//   補正あり: 映す範囲が安全域/factor に縮むので、bb が収まるよう左上から必要なだけずらす。
// bb が null（内容なし）のときも 1 ページ。返り値: { fits, viewBox:{x,y,w,h} }
export function planSinglePage(bb, paper, factor = 1, tol = 0.3) {
  const sa = safeArea(paper);
  const da = designArea(paper, factor);
  if (!bb) return { fits: true, viewBox: { x: sa.x, y: sa.y, w: da.w, h: da.h } };
  const bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY;
  if (bw > da.w + tol || bh > da.h + tol) return { fits: false, viewBox: null };
  // 左上は安全域の左上。bb が右・下にはみ出すときだけ、bb の右下が収まる位置までずらす
  const x = Math.min(bb.minX, Math.max(sa.x, bb.maxX - da.w));
  const y = Math.min(bb.minY, Math.max(sa.y, bb.maxY - da.h));
  return { fits: true, viewBox: { x, y, w: da.w, h: da.h } };
}
