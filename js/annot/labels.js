// labels.js — 記号（A, B, …, Z, AA…）と注記テキスト（長さ・太さ）の計算（DOM非依存）
//
// 注記は「パスから自動生成する表示物」で、データとしては path.annot（位置オフセット）だけを持つ。
// 長さ = ベジェ弧長 + 端の余長（設定）を 1mm に丸めたもの。
// 太さ = 線幅に最も近い規格（番手 / AWG / mm のみ）。
// 文言は i18n の t() を通す（言語を切り替えると注記も切り替わる）。

import { t } from '../i18n.js';
import { pathLength, pathBBox, flattenPath, DEFAULT_ANNOT } from '../model/path.js';
import { paperDims } from '../model/doc.js';
import { contentBox } from '../print/safe.js';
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
// まだ動かしていない注記（既定オフセット）は、右上 → 左上 → 上 → 下 の順に
// 用紙の印刷範囲へ収まる位置を探す。用紙端のパスの注記がはみ出して
// 分割印刷になってしまうのを防ぐため。どこにも収まらなければはみ出しが最小の位置。
export function annotLayout(path, doc) {
  const bb = pathBBox(path);
  const size = doc.settings.annotSize;
  const ap = annotParts(path, doc);
  const w = estimateTextWidth(ap.text, size) + (ap.label.length ? size * 0.1 : 0);
  const rectAt = (x, y) => ({ minX: x, minY: y - size * 0.95, maxX: x + w, maxY: y + size * 0.28 });
  let x = bb.maxX + path.annot.dx;
  let y = bb.minY + path.annot.dy; // ベースライン
  if (path.annot.dx === DEFAULT_ANNOT.dx && path.annot.dy === DEFAULT_ANNOT.dy && doc.page) {
    const cb = contentBox(paperDims(doc.page), doc.page);
    const g = DEFAULT_ANNOT.dx;
    const cands = [
      [x, y],                                  // 右上
      [bb.minX - g - w, y],                    // 左上
      [bb.maxX - w, bb.minY - g],              // 上（右揃え）
      [bb.minX, bb.minY - g],                  // 上（左揃え）
      [bb.minX, bb.maxY + g + size * 0.95],    // 下
    ];
    const overflow = ([cx, cy]) => {
      const r = rectAt(cx, cy);
      return Math.max(0, cb.minX - r.minX) + Math.max(0, r.maxX - cb.maxX)
        + Math.max(0, cb.minY - r.minY) + Math.max(0, r.maxY - cb.maxY);
    };
    let best = cands[0], bestO = overflow(best);
    for (const c of cands) {
      const o = overflow(c);
      if (o < bestO - 1e-6) { best = c; bestO = o; }
      if (bestO === 0) break;
    }
    [x, y] = best;
  }
  const rect = rectAt(x, y);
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

// 注記の並べ直し: 指定したパス（既定は全部）の注記を、
//   ・用紙の印刷範囲からはみ出さない
//   ・先に置いた注記と重ならない
//   ・針金の線（パスを平坦化した点）になるべくかからない
// 位置へ置き直し、path.annot に明示オフセットとして保存する。
// 描画のたびに計算すると重いので、取り込み直後とボタン操作のときだけ実行する。
export function autoPlaceAnnots(doc, ids = null) {
  const targetSet = ids ? new Set(ids) : null;
  const all = doc.paths.filter((p) => p.anchors.length >= 2);
  const targets = all.filter((p) => !targetSet || targetSet.has(p.id));
  if (!targets.length) return;
  const cb = contentBox(paperDims(doc.page), doc.page);
  const size = doc.settings.annotSize;
  const g = DEFAULT_ANNOT.dx;

  // 障害物: 対象外の注記と、全パスの点列
  const placed = all.filter((p) => !targets.includes(p)).map((p) => annotLayout(p, doc).rect);
  const wirePts = [];
  for (const p of all) for (const q of flattenPath(p, 8)) wirePts.push(q);

  const overlap = (a, b) => Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX))
    * Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const overflow = (r) => Math.max(0, cb.minX - r.minX) + Math.max(0, r.maxX - cb.maxX)
    + Math.max(0, cb.minY - r.minY) + Math.max(0, r.maxY - cb.maxY);

  // 大きいパスから先に置く（小さいパスは隙間に入りやすい）
  const order = targets.map((p) => ({ p, bb: pathBBox(p) }))
    .sort((a, b) => ((b.bb.maxX - b.bb.minX) * (b.bb.maxY - b.bb.minY)) - ((a.bb.maxX - a.bb.minX) * (a.bb.maxY - a.bb.minY)));

  for (const { p, bb } of order) {
    const L = annotLayout(p, doc);
    const w = L.w;
    const lineH = size * 1.25;
    const rectAt = (x, y) => ({ minX: x, minY: y - size * 0.95, maxX: x + w, maxY: y + size * 0.28 });
    const cands = [];
    for (let k = 0; k < 5; k++) {
      const up = bb.minY - g - k * lineH;
      const down = bb.maxY + g + size * 0.95 + k * lineH;
      cands.push([bb.maxX + g, up], [bb.minX - g - w, up], [bb.maxX - w, up], [bb.minX, up],
        [bb.minX, down], [bb.maxX - w, down], [bb.maxX + g, down - size], [bb.minX - g - w, down - size]);
    }
    const midY = (bb.minY + bb.maxY) / 2 + size * 0.35;
    cands.push([bb.maxX + g, midY], [bb.minX - g - w, midY]);

    let best = null;
    cands.forEach(([x, y], i) => {
      const r = rectAt(x, y);
      let s = overflow(r) * 1000;
      for (const o of placed) s += overlap(r, o) * 20;
      let hits = 0;
      for (const q of wirePts) if (q[0] >= r.minX && q[0] <= r.maxX && q[1] >= r.minY && q[1] <= r.maxY) hits++;
      s += hits * 4 + i * 0.05; // 同点なら候補の順（パスに近い方）を優先
      if (!best || s < best.s) best = { s, x, y, r };
    });
    p.annot = { dx: best.x - bb.maxX, dy: best.y - bb.minY };
    // 既定値と一致すると「未移動」扱いに戻ってしまうので、ごくわずかにずらす
    if (p.annot.dx === DEFAULT_ANNOT.dx && p.annot.dy === DEFAULT_ANNOT.dy) p.annot.dx += 1e-3;
    placed.push(best.r);
  }
}
