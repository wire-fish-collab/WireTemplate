// svgexport.js — SVG 書き出し（mm 単位）
//
// width="…mm" height="…mm" viewBox="…"（ユーザー単位 = 1mm）で出力するので、
// Illustrator や Inkscape で開いても原寸のまま。注記・タイトルブロックもテキストとして含める。
// 内容が用紙からはみ出している場合は、用紙と内容の両方を含む範囲を出力する。
//
// 【読み込み直し（ラウンドトリップ）のための構造】
//   <metadata id="wiretemplate">   プロジェクト JSON 全体（下絵は除く。CDATA、format/version 付き）
//   <g id="wt_frame">              用紙の枠
//   <g id="wt_paths">              針金。各 <path> に id="wt_p_<記号>" data-wt-label data-wt-stroke
//   <g id="wt_texts">              自由テキスト
//   <g id="wt_annotations">        記号・長さ・太さの注記と引出線
//   <g id="wt_title"> / <g id="wt_summary">   タイトルブロック / 一覧表
//   （確認バー用の wt_calib は、いまは書き出さないが、読み込みでは無視する）
// svgimport.js はメタデータがあればそこから復元し、無ければ id（Illustrator が _x5F_ に直したものも）を手がかりに
// 注記・枠・一覧表を飛ばして、針金の記号を戻す。

import { renderParts, contentBounds, paperRect, FONT } from '../render/render.js';
import { unionRects, fmt, esc } from '../util.js';

export const WT_META_FORMAT = 'wiretemplate-svg';
export const WT_META_VERSION = 1;

// メタデータ本文（JSON）。CDATA を閉じる「]]>」は JSON の文字列内でしか現れないので \u003e に置き換える
export function wtMetaJson(doc) {
  const project = { ...doc.state, underlay: null };
  return JSON.stringify({ format: WT_META_FORMAT, version: WT_META_VERSION, project }).replace(/\]\]>/g, ']]\\u003e');
}

export function buildSvg(doc) {
  const paper = paperRect(doc);
  const cb = contentBounds(doc);
  const b = unionRects([paper, cb]);
  const pad = cb && (cb.minX < 0 || cb.minY < 0 || cb.maxX > paper.maxX || cb.maxY > paper.maxY) ? 2 : 0;
  const x = b.minX - pad, y = b.minY - pad;
  const w = b.maxX - b.minX + pad * 2, h = b.maxY - b.minY + pad * 2;
  const title = doc.title.title ? `<title>${esc(doc.title.title)}</title>` : '';
  const P = renderParts(doc, { gray: false, ids: true });
  const group = (id, items) => (items.length ? `<g id="${id}">${items.join('')}</g>\n` : '');
  return `<?xml version="1.0" encoding="UTF-8"?>\n`
    + `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(w, 2)}mm" height="${fmt(h, 2)}mm" viewBox="${fmt(x, 2)} ${fmt(y, 2)} ${fmt(w, 2)} ${fmt(h, 2)}" font-family="${FONT.replace(/"/g, '')}">\n`
    + `${title}<metadata id="wiretemplate"><![CDATA[${wtMetaJson(doc)}]]></metadata>\n`
    + `<g id="wt_frame"><rect x="${fmt(paper.minX)}" y="${fmt(paper.minY)}" width="${fmt(paper.maxX)}" height="${fmt(paper.maxY)}" fill="#fff" stroke="#ccc" stroke-width="0.2"/></g>\n`
    + group('wt_paths', P.paths) + group('wt_texts', P.texts) + group('wt_annotations', P.annots)
    + group('wt_title', P.title) + group('wt_summary', P.summary)
    + `</svg>\n`;
}
