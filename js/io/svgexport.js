// svgexport.js — SVG 書き出し（mm 単位）
//
// width="…mm" height="…mm" viewBox="…"（ユーザー単位 = 1mm）で出力するので、
// Illustrator や Inkscape で開いても原寸のまま。注記・タイトルブロックもテキストとして含める。
// 内容が用紙からはみ出している場合は、用紙と内容の両方を含む範囲を出力する。

import { renderContent, contentBounds, paperRect, FONT } from '../render/render.js';
import { unionRects, fmt, esc } from '../util.js';

export function buildSvg(doc) {
  const paper = paperRect(doc);
  const cb = contentBounds(doc);
  const b = unionRects([paper, cb]);
  const pad = cb && (cb.minX < 0 || cb.minY < 0 || cb.maxX > paper.maxX || cb.maxY > paper.maxY) ? 2 : 0;
  const x = b.minX - pad, y = b.minY - pad;
  const w = b.maxX - b.minX + pad * 2, h = b.maxY - b.minY + pad * 2;
  const title = doc.title.title ? `<title>${esc(doc.title.title)}</title>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n`
    + `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(w, 2)}mm" height="${fmt(h, 2)}mm" viewBox="${fmt(x, 2)} ${fmt(y, 2)} ${fmt(w, 2)} ${fmt(h, 2)}" font-family="${FONT.replace(/"/g, '')}">\n`
    + `${title}<rect x="${fmt(paper.minX)}" y="${fmt(paper.minY)}" width="${fmt(paper.maxX)}" height="${fmt(paper.maxY)}" fill="#fff" stroke="#ccc" stroke-width="0.2"/>\n`
    + `${renderContent(doc, { gray: false })}\n</svg>\n`;
}
