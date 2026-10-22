// print.js — 印刷ページの組み立てと印刷プレビュー
//
// 「印刷」ボタン → 印刷ページを #printRoot に作ってプレビュー表示 → 案内（倍率100%）を出してから
// window.print()。ページは用紙サイズ(mm)の SVG で、@page { size: <用紙>; margin: 0 } を動的に差し込む。
//   ・内容（パス+注記+タイトル）が用紙に収まる → 見たまま1ページ
//   ・はみ出す → 用紙サイズのタイルに分割。四隅のトンボ、のりしろ(重なり)の線、
//     ページ番号「行-列」を付ける（wirecraft/js/output/template.js の tilePages/tileSvg を一般化）
//   ・全ページに 100mm 確認バー（印刷倍率の確認用）
// buildPrintPages は DOM 非依存の純粋関数（テスト可能）。openPrintPreview だけが DOM を触る。

import { t, applyI18n } from '../i18n.js';
import { paperDims } from '../model/doc.js';
import { renderContent, itemRects, contentBounds, FONT } from '../render/render.js';
import { fmt, esc, rectsOverlapArea } from '../util.js';

export const TILE = { pad: 10, footer: 14, overlap: 10 };
const CAL_W = 100, CAL_H = 7;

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

const svgOpen = (pw, ph) => `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(pw, 2)}mm" height="${fmt(ph, 2)}mm" viewBox="0 0 ${fmt(pw, 2)} ${fmt(ph, 2)}" style="width:${fmt(pw, 2)}mm;height:${fmt(ph, 2)}mm" font-family="${FONT}">`;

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

// 確認バーを置く隅: 内容との重なりが最小の隅（同点なら右下）
function pickCalibCorner(items, pw, ph) {
  const m = 6;
  const cands = [
    { x: pw - m - CAL_W, y: ph - m - CAL_H }, { x: m, y: ph - m - CAL_H },
    { x: pw - m - CAL_W, y: m }, { x: m, y: m },
  ];
  let best = cands[0], bo = Infinity;
  for (const c of cands) {
    const r = { minX: c.x, minY: c.y, maxX: c.x + CAL_W, maxY: c.y + CAL_H };
    const o = items.reduce((s, it) => s + rectsOverlapArea(r, it.rect), 0);
    if (o < bo - 1e-9) { bo = o; best = c; }
  }
  return best;
}

// 印刷ページ群を作る。返り値: { pages:[svg文字列], tiled, nx, ny, paper:{w,h} }
export function buildPrintPages(doc) {
  const pd = paperDims(doc.page);
  const items = itemRects(doc);
  const cb = contentBounds(doc);
  const content = renderContent(doc, { gray: doc.settings.printGray });
  const tol = 0.3;
  const fits = !cb || (cb.minX >= -tol && cb.minY >= -tol && cb.maxX <= pd.w + tol && cb.maxY <= pd.h + tol);

  if (fits) {
    const c = pickCalibCorner(items, pd.w, pd.h);
    return {
      pages: [`${svgOpen(pd.w, pd.h)}${content}${calibrationBar(c.x, c.y)}</svg>`],
      tiled: false, nx: 1, ny: 1, paper: pd,
    };
  }

  const tw = pd.w - TILE.pad * 2, th = pd.h - TILE.pad * 2 - TILE.footer;
  const tiles = tilePages({ minX: cb.minX - 1, minY: cb.minY - 1, maxX: cb.maxX + 1, maxY: cb.maxY + 1 }, tw, th, TILE.overlap);
  const { pad, overlap } = TILE;
  const title = doc.title.title ? doc.title.title : '';
  const pages = tiles.map((tl) => {
    const marks = [];
    const corners = [[pad, pad], [pad + tw, pad], [pad, pad + th], [pad + tw, pad + th]];
    for (const [cx, cy] of corners) {
      marks.push(`<path d="M${cx - 4} ${cy}H${cx + 4}M${cx} ${cy - 4}V${cy + 4}" stroke="#999" stroke-width="0.3" fill="none"/>`);
    }
    if (tl.col < tl.nx - 1) {
      const lx = pad + tw - overlap;
      marks.push(`<line x1="${lx}" y1="${pad}" x2="${lx}" y2="${pad + th}" stroke="#aaa" stroke-width="0.25" stroke-dasharray="2 2"/>`);
      marks.push(`<text x="${lx + 1.5}" y="${pad + 6}" font-size="3" fill="#888">${esc(t('print.glue'))}</text>`);
    }
    if (tl.row < tl.ny - 1) {
      const ly = pad + th - overlap;
      marks.push(`<line x1="${pad}" y1="${ly}" x2="${pad + tw}" y2="${ly}" stroke="#aaa" stroke-width="0.25" stroke-dasharray="2 2"/>`);
      marks.push(`<text x="${pad + 1.5}" y="${ly + 4}" font-size="3" fill="#888">${esc(t('print.glue'))}</text>`);
    }
    const fy = pad + th + 4;
    const pageNo = `${tl.row + 1}-${tl.col + 1}`;
    const foot = `<text x="${pad}" y="${fy + 5}" font-size="5" font-weight="700" fill="#222">${pageNo}</text>`
      + `<text x="${pad + 14}" y="${fy + 5}" font-size="3" fill="#555">${esc(t('print.pageinfo', { ny: tl.ny, nx: tl.nx }))}${title ? ' / ' + esc(title) : ''}</text>`
      + calibrationBar(pad + tw - CAL_W, fy - 0.5);
    return `${svgOpen(pd.w, pd.h)}<svg x="${pad}" y="${pad}" width="${fmt(tw, 2)}" height="${fmt(th, 2)}" viewBox="${fmt(tl.x, 3)} ${fmt(tl.y, 3)} ${fmt(tw, 2)} ${fmt(th, 2)}" overflow="hidden">${content}</svg>`
      + `<rect x="${pad}" y="${pad}" width="${fmt(tw, 2)}" height="${fmt(th, 2)}" fill="none" stroke="#ddd" stroke-width="0.2"/>${marks.join('')}${foot}</svg>`;
  });
  return { pages, tiled: true, nx: tiles[0].nx, ny: tiles[0].ny, paper: pd };
}

// ── 以下 DOM ──
// プレビューを開く。#printOverlay / #printRoot / #printGo / #printClose は index.html にある
export function openPrintPreview(doc) {
  const res = buildPrintPages(doc);
  const root = document.getElementById('printRoot');
  root.innerHTML = res.pages.map((svg, i) => `<div class="print-page" style="width:${fmt(res.paper.w, 2)}mm;height:${fmt(res.paper.h - 0.4, 2)}mm" data-page="${i + 1}">${svg}</div>`).join('');
  let st = document.getElementById('pageStyle');
  if (!st) { st = document.createElement('style'); st.id = 'pageStyle'; document.head.appendChild(st); }
  st.textContent = `@page { size: ${fmt(res.paper.w, 2)}mm ${fmt(res.paper.h, 2)}mm; margin: 0; }`;
  const info = document.getElementById('printInfo');
  info.textContent = res.tiled
    ? t('print.info.tiled', { n: res.pages.length, ny: res.ny, nx: res.nx, paper: `${doc.page.size} ${t('page.' + doc.page.orient)}` })
    : t('print.info.single', { paper: `${doc.page.size} ${t('page.' + doc.page.orient)}` });
  applyI18n(document.getElementById('printOverlay'));
  document.body.classList.add('preview-open');
  document.getElementById('printScroll').scrollTop = 0;
  return res;
}

export function closePrintPreview() {
  document.body.classList.remove('preview-open');
}
