// render.js — ドキュメント内容の SVG 文字列生成（画面・印刷・SVG書き出しで共通）
//
// 座標はすべて mm（SVG の1ユーザー単位 = 1mm）。同じ関数で作った文字列を
//   ・編集画面の <g>（innerHTML）
//   ・印刷ページの <svg>
//   ・書き出す .svg ファイル
// に使うので、画面で見えている位置・大きさがそのまま原寸で印刷される。
// 当たり判定やはみ出し判定のために、同じ配置計算から itemRects() で矩形も返す。

import { esc, fmt, estimateTextWidth, unionRects } from '../util.js';
import { pathToD, pathBBox } from '../model/path.js';
import { annotLayout, annotLeader } from '../annot/labels.js';
import { titleLayout } from '../annot/titleblock.js';
import { summaryLayout } from '../annot/summary.js';
import { paperDims } from '../model/doc.js';

export const FONT = "'Hiragino Sans','Yu Gothic','Noto Sans JP','Noto Sans CJK JP',Meiryo,system-ui,sans-serif";

export const PRINT_GRAY = '#6b6b6b';
const INK = '#111';
export const THIN_PX = 1.5;    // 細い表示のときの線の太さ（画面 px）

function textEl(x, y, size, text, { weight = 400, fill = INK, anchor = 'start' } = {}) {
  const a = anchor === 'start' ? '' : ` text-anchor="${anchor}"`;
  const w = weight > 500 ? ' font-weight="700"' : '';
  return `<text x="${fmt(x)}" y="${fmt(y)}" font-size="${fmt(size)}" fill="${fill}"${w}${a}>${esc(text)}</text>`;
}

function textObjLayout(tx) {
  const lines = String(tx.text).split('\n');
  const w = Math.max(...lines.map((l) => estimateTextWidth(l, tx.size)), tx.size);
  const h = lines.length * tx.size * 1.25;
  return { lines, w, h, rect: { minX: tx.x, minY: tx.y - tx.size * 0.95, maxX: tx.x + w, maxY: tx.y - tx.size * 0.95 + h } };
}
export { textObjLayout };

// 要素ごとの SVG 断片に分けて返す: { paths, texts, annots, title, summary }（それぞれ文字列の配列）
// opts: { gray: 印刷用にパスをグレーにする, ids: パスに id / data-wt-label / data-wt-stroke を付ける（SVG書き出し用）,
//         thin: 編集画面だけ。パスを実寸の太さではなく画面上 1.5px の細い半透明の線で描く（下絵をなぞるとき線で隠れないように）。
//               印刷・SVG書き出しでは使わない }
export function renderParts(doc, opts = {}) {
  const P = { paths: [], texts: [], annots: [], title: [], summary: [] };
  // 1) パス（実際の線幅で描く）
  for (const p of doc.paths) {
    if (p.anchors.length < 1) continue;
    const col = opts.gray ? PRINT_GRAY : p.color;
    const idAttr = opts.ids
      ? ` id="wt_p_${esc(p.label || p.id)}" data-wt-label="${esc(p.label || '')}" data-wt-stroke="${fmt(p.strokeMm, 3)}"` : '';
    const sw = opts.thin
      ? ` stroke-width="${THIN_PX}" stroke-opacity=".85" vector-effect="non-scaling-stroke"`
      : ` stroke-width="${fmt(p.strokeMm, 3)}"`;
    P.paths.push(`<path${idAttr} d="${pathToD(p)}" fill="none" stroke="${col}"${sw} stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  // 2) 自由テキスト
  for (const tx of doc.texts) {
    const L = textObjLayout(tx);
    const tsp = L.lines.map((l, i) => `<tspan x="${fmt(tx.x)}" dy="${i === 0 ? 0 : fmt(tx.size * 1.25)}">${esc(l)}</tspan>`).join('');
    P.texts.push(`<text x="${fmt(tx.x)}" y="${fmt(tx.y)}" font-size="${fmt(tx.size)}" fill="${tx.color || INK}">${tsp}</text>`);
  }
  // 3) 注記（記号・長さ・太さ）と引出線
  for (const p of doc.paths) {
    if (p.anchors.length < 2) continue;
    const L = annotLayout(p, doc);
    const lead = annotLeader(p, L);
    if (lead) {
      P.annots.push(`<line x1="${fmt(lead.from[0])}" y1="${fmt(lead.from[1])}" x2="${fmt(lead.to[0])}" y2="${fmt(lead.to[1])}" stroke="#888" stroke-width="0.2" stroke-dasharray="1.2 1"/>`);
    }
    const rest = L.parts.length ? '  ' + L.parts.join('  ') : '';
    P.annots.push(`<text x="${fmt(L.x)}" y="${fmt(L.y)}" font-size="${fmt(L.size)}" fill="${INK}"><tspan font-weight="700">${esc(L.label)}</tspan>${esc(rest)}</text>`);
  }
  // 4) タイトルブロック
  const T = titleLayout(doc);
  if (T) {
    P.title.push('<g>');
    for (const l of T.lines) P.title.push(textEl(T.x, T.y + l.by, l.size, l.text, { weight: l.weight, fill: l.color }));
    P.title.push('</g>');
  }
  // 5) 一覧表
  const S = summaryLayout(doc);
  if (S) {
    P.summary.push(`<g><rect x="${fmt(S.x)}" y="${fmt(S.y)}" width="${fmt(S.w)}" height="${fmt(S.h)}" fill="#fff" stroke="#999" stroke-width="0.25"/>`);
    for (const it of S.items) P.summary.push(textEl(S.x + it.x, S.y + it.y, it.size, it.text, { weight: it.weight || 400, anchor: it.anchor || 'start' }));
    P.summary.push('</g>');
  }
  return P;
}

// 画面・印刷用: 断片を順につないだ 1 本の文字列
export function renderContent(doc, opts = {}) {
  const P = renderParts(doc, opts);
  return [...P.paths, ...P.texts, ...P.annots, ...P.title, ...P.summary].join('');
}

// 配置済みの要素の外接矩形一覧 [{kind, id, rect}]（rect は線幅込み）
export function itemRects(doc) {
  const list = [];
  for (const p of doc.paths) {
    if (!p.anchors.length) continue;
    list.push({ kind: 'path', id: p.id, rect: pathBBox(p, true) });
    if (p.anchors.length >= 2) list.push({ kind: 'annot', id: p.id, rect: annotLayout(p, doc).rect });
  }
  for (const tx of doc.texts) list.push({ kind: 'text', id: tx.id, rect: textObjLayout(tx).rect });
  const T = titleLayout(doc);
  if (T) list.push({ kind: 'title', id: 'title', rect: T.rect });
  const S = summaryLayout(doc);
  if (S) list.push({ kind: 'summary', id: 'summary', rect: S.rect });
  return list;
}

// 内容全体の外接矩形（無ければ null）
export function contentBounds(doc) {
  return unionRects(itemRects(doc).map((i) => i.rect));
}

export function paperRect(doc) {
  const pd = paperDims(doc.page);
  return { minX: 0, minY: 0, maxX: pd.w, maxY: pd.h };
}
