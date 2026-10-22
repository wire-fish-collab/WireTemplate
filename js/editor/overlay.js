// overlay.js — 編集用の重ね描き（選択枠・アンカー・ハンドルなど）を作る SVG 文字列ヘルパー
//
// 重ね描きは world の中（1単位=1mm）に置くので、画面上のピクセルサイズにするには
// 大きさを 1/scale 倍する（引数 k = 1/scale）。線の太さは vector-effect="non-scaling-stroke" で
// 常に画面 px 一定にする。これで「どのズームでも当たり判定・見た目が同じ大きさ」になる。

import { fmt } from '../util.js';

export const BLUE = '#2563eb';
const NS = 'vector-effect="non-scaling-stroke"';

export function ovLine(a, b, { color = BLUE, w = 1, dash = '' } = {}) {
  return `<line x1="${fmt(a[0])}" y1="${fmt(a[1])}" x2="${fmt(b[0])}" y2="${fmt(b[1])}" stroke="${color}" stroke-width="${w}" ${dash ? `stroke-dasharray="${dash}"` : ''} ${NS}/>`;
}
export function ovRect(r, { color = BLUE, w = 1, dash = '', fill = 'none', fillOpacity = 1 } = {}) {
  return `<rect x="${fmt(r.minX)}" y="${fmt(r.minY)}" width="${fmt(r.maxX - r.minX)}" height="${fmt(r.maxY - r.minY)}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${color}" stroke-width="${w}" ${dash ? `stroke-dasharray="${dash}"` : ''} ${NS}/>`;
}
export function ovSquare(p, k, size, { fill = '#fff', stroke = BLUE } = {}) {
  const s = size * k;
  return `<rect x="${fmt(p[0] - s / 2)}" y="${fmt(p[1] - s / 2)}" width="${fmt(s)}" height="${fmt(s)}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" ${NS}/>`;
}
export function ovCircle(p, k, size, { fill = '#fff', stroke = BLUE } = {}) {
  return `<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="${fmt(size * k / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" ${NS}/>`;
}
export function ovPath(d, { color = BLUE, w = 1, opacity = 1, dash = '' } = {}) {
  return `<path d="${d}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${w}" ${dash ? `stroke-dasharray="${dash}"` : ''} ${NS}/>`;
}
