// select.js — 選択ツール
//
// クリック/タップで選択（Shift で追加）、空きでドラッグ → 矩形選択（マーキー）、
// 選択物のドラッグで移動、バウンディングボックスのハンドルで拡大縮小（Shift=縦横比維持、
// Alt=中心基準）、上の丸いハンドルで回転（Shift=15°刻み）。
// 注記・タイトルブロック・一覧表は、ドラッグでその位置だけを動かす（パスは動かない）。
// ドラッグ中は「開始時の複製(orig)」に毎回行列を掛け直すので、誤差が累積しない。

import { doc, underlayCornerScale } from '../../model/doc.js';
import { editor } from '../editor.js';
import { hitPx, HIT_TOUCH_POINT, HIT_TOUCH_LINE } from '../../util.js';
import { transformPath, translatePath, flattenPath, pathBBox } from '../../model/path.js';
import { about, scale, rotate, apply, scaleFactor, translate } from '../../geom/affine.js';
import { segIntersectsRect, dist } from '../../geom/bezier.js';
import { BLUE, ovRect, ovSquare, ovCircle, ovLine } from '../overlay.js';
import { annotLayout } from '../../annot/labels.js';
import { titleLayout } from '../../annot/titleblock.js';
import { summaryLayout } from '../../annot/summary.js';
import { textObjLayout } from '../../render/render.js';

const HANDLES = [
  { id: 'nw', fx: -1, fy: -1, cur: 'nwse-resize' }, { id: 'n', fx: 0, fy: -1, cur: 'ns-resize' },
  { id: 'ne', fx: 1, fy: -1, cur: 'nesw-resize' }, { id: 'e', fx: 1, fy: 0, cur: 'ew-resize' },
  { id: 'se', fx: 1, fy: 1, cur: 'nwse-resize' }, { id: 's', fx: 0, fy: 1, cur: 'ns-resize' },
  { id: 'sw', fx: -1, fy: 1, cur: 'nesw-resize' }, { id: 'w', fx: -1, fy: 0, cur: 'ew-resize' },
];
const ROT_OFFSET_PX = 26;
const UNDER_COLOR = '#e07a1f';
const UNDER_CORNERS = [['nw', 'nwse-resize'], ['ne', 'nesw-resize'], ['sw', 'nesw-resize'], ['se', 'nwse-resize']];

// ロック解除中の下絵の四隅（拡大縮小ハンドル）。[{id, pt, cur}]。動かせる下絵がなければ空
function underlayHandles() {
  const u = doc.underlay;
  if (!u || !u.visible || u.locked) return [];
  return UNDER_CORNERS.map(([id, cur]) => ({
    id, cur, pt: [id.includes('e') ? u.x + u.w : u.x, id.includes('s') ? u.y + u.h : u.y],
  }));
}
function hitUnderHandle(ev) {
  const R = hitPx(ev, 10, HIT_TOUCH_POINT) * editor.view.px(1);
  let best = null, bd = Infinity;
  for (const h of underlayHandles()) {
    const d = dist(ev.pt, h.pt);
    if (d <= R && d < bd) { bd = d; best = h; }
  }
  return best;
}

let drag = null;
let marqueeRect = null;

const clone = (o) => JSON.parse(JSON.stringify(o));

function handlePts(b, k) {
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  const pts = HANDLES.map((h) => ({
    ...h, pt: [h.fx < 0 ? b.minX : h.fx > 0 ? b.maxX : cx, h.fy < 0 ? b.minY : h.fy > 0 ? b.maxY : cy],
  }));
  pts.push({ id: 'rot', pt: [cx, b.minY - ROT_OFFSET_PX * k], cur: 'grab' });
  return { pts, c: [cx, cy] };
}

function snapshot(ids) {
  const m = new Map();
  for (const id of ids) {
    const p = doc.getPath(id);
    if (p) { m.set(id, clone(p)); continue; }
    const x = doc.getText(id);
    if (x) m.set(id, clone(x));
  }
  return m;
}

function applyMatrix(orig, m, scaleText) {
  const sf = scaleFactor(m);
  for (const [id, o] of orig) {
    const p = doc.getPath(id);
    if (p) { p.anchors = clone(o.anchors); transformPath(p, m); continue; }
    const x = doc.getText(id);
    if (x) {
      const q = apply(m, [o.x, o.y]);
      x.x = q[0]; x.y = q[1];
      if (scaleText) x.size = Math.max(1, Math.round(o.size * sf * 100) / 100);
    }
  }
}

function hitHandle(ev) {
  const b = editor.selBounds();
  if (!b) return null;
  const k = editor.view.px(1);
  const R = hitPx(ev, 10, HIT_TOUCH_POINT) * k;
  const { pts, c } = handlePts(b, k);
  // 回転ハンドルを先に（ボックスが小さいとき角と重なりにくいように）
  const order = [pts[pts.length - 1], ...pts.slice(0, -1)];
  for (const h of order) if (dist(ev.pt, h.pt) <= R) return { h, b, c };
  return null;
}

function marqueeSelect(r, additive, base) {
  const ids = additive ? new Set(base) : new Set();
  for (const p of doc.paths) {
    if (p.anchors.length < 1) continue;
    const pts = flattenPath(p, 12);
    let hit = pts.some((q) => q[0] >= r.minX && q[0] <= r.maxX && q[1] >= r.minY && q[1] <= r.maxY);
    for (let i = 0; !hit && i + 1 < pts.length; i++) hit = segIntersectsRect(pts[i], pts[i + 1], r);
    if (hit) ids.add(p.id);
  }
  for (const x of doc.texts) {
    const t = textObjLayout(x).rect;
    if (t.maxX >= r.minX && t.minX <= r.maxX && t.maxY >= r.minY && t.minY <= r.maxY) ids.add(x.id);
  }
  editor.setSel(ids);
}

export const selectTool = {
  id: 'select',

  down(ev) {
    const k = editor.view.px(1);
    // 1) 拡大縮小・回転ハンドル
    const hh = hitHandle(ev);
    if (hh) {
      const orig = snapshot(editor.sel);
      if (hh.h.id === 'rot') {
        drag = { kind: 'rotate', orig, c: hh.c, a0: Math.atan2(ev.pt[1] - hh.c[1], ev.pt[0] - hh.c[0]), moved: true };
      } else {
        drag = { kind: 'scale', orig, h: hh.h, b: hh.b, grab: ev.pt, moved: true };
      }
      return;
    }
    // 1.5) 下絵（ロック解除中）の四隅: 縦横比を保って拡大縮小。1 回の操作 = Undo 1 ステップ
    const uh = hitUnderHandle(ev);
    if (uh) {
      const u = doc.underlay;
      drag = { kind: 'underscale', corner: uh.id, o: { x: u.x, y: u.y, w: u.w, h: u.h }, moved: true };
      return;
    }
    // 2) 要素
    const hit = editor.hitTest(ev.pt, hitPx(ev, 9, HIT_TOUCH_LINE));
    if (hit) {
      if (hit.kind === 'annot') {
        if (!editor.sel.has(hit.id)) editor.setSel([hit.id]);
        const p = doc.getPath(hit.id);
        // 自動配置で右上以外に置かれている場合もあるので、表示中の位置からオフセットを取り直す
        const L = annotLayout(p, doc);
        drag = { kind: 'annot', pid: hit.id, start: ev.pt, o: { dx: L.x - L.bb.maxX, dy: L.y - L.bb.minY }, sx: ev.sx, sy: ev.sy, moved: false };
        return;
      }
      if (hit.kind === 'title' || hit.kind === 'summary') {
        const L = hit.kind === 'title' ? titleLayout(doc) : summaryLayout(doc);
        drag = { kind: hit.kind, start: ev.pt, o: [L.x, L.y], sx: ev.sx, sy: ev.sy, moved: false };
        return;
      }
      if (ev.isDouble) {
        if (hit.kind === 'path') { editor.setSel([hit.id]); editor.setTool('direct'); return; }
        if (hit.kind === 'text') { editor.setSel([hit.id]); editor.setTool('text'); editor.emit('focus-text'); return; }
      }
      if (ev.shift) {
        editor.toggleSel(hit.id);
        if (!editor.sel.has(hit.id)) { drag = null; return; }
      } else if (!editor.sel.has(hit.id)) editor.setSel([hit.id]);
      drag = { kind: 'move', start: ev.pt, orig: snapshot(editor.sel), sx: ev.sx, sy: ev.sy, moved: false };
      return;
    }
    // 3) 空き → ロックされていない下絵の上ならその移動、そうでなければマーキー
    if (editor.underlayHit(ev.pt)) {
      if (!ev.shift) editor.clearSel();
      const u = doc.underlay;
      drag = { kind: 'underlay', start: ev.pt, o: [u.x, u.y], sx: ev.sx, sy: ev.sy, moved: false };
      return;
    }
    const base = new Set(editor.sel);
    if (!ev.shift) editor.clearSel();
    drag = { kind: 'marquee', start: ev.pt, base, additive: ev.shift, sx: ev.sx, sy: ev.sy, moved: false };
  },

  move(ev) {
    if (!drag) return;
    const d = drag;
    if (!d.moved && d.sx !== undefined && Math.hypot(ev.sx - d.sx, ev.sy - d.sy) < 3) return;
    d.moved = true;
    switch (d.kind) {
      case 'move': {
        let dx = ev.pt[0] - d.start[0], dy = ev.pt[1] - d.start[1];
        if (ev.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        applyMatrix(d.orig, translate(dx, dy), false);
        break;
      }
      case 'scale': {
        const { b, h, grab } = d;
        const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
        const ax = ev.alt || h.fx === 0 ? cx : (h.fx < 0 ? b.maxX : b.minX);
        const ay = ev.alt || h.fy === 0 ? cy : (h.fy < 0 ? b.maxY : b.minY);
        let sx = 1, sy = 1;
        if (h.fx !== 0 && Math.abs(grab[0] - ax) > 1e-9) sx = (ev.pt[0] - ax) / (grab[0] - ax);
        if (h.fy !== 0 && Math.abs(grab[1] - ay) > 1e-9) sy = (ev.pt[1] - ay) / (grab[1] - ay);
        if (ev.shift && h.fx !== 0 && h.fy !== 0) {
          const s = Math.max(Math.abs(sx), Math.abs(sy));
          sx = (sx < 0 ? -1 : 1) * s; sy = (sy < 0 ? -1 : 1) * s;
        }
        const clampS = (s) => (Math.abs(s) < 0.02 ? (s < 0 ? -0.02 : 0.02) : s);
        applyMatrix(d.orig, about(scale(clampS(sx), clampS(sy)), ax, ay), true);
        break;
      }
      case 'rotate': {
        let a = Math.atan2(ev.pt[1] - d.c[1], ev.pt[0] - d.c[0]) - d.a0;
        if (ev.shift) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
        applyMatrix(d.orig, rotate(a, d.c[0], d.c[1]), false);
        break;
      }
      case 'underscale': {
        const r = underlayCornerScale(d.o, d.corner, ev.pt);
        Object.assign(doc.underlay, r);
        break;
      }
      case 'underlay':
        doc.underlay.x = d.o[0] + ev.pt[0] - d.start[0]; doc.underlay.y = d.o[1] + ev.pt[1] - d.start[1];
        break;
      case 'annot': {
        const p = doc.getPath(d.pid);
        p.annot.dx = d.o.dx + ev.pt[0] - d.start[0];
        p.annot.dy = d.o.dy + ev.pt[1] - d.start[1];
        break;
      }
      case 'title':
        doc.title.x = d.o[0] + ev.pt[0] - d.start[0]; doc.title.y = d.o[1] + ev.pt[1] - d.start[1];
        break;
      case 'summary':
        doc.summary.x = d.o[0] + ev.pt[0] - d.start[0]; doc.summary.y = d.o[1] + ev.pt[1] - d.start[1];
        break;
      case 'marquee': {
        marqueeRect = {
          minX: Math.min(d.start[0], ev.pt[0]), maxX: Math.max(d.start[0], ev.pt[0]),
          minY: Math.min(d.start[1], ev.pt[1]), maxY: Math.max(d.start[1], ev.pt[1]),
        };
        editor.requestRender();
        return;
      }
      default: break;
    }
    doc.notify('change');
  },

  up(ev) {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.kind === 'marquee') {
      if (d.moved && marqueeRect) marqueeSelect(marqueeRect, d.additive, d.base);
      marqueeRect = null;
      editor.requestRender();
      return;
    }
    if (d.moved) doc.commit();
  },

  cancel() {
    if (!drag) return;
    const d = drag;
    drag = null; marqueeRect = null;
    if (d.kind !== 'marquee' && d.moved) doc.revert();
    editor.requestRender();
  },

  reset() { drag = null; marqueeRect = null; },

  hover(ev) {
    const svg = editor.svg;
    const hh = hitHandle(ev);
    if (hh) { svg.style.cursor = hh.h.cur; return; }
    const uh = hitUnderHandle(ev);
    if (uh) { svg.style.cursor = uh.cur; return; }
    svg.style.cursor = editor.hitTest(ev.pt) || editor.underlayHit(ev.pt) ? 'move' : '';
  },

  deactivate() { drag = null; marqueeRect = null; editor.svg.style.cursor = ''; },

  overlay(k) {
    const out = [];
    const b = editor.selBounds();
    if (b) {
      out.push(ovRect(b, { dash: '4 3' }));
      const { pts } = handlePts(b, k);
      const rot = pts[pts.length - 1], n = pts.find((p) => p.id === 'n');
      out.push(ovLine(n.pt, rot.pt));
      for (const h of pts) out.push(h.id === 'rot' ? ovCircle(h.pt, k, 10) : ovSquare(h.pt, k, 9));
    }
    if (marqueeRect) out.push(ovRect(marqueeRect, { fill: BLUE, fillOpacity: 0.08, dash: '3 2' }));
    // ロック解除中の下絵は枠を出す（ドラッグで動かせる）
    const u = doc.underlay;
    if (u && u.visible && !u.locked) {
      out.push(ovRect({ minX: u.x, minY: u.y, maxX: u.x + u.w, maxY: u.y + u.h }, { color: UNDER_COLOR, dash: '6 4' }));
      for (const h of underlayHandles()) out.push(ovSquare(h.pt, k, 11, { fill: '#fff', stroke: UNDER_COLOR }));
    }
    // 注記・タイトル・一覧表の枠（ドラッグできることが分かるよう、選択中パスの注記だけ薄く）
    for (const p of editor.selPaths()) {
      if (p.anchors.length >= 2) out.push(ovRect(annotLayout(p, doc).rect, { dash: '2 2', color: '#7aa2e8' }));
    }
    return out.join('');
  },
};
