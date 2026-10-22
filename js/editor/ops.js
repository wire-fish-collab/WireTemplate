// ops.js — 選択に対する操作（反転・複製・削除・移動・整列・自動整列・記号の振り直し）
//
// どれも「doc を書き換える → doc.commit()」の形で、Undo の1ステップになる。
// ツールバーのボタンとキー入力（editor が cmd:* として通知）の両方から呼ばれる。

import { doc, paperDims } from '../model/doc.js';
import { editor } from './editor.js';
import { clonePath, transformPath, translatePath, pathBBox } from '../model/path.js';
import { translate, scale, about, mul } from '../geom/affine.js';
import { nextLabel, reletter, annotLayout, autoPlaceAnnots } from '../annot/labels.js';
import { textObjLayout } from '../render/render.js';
import { alignDeltas, distributeDeltas, shelfPack } from '../geom/pack.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { unionRects } from '../util.js';
import { contentBox } from '../print/safe.js';

let nudgeTimer = null;

function moveObjs(ids, dx, dy) {
  for (const p of doc.paths) if (ids.has(p.id)) translatePath(p, dx, dy);
  for (const x of doc.texts) if (ids.has(x.id)) { x.x += dx; x.y += dy; }
}

export function nudge(dx, dy) {
  if (editor.toolId === 'direct' && editor.anchorSel.length) {
    for (const { pid, i } of editor.anchorSel) {
      const p = doc.getPath(pid);
      if (!p || !p.anchors[i]) continue;
      const a = p.anchors[i];
      a.p = [a.p[0] + dx, a.p[1] + dy];
      if (a.in) a.in = [a.in[0] + dx, a.in[1] + dy];
      if (a.out) a.out = [a.out[0] + dx, a.out[1] + dy];
    }
  } else {
    if (!editor.sel.size) return;
    moveObjs(editor.sel, dx, dy);
  }
  doc.notify('change');
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => doc.commit(), 400);
}

export function flip(axis) {
  const b = editor.selBounds();
  if (!b) return;
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  const m = about(axis === 'h' ? scale(-1, 1) : scale(1, -1), cx, cy);
  for (const p of editor.selPaths()) transformPath(p, m);
  for (const x of editor.selTexts()) {
    const w = textObjLayout(x).w;
    if (axis === 'h') x.x = 2 * cx - x.x - w; else x.y = 2 * cy - x.y;
  }
  doc.commit();
}

export function duplicateSel() {
  const ids = [];
  const off = 5;
  for (const p of editor.selPaths()) {
    const c = clonePath(p);
    c.id = doc.newId('p');
    c.label = nextLabel(doc.paths);
    translatePath(c, off, off);
    doc.paths.push(c);
    ids.push(c.id);
  }
  for (const x of editor.selTexts()) {
    const c = { ...x, id: doc.newId('t'), x: x.x + off, y: x.y + off };
    doc.texts.push(c);
    ids.push(c.id);
  }
  if (!ids.length) return;
  doc.commit();
  editor.setSel(ids);
}

export function deleteSel() {
  if (!editor.sel.size) return;
  doc.removeIds([...editor.sel]);
  editor.clearSel();
  doc.commit();
}

// 外接矩形（線幅込み）。整列・等間隔・自動整列の基準
function objRect(id) {
  const p = doc.getPath(id);
  if (p) return pathBBox(p, true);
  const x = doc.getText(id);
  return x ? textObjLayout(x).rect : null;
}

export function align(mode) {
  const rects = [...editor.sel].map((id) => ({ id, ...objRect(id) })).filter((r) => r.minX !== undefined);
  const d = alignDeltas(rects, mode);
  if (!Object.keys(d).length) { toast(t('toast.need2')); return; }
  for (const [id, [dx, dy]] of Object.entries(d)) moveObjs(new Set([id]), dx, dy);
  doc.commit();
}

export function distribute(axis) {
  const rects = [...editor.sel].map((id) => ({ id, ...objRect(id) })).filter((r) => r.minX !== undefined);
  const d = distributeDeltas(rects, axis);
  if (!Object.keys(d).length) { toast(t('toast.need3')); return; }
  for (const [id, [dx, dy]] of Object.entries(d)) moveObjs(new Set([id]), dx, dy);
  doc.commit();
}

// 自動整列: 選択（無ければ全部）のパスを、注記の場所込みの矩形で棚詰めする
export function autoArrange() {
  const sel = editor.selPaths();
  const targets = sel.length ? sel : doc.paths.slice();
  if (!targets.length) return;
  const pd = paperDims(doc.page);
  const cb = contentBox(pd, doc.page);
  const items = targets.map((p) => {
    const r = unionRects([pathBBox(p, true), p.anchors.length >= 2 ? annotLayout(p, doc).rect : null]);
    return { id: p.id, w: r.maxX - r.minX, h: r.maxY - r.minY, r };
  });
  const { places, overflow } = shelfPack(items, { x: cb.minX, y: cb.minY, w: cb.maxX - cb.minX, h: cb.maxY - cb.minY }, 8);
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  for (const pl of places) {
    const it = byId[pl.id];
    translatePath(doc.getPath(pl.id), pl.x - it.r.minX, pl.y - it.r.minY);
  }
  doc.commit();
  if (overflow) toast(t('toast.overflow'));
}

export function relabel() {
  if (!doc.paths.length) return;
  reletter(doc.paths);
  doc.commit();
}

// 注記の並べ直し: 選択（無ければ全部）のパスの注記を重ならない位置へ置き直す
export function placeAnnots() {
  const sel = editor.selPaths();
  if (!doc.paths.length) return;
  autoPlaceAnnots(doc, sel.length ? sel.map((p) => p.id) : null);
  doc.commit();
}

export function initOps() {
  editor.on((what, arg) => {
    switch (what) {
      case 'cmd:delete': deleteSel(); break;
      case 'cmd:nudge': nudge(arg[0], arg[1]); break;
      case 'cmd:duplicate': duplicateSel(); break;
      default: break;
    }
  });
}
export { translate, mul };
