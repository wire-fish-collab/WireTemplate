// titleblock.js — タイトルブロック（作品名・作者・URL・説明）のレイアウト計算（DOM非依存）
//
// 用紙上の SVG テキストとして描くので、画面・印刷・SVG書き出しで同じ位置・サイズになる。
// 位置は doc.title.x/y（ブロック左上, mm）。null のときは余白の内側・左下が既定位置。
// 説明は改行を尊重しつつ、長い行は幅 wrapW で自動折り返し（文字幅の概算を使う）。

import { estimateTextWidth } from '../util.js';
import { paperDims } from '../model/doc.js';
import { contentBox } from '../print/safe.js';

export const TITLE_WRAP_W = 100;

// 概算幅で折り返し（空白があれば空白で、無ければ文字単位）
export function wrapText(str, size, maxW) {
  const out = [];
  for (const para of String(str).split('\n')) {
    let line = '';
    for (const ch of para) {
      const test = line + ch;
      if (estimateTextWidth(test, size) > maxW && line) {
        const sp = line.lastIndexOf(' ');
        if (sp > 0 && ch !== ' ' && /[\x21-\x7e]/.test(ch)) { out.push(line.slice(0, sp)); line = line.slice(sp + 1) + ch; }
        else { out.push(line); line = ch === ' ' ? '' : ch; }
      } else line = test;
    }
    out.push(line);
  }
  return out;
}

export function titleLayout(doc) {
  const T = doc.title;
  const lines = [];
  let cur = 0;
  const add = (text, size, weight, color, gapBefore = 0) => {
    cur += gapBefore;
    lines.push({ text, size, weight, color, by: cur + size });
    cur += size * 1.4;
  };
  if (T.title) for (const l of wrapText(T.title, 7, TITLE_WRAP_W)) add(l, 7, 700, '#111');
  if (T.author) add(T.author, 4.2, 400, '#111', lines.length ? 1 : 0);
  if (T.url) add(T.url, 3.6, 400, '#444');
  if (T.desc) {
    const wr = wrapText(T.desc, 3.4, TITLE_WRAP_W);
    wr.forEach((l, i) => add(l, 3.4, 400, '#222', i === 0 && lines.length ? 2 : 0));
  }
  if (!lines.length) return null;
  const w = Math.max(...lines.map((l) => estimateTextWidth(l.text, l.size) * (l.weight > 500 ? 1.08 : 1)));
  const h = cur;
  const pd = paperDims(doc.page);
  const cb = contentBox(pd, doc.page);
  const x = T.x ?? cb.minX;
  const y = T.y ?? (cb.maxY - h);
  return { x, y, w, h, lines, rect: { minX: x, minY: y, maxX: x + w, maxY: y + h } };
}
