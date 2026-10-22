// anchors.js — アンカー追加ツール（+）とアンカー削除ツール（-）
//
// アンカー追加:
//   ・ポインターを線に近づけると、線上の最寄りの点に小さな「+」を表示（選択していないパスでも可）
//   ・クリック/タップでその点にアンカーを正確に挿入（ド・カステリョ分割で形は変わらない）
//   ・押したままドラッグすると、挿入したアンカーをそのまま動かせる（押してから離すまでが Undo 1回分）
//   ・挿入したアンカーは選択状態になるので、点編集ツールに切り替えてすぐ動かせる
//   ・タッチにはホバーが無いので、タップした位置の最寄りの線に挿入する
// アンカー削除:
//   ・ポインターを合わせたアンカーを強調表示。クリック/タップで削除
//   ・開いたパスは2点、閉じたパスは3点より減らせない（トーストで知らせて何もしない）
//   ・隣のアンカーの外側のハンドルは残す（形は隣どうしを直接つなぐ形になる）

import { doc } from '../../model/doc.js';
import { editor } from '../editor.js';
import { hitPx, HIT_TOUCH_POINT, HIT_TOUCH_LINE } from '../../util.js';
import { nearestOnPath, insertAnchor, removeAnchor, pathToD, pathBBox } from '../../model/path.js';
import { dist } from '../../geom/bezier.js';
import { BLUE, ovSquare, ovPath, ovLine } from '../overlay.js';
import { fmt } from '../../util.js';
import { toast } from '../../ui/toast.js';
import { t } from '../../i18n.js';

const RED = '#dc2626';
const clone = (o) => JSON.parse(JSON.stringify(o));

// ── 追加ツール ──
let addHover = null;   // { path, r: {segIndex,t,pt,d} } | null
let addDrag = null;

// 指の位置/ポインターに近い線上の点（全パス対象）。アンカーのすぐ近くは除く
function findLinePoint(ev) {
  const k = editor.view.px(1);
  const tol = hitPx(ev, 12, HIT_TOUCH_LINE) * k;
  let best = null;
  for (const p of doc.paths) {
    if (p.anchors.length < 2) continue;
    const bb = pathBBox(p);
    const m = tol + p.strokeMm / 2;
    if (ev.pt[0] < bb.minX - m || ev.pt[0] > bb.maxX + m || ev.pt[1] < bb.minY - m || ev.pt[1] > bb.maxY + m) continue;
    const r = nearestOnPath(p, ev.pt);
    if (!r || r.d - p.strokeMm / 2 > tol) continue;
    if (!best || r.d < best.r.d) best = { path: p, r };
  }
  if (!best) return null;
  // 既存のアンカーとほぼ同じ位置には挿入しない（同じ位置に重なるアンカーができてしまう）
  const A = best.path.anchors, n = A.length, seg = best.r.segIndex;
  const near = 3 * k;
  if (dist(best.r.pt, A[seg].p) < near || dist(best.r.pt, A[(seg + 1) % n].p) < near) return null;
  return best;
}

export const addAnchorTool = {
  id: 'addanchor',

  hover(ev) {
    const h = findLinePoint(ev);
    const same = (!h && !addHover) || (h && addHover && h.path === addHover.path && dist(h.r.pt, addHover.r.pt) < 1e-9);
    if (!same) { addHover = h; editor.requestRender(); }
  },

  down(ev) {
    const h = findLinePoint(ev);
    addHover = null;
    if (!h) { editor.requestRender(); return; }
    const idx = insertAnchor(h.path, h.r.segIndex, h.r.t);
    editor.setSel([h.path.id]);
    editor.setAnchorSel([{ pid: h.path.id, i: idx }]);
    doc.notify('change');
    addDrag = { pid: h.path.id, i: idx, start: h.r.pt, orig: clone(h.path.anchors[idx]), sx: ev.sx, sy: ev.sy, moved: false };
  },

  move(ev) {
    const d = addDrag;
    if (!d) return;
    if (!d.moved && Math.hypot(ev.sx - d.sx, ev.sy - d.sy) < 3) return;
    d.moved = true;
    const p = doc.getPath(d.pid);
    if (!p) return;
    const a = p.anchors[d.i];
    const dx = ev.pt[0] - d.start[0], dy = ev.pt[1] - d.start[1];
    const o = d.orig;
    a.p = [o.p[0] + dx, o.p[1] + dy];
    a.in = o.in ? [o.in[0] + dx, o.in[1] + dy] : null;
    a.out = o.out ? [o.out[0] + dx, o.out[1] + dy] : null;
    doc.notify('change');
  },

  up() {
    const d = addDrag;
    addDrag = null;
    if (d) doc.commit();    // 挿入とドラッグ移動を合わせて Undo 1回分
  },

  cancel() {
    if (addDrag) { addDrag = null; doc.revert(); }
    editor.requestRender();
  },

  reset() { addDrag = null; addHover = null; },
  deactivate() { addDrag = null; addHover = null; },

  overlay(k) {
    const out = [];
    const h = addHover;
    if (h && !addDrag) {
      out.push(ovPath(pathToD(h.path), { w: 1, opacity: 0.55 }));
      const p = h.r.pt, s = 7 * k;
      out.push(`<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="${fmt(s * 1.35)}" fill="#fff" stroke="${BLUE}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`);
      out.push(ovLine([p[0] - s * 0.75, p[1]], [p[0] + s * 0.75, p[1]], { w: 1.8 }));
      out.push(ovLine([p[0], p[1] - s * 0.75], [p[0], p[1] + s * 0.75], { w: 1.8 }));
    }
    return out.join('');
  },
};

// ── 削除ツール ──
let delHover = null;   // { pid, i } | null

function findAnchor(ev) {
  const k = editor.view.px(1);
  const R = hitPx(ev, 11, HIT_TOUCH_POINT) * k;
  let best = null;
  for (const p of doc.paths) {
    p.anchors.forEach((a, i) => {
      const d = dist(ev.pt, a.p);
      if (d <= R && (!best || d < best.d)) best = { d, pid: p.id, i };
    });
  }
  return best;
}

// 削除できるか（開=2点, 閉=3点を下回らない）
export function canRemoveAnchor(path) {
  return path.anchors.length > (path.closed ? 3 : 2);
}

// 1点削除（Undo 1回分）。できなければ toast して false
export function removeAnchorWithCheck(pid, i) {
  const p = doc.getPath(pid);
  if (!p || !p.anchors[i]) return false;
  if (!canRemoveAnchor(p)) { toast(p.closed ? t('toast.minAnchorsClosed') : t('toast.minAnchors')); return false; }
  removeAnchor(p, i);
  if (!p.closed) {   // 端点を消したとき、新しい端点に残る「消えた側へ向かうハンドル」を外す
    p.anchors[0].in = null;
    p.anchors[p.anchors.length - 1].out = null;
  }
  editor.setAnchorSel([]);
  doc.commit();
  return true;
}

export const delAnchorTool = {
  id: 'delanchor',

  hover(ev) {
    const h = findAnchor(ev);
    const key = h ? `${h.pid}:${h.i}` : '';
    const cur = delHover ? `${delHover.pid}:${delHover.i}` : '';
    if (key !== cur) { delHover = h ? { pid: h.pid, i: h.i } : null; editor.requestRender(); }
  },

  down(ev) {
    const h = findAnchor(ev);
    delHover = null;
    if (!h) { editor.requestRender(); return; }
    removeAnchorWithCheck(h.pid, h.i);
  },

  reset() { delHover = null; },
  deactivate() { delHover = null; },

  overlay(k) {
    const out = [];
    // 手がかりとして全パスのアンカーを小さく見せる。ホバー中のものは赤で大きく
    for (const p of doc.paths) {
      p.anchors.forEach((a, i) => {
        const hot = delHover && delHover.pid === p.id && delHover.i === i;
        if (hot) {
          out.push(ovPath(pathToD(p), { w: 1, opacity: 0.55, color: RED }));
          out.push(ovSquare(a.p, k, 12, { fill: '#fee2e2', stroke: RED }));
          const s = 4 * k;
          out.push(ovLine([a.p[0] - s, a.p[1]], [a.p[0] + s, a.p[1]], { color: RED, w: 1.8 }));
        } else {
          out.push(ovSquare(a.p, k, 6, { fill: '#fff', stroke: '#8aa3cc' }));
        }
      });
    }
    return out.join('');
  },
};
