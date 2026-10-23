// print.js — 印刷ページの組み立てと印刷プレビュー
//
// 「印刷」ボタン → 印刷ページを #printRoot に作ってプレビュー表示 → 案内（倍率100%）を出してから
// window.print()。
//
// 【安全域】ページは用紙いっぱいではなく「用紙 - 安全余白」(端末ごとに変えられる。既定は左右15mm・上下20mm、
// iPhone/iPad は上下25mm。safe.js の getSafe) だけを覆う SVG で、
// @page { size: <用紙>; margin: <上> <右> <下> <左> } も同じ値にする。用紙いっぱいにすると、
// プリンターの印字不可領域や iPhone(Safari) のヘッダー/フッター(URL・日付)のぶん、ページ全体が
// 勝手に縮小されて 100mm が 87mm などになるため（定数と理由は safe.js）。
//   ・内容（パス+注記+タイトル）が安全域に収まる → 用紙上の本来の位置のまま1ページ
//   ・はみ出す → 安全域サイズのタイルに分割。四隅のトンボ、のりしろ(重なり)の線、
//     ページ番号「行-列」を付ける（wirecraft/js/output/template.js の tilePages/tileSvg を一般化）
//   ・全ページに 100mm 確認バー（印刷倍率の確認用）
// 【印刷補正】それでも端末ごとに縮む場合に備え、印刷した 100mm バーの実測値(mm)を端末ごとに
// localStorage へ保存し、SVG を 100/実測 倍に拡大して出す（拡大ぶん、1ページに載る設計範囲は
// 安全域/倍率に縮むので、分割もそれに合わせて計算し直す）。補正はプロジェクトには保存しない。
// 【2枚目に溢れない工夫】ページ枠の高さは安全域より PAGE_SLACK(2mm) 低くし、overflow:hidden・
// break-inside:avoid で、最後のページの後ろに空白ページが出ないようにする（css/app.css）。
// buildPrintPages は DOM 非依存の純粋関数（テスト可能）。openPrintPreview だけが DOM を触る。

import { t, applyI18n } from '../i18n.js';
import { paperDims } from '../model/doc.js';
import { renderContent, itemRects, contentBounds, FONT } from '../render/render.js';
import { fmt, esc, rectsOverlapArea, storageGet, storageSet } from '../util.js';
import {
  PAGE_SLACK, CALIB_MIN, CALIB_MAX, SAFE_MIN, SAFE_MAX, getSafe, setSafe, resetSafe, onSafeChange, safeArea, designArea,
  planSinglePage, clampMeasured, correctionFactor, pageMargins,
} from './safe.js';

export { getSafe, PAGE_SLACK, safeArea, designArea, planSinglePage, clampMeasured, correctionFactor, pageMargins };

// pad: タイル枠の内側の余白 / footer: タイル下のページ番号+確認バーの帯 / overlap: のりしろ（すべて設計上の mm）
export const TILE = { pad: 5, footer: 18, overlap: 10 };
const CAL_W = 100, CAL_H = 7;
const CAL_KEY = 'wiretemplate.printcal.v1';

// 100mm 確認バー。x,y は左上
export function calibrationBar(x, y) {
  const ticks = [];
  for (let i = 0; i <= 10; i++) {
    ticks.push(`<line x1="${i * 10}" y1="0" x2="${i * 10}" y2="${i % 5 === 0 ? 3.4 : 2.2}" stroke="#333" stroke-width="0.3"/>`);
  }
  return `<g data-calib="1" transform="translate(${fmt(x)} ${fmt(y)})">`
    + `<line x1="0" y1="0" x2="100" y2="0" stroke="#333" stroke-width="0.4"/>${ticks.join('')}`
    + `<text x="50" y="6.4" font-size="2.6" text-anchor="middle" fill="#333">${esc(t('print.calib'))}</text></g>`;
}

// 外側の <svg>。出力サイズは安全域(mm)、viewBox は設計座標（補正で拡大するぶん viewBox のほうが小さい）
const svgOpen = (sa, vb) => `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(sa.w, 2)}mm" height="${fmt(sa.h, 2)}mm" viewBox="${fmt(vb.x, 3)} ${fmt(vb.y, 3)} ${fmt(vb.w, 3)} ${fmt(vb.h, 3)}" style="width:${fmt(sa.w, 2)}mm;height:${fmt(sa.h, 2)}mm" font-family="${FONT}">`;

// bb を (tw×th) のタイルで覆う。返り値: [{x, y, row, col, nx, ny}]（x,y はタイル左上の文書座標）
export function tilePages(bb, tw, th, overlap) {
  const stepX = tw - overlap, stepY = th - overlap;
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY;
  const nx = w <= tw ? 1 : Math.ceil((w - overlap) / stepX);
  const ny = h <= th ? 1 : Math.ceil((h - overlap) / stepY);
  const ox = bb.minX - (nx * stepX + overlap - w) / 2;
  const oy = bb.minY - (ny * stepY + overlap - h) / 2;
  const tiles = [];
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) tiles.push({ x: ox + c * stepX, y: oy + r * stepY, row: r, col: c, nx, ny });
  return tiles;
}

// ページ割りの計画（純粋関数）。bb = 内容の外接矩形|null、paper = {w,h}、factor = 補正倍率
//   1ページ: { tiled:false, viewBox }
//   分割:    { tiled:true, tiles, tw, th, area:{w,h}（1ページが映す設計範囲） }
export function planPages(bb, paper, factor = 1, safe = getSafe()) {
  const single = planSinglePage(bb, paper, factor, 0.3, safe);
  const area = designArea(paper, factor, safe);
  if (single.fits) return { tiled: false, viewBox: single.viewBox, area };
  const tw = area.w - TILE.pad * 2, th = area.h - TILE.pad * 2 - TILE.footer;
  const tiles = tilePages({ minX: bb.minX - 1, minY: bb.minY - 1, maxX: bb.maxX + 1, maxY: bb.maxY + 1 }, tw, th, TILE.overlap);
  return { tiled: true, tiles, tw, th, area };
}

// 確認バーを置く隅: 内容との重なりが最小の隅（同点なら右下）。vb の内側 2mm
// （下側は、ページ枠が PAGE_SLACK ぶん低くて切れるので、その分も空ける）
function pickCalibCorner(items, vb) {
  const m = 2, mb = m + PAGE_SLACK + 1;
  const cands = [
    { x: vb.x + vb.w - m - CAL_W, y: vb.y + vb.h - mb - CAL_H }, { x: vb.x + m, y: vb.y + vb.h - mb - CAL_H },
    { x: vb.x + vb.w - m - CAL_W, y: vb.y + m }, { x: vb.x + m, y: vb.y + m },
  ];
  let best = cands[0], bo = Infinity;
  for (const c of cands) {
    const r = { minX: c.x, minY: c.y, maxX: c.x + CAL_W, maxY: c.y + CAL_H };
    const o = items.reduce((s, it) => s + rectsOverlapArea(r, it.rect), 0);
    if (o < bo - 1e-9) { bo = o; best = c; }
  }
  return best;
}

// 端末ごとの印刷補正（100mm バーの実測値 mm）。プロジェクトには保存しない
export function getMeasured() {
  const v = parseFloat(storageGet(CAL_KEY));
  return isFinite(v) ? clampMeasured(v) : 100;
}
export function setMeasured(v) {
  const m = clampMeasured(v);
  storageSet(CAL_KEY, String(m));
  return m;
}

// 印刷ページ群を作る。opts.measured = 100mm バーの実測(mm、既定100=補正なし)、
// opts.safe = 端末の安全余白（省略すると getSafe()）
// 返り値: { pages:[svg文字列], tiled, nx, ny, paper:{w,h}, safe:{x,y,w,h}, factor, measured }
export function buildPrintPages(doc, opts = {}) {
  const pd = paperDims(doc.page);
  const measured = clampMeasured(opts.measured ?? 100);
  const factor = correctionFactor(measured);
  const safe = opts.safe || getSafe();
  const sa = safeArea(pd, safe);
  const items = itemRects(doc);
  const cb = contentBounds(doc);
  const content = renderContent(doc, { gray: doc.settings.printGray });
  const plan = planPages(cb, pd, factor, safe);
  const base = { paper: pd, safe: sa, margins: safe, factor, measured };

  if (!plan.tiled) {
    const c = pickCalibCorner(items, plan.viewBox);
    return {
      ...base,
      pages: [`${svgOpen(sa, plan.viewBox)}${content}${calibrationBar(c.x, c.y)}</svg>`],
      tiled: false, nx: 1, ny: 1,
    };
  }

  const { tw, th, area } = plan;
  const { pad, overlap } = TILE;
  const title = doc.title.title ? doc.title.title : '';
  const vb = { x: 0, y: 0, w: area.w, h: area.h };
  const pages = plan.tiles.map((tl) => {
    const marks = [];
    const corners = [[pad, pad], [pad + tw, pad], [pad, pad + th], [pad + tw, pad + th]];
    for (const [cx, cy] of corners) {
      marks.push(`<path d="M${fmt(cx - 4)} ${fmt(cy)}H${fmt(cx + 4)}M${fmt(cx)} ${fmt(cy - 4)}V${fmt(cy + 4)}" stroke="#999" stroke-width="0.3" fill="none"/>`);
    }
    if (tl.col < tl.nx - 1) {
      const lx = pad + tw - overlap;
      marks.push(`<line x1="${fmt(lx)}" y1="${pad}" x2="${fmt(lx)}" y2="${fmt(pad + th)}" stroke="#aaa" stroke-width="0.25" stroke-dasharray="2 2"/>`);
      marks.push(`<text x="${fmt(lx + 1.5)}" y="${pad + 6}" font-size="3" fill="#888">${esc(t('print.glue'))}</text>`);
    }
    if (tl.row < tl.ny - 1) {
      const ly = pad + th - overlap;
      marks.push(`<line x1="${pad}" y1="${fmt(ly)}" x2="${fmt(pad + tw)}" y2="${fmt(ly)}" stroke="#aaa" stroke-width="0.25" stroke-dasharray="2 2"/>`);
      marks.push(`<text x="${pad + 1.5}" y="${fmt(ly + 4)}" font-size="3" fill="#888">${esc(t('print.glue'))}</text>`);
    }
    // 帯の上段: ページ番号と説明、下段: 100mm 確認バー
    const fy = pad + th;
    const pageNo = `${tl.row + 1}-${tl.col + 1}`;
    const foot = `<text x="${pad}" y="${fmt(fy + 7)}" font-size="5" font-weight="700" fill="#222">${pageNo}</text>`
      + `<text x="${pad + 16}" y="${fmt(fy + 7)}" font-size="3" fill="#555">${esc(t('print.pageinfo', { ny: tl.ny, nx: tl.nx }))}${title ? ' / ' + esc(title) : ''}</text>`
      + calibrationBar(pad, fy + 10);
    return `${svgOpen(sa, vb)}<svg x="${pad}" y="${pad}" width="${fmt(tw, 2)}" height="${fmt(th, 2)}" viewBox="${fmt(tl.x, 3)} ${fmt(tl.y, 3)} ${fmt(tw, 2)} ${fmt(th, 2)}" overflow="hidden">${content}</svg>`
      + `<rect x="${pad}" y="${pad}" width="${fmt(tw, 2)}" height="${fmt(th, 2)}" fill="none" stroke="#ddd" stroke-width="0.2"/>${marks.join('')}${foot}</svg>`;
  });
  return { ...base, pages, tiled: true, nx: plan.tiles[0].nx, ny: plan.tiles[0].ny };
}

// 補正率の表示用文字列: 実測 87 → "+14.9%"
export function correctionPercent(measured) {
  const p = (correctionFactor(measured) - 1) * 100;
  return `${p >= 0 ? '+' : '-'}${Math.abs(p).toFixed(1)}%`;
}

// ── 以下 DOM ──
// プレビューを開く。#printOverlay / #printRoot / #printGo / #printClose / #printMeasured は index.html にある
let bound = false;
let lastDoc = null;

function render(doc) {
  const safe = getSafe();
  const res = buildPrintPages(doc, { measured: getMeasured(), safe });
  const sa = res.safe;
  const root = document.getElementById('printRoot');
  root.innerHTML = res.pages.map((svg, i) => `<div class="print-page" style="width:${fmt(sa.w, 2)}mm;height:${fmt(sa.h - PAGE_SLACK, 2)}mm" data-page="${i + 1}">${svg}</div>`).join('');
  // 印刷時のページ余白 = 安全余白（内容は余白の内側だけ。縮小がかからない）
  let st = document.getElementById('pageStyle');
  if (!st) { st = document.createElement('style'); st.id = 'pageStyle'; document.head.appendChild(st); }
  st.textContent = `@page { size: ${fmt(res.paper.w, 2)}mm ${fmt(res.paper.h, 2)}mm; margin: ${fmt(safe.top, 2)}mm ${fmt(safe.right, 2)}mm ${fmt(safe.bottom, 2)}mm ${fmt(safe.left, 2)}mm; }`;
  const paper = `${doc.page.size} ${t('page.' + doc.page.orient)}`;
  document.getElementById('printInfo').textContent = res.tiled
    ? t('print.info.tiled', { n: res.pages.length, ny: res.ny, nx: res.nx, paper })
    : t('print.info.single', { paper });
  document.getElementById('printCorr').textContent = res.measured === 100 ? t('print.corr.none') : t('print.corr', { v: correctionPercent(res.measured) });
  const inp = document.getElementById('printMeasured');
  if (document.activeElement !== inp) inp.value = res.measured;
  for (const [id, v] of [['printMarginLR', safe.lr], ['printMarginTB', safe.tb]]) {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = fmt(v, 1);
  }
  return res;
}

export function openPrintPreview(doc) {
  lastDoc = doc;
  if (!bound) {
    bound = true;
    const inp = document.getElementById('printMeasured');
    inp.min = CALIB_MIN; inp.max = CALIB_MAX;
    const apply = () => {
      const v = parseFloat(inp.value);
      setMeasured(isFinite(v) ? v : 100);
      inp.value = getMeasured();
      render(lastDoc);
    };
    inp.addEventListener('change', apply);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); inp.blur(); } });

    // この端末の印刷余白（左右・上下）。変えたらプレビューと編集画面の点線を作り直す
    const lr = document.getElementById('printMarginLR'), tb = document.getElementById('printMarginTB');
    for (const el of [lr, tb]) { el.min = SAFE_MIN; el.max = SAFE_MAX; }
    const applyMargin = (commit) => {
      const cur = getSafe();
      const a = parseFloat(lr.value), b = parseFloat(tb.value);
      // 入力途中(空欄・範囲外)は保存せず、確定(change/Enter)のときだけ範囲に丸めて表示へ戻す
      if (!commit && !(a >= SAFE_MIN && a <= SAFE_MAX && b >= SAFE_MIN && b <= SAFE_MAX)) return;
      setSafe({ lr: isFinite(a) ? a : cur.lr, tb: isFinite(b) ? b : cur.tb });
      if (commit) { lr.value = fmt(getSafe().lr, 1); tb.value = fmt(getSafe().tb, 1); }
    };
    for (const el of [lr, tb]) {
      el.addEventListener('input', () => applyMargin(false));
      el.addEventListener('change', () => applyMargin(true));
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyMargin(true); el.blur(); } });
    }
    document.getElementById('printMarginReset').addEventListener('click', () => {
      resetSafe();
      lr.value = fmt(getSafe().lr, 1); tb.value = fmt(getSafe().tb, 1);
    });
    onSafeChange(() => { if (lastDoc) { render(lastDoc); lastDoc.notify('change'); } });
  }
  const res = render(doc);
  applyI18n(document.getElementById('printOverlay'));
  document.body.classList.add('preview-open');
  document.getElementById('printScroll').scrollTop = 0;
  return res;
}

export function closePrintPreview() {
  document.body.classList.remove('preview-open');
}
