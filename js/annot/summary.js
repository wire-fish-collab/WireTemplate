// summary.js — 針金の一覧表（記号・長さ・太さ）と規格別の合計のレイアウト（DOM非依存）
//
// 「印刷する」設定がオンのとき、用紙上に SVG テキストの表として描く。
// 既定位置は余白の内側・右上。ドラッグで動かせる（doc.summary.x/y = 表の左上）。

import { t } from '../i18n.js';
import { estimateTextWidth, fmt } from '../util.js';
import { summaryData } from './labels.js';
import { paperDims } from '../model/doc.js';
import { contentBox } from '../print/safe.js';

export function summaryLayout(doc) {
  if (!doc.settings.showSummary || !doc.paths.length) return null;
  const { rows, totals, totalLength } = summaryData(doc);
  const size = 3.2, lh = size * 1.55, pad = 2.5;
  const items = [];
  let cy = pad;
  const colL = pad, colLen = 14, colGauge = 34;
  items.push({ text: t('sum.title'), x: colL, y: cy + size, size, weight: 700 });
  cy += lh * 1.1;
  let maxW = 0;
  const widths = [];
  for (const r of rows) {
    items.push({ text: r.label, x: colL, y: cy + size, size, weight: 700 });
    items.push({ text: t('sum.mm', { v: r.length }), x: colLen + 14, y: cy + size, size, anchor: 'end' });
    items.push({ text: r.gauge, x: colGauge, y: cy + size, size });
    widths.push(colGauge + estimateTextWidth(r.gauge, size));
    cy += lh;
  }
  cy += lh * 0.3;
  items.push({ text: t('sum.total'), x: colL, y: cy + size, size, weight: 700 });
  items.push({ text: t('sum.mm', { v: totalLength }), x: colLen + 14, y: cy + size, size, weight: 700, anchor: 'end' });
  cy += lh;
  for (const g of totals) {
    const name = g.name || t('annot.dia', { v: fmt(g.dia, 2) });
    const txt = t('sum.group', { name, n: g.count, v: g.length });
    items.push({ text: txt, x: colL + 2, y: cy + size, size });
    widths.push(colL + 2 + estimateTextWidth(txt, size));
    cy += lh;
  }
  const w = Math.max(40, ...widths) + pad;
  const h = cy + pad * 0.6;
  const pd = paperDims(doc.page);
  const cb = contentBox(pd, doc.page);
  const x = doc.summary.x ?? (cb.maxX - w);
  const y = doc.summary.y ?? cb.minY;
  return { x, y, w, h, items, rect: { minX: x, minY: y, maxX: x + w, maxY: y + h } };
}
