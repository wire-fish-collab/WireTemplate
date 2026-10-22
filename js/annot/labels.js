// labels.js — 記号（A, B, …, Z, AA…）と注記テキスト（長さ・太さ）の計算（DOM非依存）
//
// 注記は「パスから自動生成する表示物」で、データとしては path.annot（位置オフセット）だけを持つ。
// 長さ = ベジェ弧長 + 端の余長（設定）を 1mm に丸めたもの。
// 太さ = 線幅に最も近い規格（番手 / AWG / mm のみ）。
// 文言は i18n の t() を通す（言語を切り替えると注記も切り替わる）。

import { t } from '../i18n.js';
import { pathLength, pathBBox, flattenPath } from '../model/path.js';
import { nearestGauge, gaugeKey } from '../geom/gauge.js';
import { estimateTextWidth, fmt } from '../util.js';
import { pointSegDist } from '../geom/bezier.js';

// 0→A, 25→Z, 26→AA …
export function indexToLabel(i) {
  let s = '';
  do { s = String.fromCharCode(65 + (i % 26)) + s; i = Math.floor(i / 26) - 1; } while (i >= 0);
  return s;
}

// まだ使われていない最小の記号（作成順に A, B, C…が割り当たる）
export function nextLabel(paths) {
  const used = new Set(paths.map((p) => p.label));
  let i = 0;
  while (used.has(indexToLabel(i))) i++;
  return indexToLabel(i);
}

// 上から下、左から右の順に振り直す（10mm の行バケットで段を判定）
export function reletter(paths) {
  const keyed = paths.map((p) => {
    const bb = pathBBox(p);
    return { p, row: Math.floor(bb.minY / 10), x: bb.minX, y: bb.minY };
  });
  keyed.sort((a, b) => (a.row - b.row) || (a.x - b.x) || (a.y - b.y));
  keyed.forEach((k, i) => { k.p.label = indexToLabel(i); });
}

// 針金の必要長さ（mm、丸め後）
export function wireLength(path, settings) {
  return Math.round(pathLength(path) + (settings.allowance || 0));
}

// 太さの表示文字列（例: "φ1.2mm (#18)"）
export function gaugeText(strokeMm, settings) {
  const dia = t('annot.dia', { v: fmt(strokeMm, 2) });
  const g = nearestGauge(strokeMm, settings.gaugeSystem);
  if (!g) return dia;
  const name = g.system === 'jp' ? t('gauge.jp', { n: g.n }) : t('gauge.awg', { n: g.n });
  return `${dia} (${name})`;
}

const NB = '  ';

// 注記の構成要素: { label, parts:[文字列...], text }
export function annotParts(path, doc) {
  const s = doc.settings;
  const parts = [];
  if (s.showLength) parts.push(t('annot.len', { v: wireLength(path, s) }));
  if (s.showGauge) parts.push(gaugeText(path.strokeMm, s));
  const label = path.label || '?';
  return { label, parts, text: [label, ...parts].join(NB) };
}

// 注記の配置: テキスト左下の基準点と外接矩形。anchor はパスの外接矩形右上
export function annotLayout(path, doc) {
  const bb = pathBBox(path);
  const size = doc.settings.annotSize;
  const ap = annotParts(path, doc);
  const w = estimateTextWidth(ap.text, size) + (ap.label.length ? size * 0.1 : 0);
  const x = bb.maxX + path.annot.dx;
  const y = bb.minY + path.annot.dy; // ベースライン
  const rect = { minX: x, minY: y - size * 0.95, maxX: x + w, maxY: y + size * 0.28 };
  return { ...ap, x, y, size, w, rect, anchor: [bb.maxX, bb.minY], bb };
}

// 引出線: 注記がパスから約15mm より離れたら、パス上の最近点へ破線を引く
export const LEADER_DIST = 15;
export function annotLeader(path, layout) {
  const r = layout.rect;
  const from = [Math.min(Math.max(layout.bb.maxX, r.minX), r.maxX), r.maxY];
  const pts = flattenPath(path, 12);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
    const { d, t: tt } = pointSegDist(from, a, b);
    if (!best || d < best.d) best = { d, pt: [a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt] };
  }
  if (!best || best.d <= LEADER_DIST) return null;
  return { from, to: best.pt };
}

// 一覧表と規格別の合計
export function summaryData(doc) {
  const s = doc.settings;
  const rows = doc.paths.map((p) => ({
    id: p.id, label: p.label, length: wireLength(p, s), strokeMm: p.strokeMm, gauge: gaugeText(p.strokeMm, s),
  }));
  const map = new Map();
  doc.paths.forEach((p, i) => {
    const key = gaugeKey(p.strokeMm, s.gaugeSystem);
    const g = nearestGauge(p.strokeMm, s.gaugeSystem);
    let e = map.get(key);
    if (!e) {
      e = { key, count: 0, length: 0, name: g ? (g.system === 'jp' ? t('gauge.jp', { n: g.n }) : t('gauge.awg', { n: g.n })) : '', dia: g ? g.d : p.strokeMm };
      map.set(key, e);
    }
    e.count++;
    e.length += rows[i].length;
  });
  const totals = [...map.values()].sort((a, b) => b.dia - a.dia);
  return { rows, totals, totalLength: rows.reduce((a, r) => a + r.length, 0) };
}
