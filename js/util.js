// util.js — 小さな共通ヘルパー（DOM非依存部分が中心。node のテストからも読み込まれる）
//
// ・esc: SVG/HTML 文字列に埋め込むときのエスケープ
// ・fmt: 数値を短く整形（SVG のパス文字列用）
// ・storage*: localStorage は private モードや iframe 内で例外を投げることがあるので
//   必ず try/catch で包んだ版だけを全体で使う
// ・estimateTextWidth: テキストの幅を DOM なしで概算（配置・当たり判定・パッキング用）

export const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// 数値 → 文字列（小数 d 桁まで、末尾の 0 を落とす）
export function fmt(v, d = 3) {
  const s = (+v).toFixed(d);
  return s.indexOf('.') < 0 ? s : s.replace(/0+$/, '').replace(/\.$/, '');
}

// 当たり判定の半径（画面 px）。指は細かい狙いが難しいので、タッチのときだけ大きくする。
// 点・ハンドルは 22px（片側）、線や注記は 18px。マウス・ペンは従来どおり。
export const HIT_TOUCH_POINT = 22;
export const HIT_TOUCH_LINE = 18;
export const hitPx = (ev, mouse, touch) => (ev && ev.type === 'touch' ? touch : mouse);

export function storageGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
export function storageSet(key, value) {
  try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
}
export function storageRemove(key) {
  try { localStorage.removeItem(key); } catch (e) { /* 無視 */ }
}

// テキスト幅の概算（mm）。全角は 1em、半角英数は約 0.58em、空白は 0.3em
export function estimateTextWidth(str, size) {
  let w = 0;
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    if (c >= 0x2E80 || (c >= 0xFF00 && c <= 0xFFEF)) w += 1.0;
    else if (c >= 0x370) w += 0.9; // ギリシャ文字(φ)・記号(⌀)などは幅広めに見積もる
    else if (ch === ' ' || ch === ' ') w += 0.3;
    else if (ch === 'i' || ch === 'l' || ch === '.' || ch === ',' || ch === '|' || ch === '!' || ch === ':') w += 0.3;
    else if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W') w += 0.85;
    else if (c >= 0x41 && c <= 0x5A) w += 0.68;
    else w += 0.56;
  }
  return w * size;
}

// ファイルのダウンロード（Blob + <a download>）
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
}

// ファイル名に使えない文字を除く
export function safeFileName(s, fallback = 'wiretemplate') {
  const x = String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 60);
  return x || fallback;
}

// 矩形ユーティリティ（{minX,minY,maxX,maxY}）
export function unionRects(rects) {
  let r = null;
  for (const b of rects) {
    if (!b) continue;
    if (!r) r = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    else {
      r.minX = Math.min(r.minX, b.minX); r.minY = Math.min(r.minY, b.minY);
      r.maxX = Math.max(r.maxX, b.maxX); r.maxY = Math.max(r.maxY, b.maxY);
    }
  }
  return r;
}
export function rectsOverlapArea(a, b) {
  const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return w > 0 && h > 0 ? w * h : 0;
}
export function pointInRect(p, r, pad = 0) {
  return p[0] >= r.minX - pad && p[0] <= r.maxX + pad && p[1] >= r.minY - pad && p[1] <= r.maxY + pad;
}
