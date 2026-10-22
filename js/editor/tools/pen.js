// pen.js — ペンツール（Illustrator 方式）
//
// ・クリック = コーナーアンカー、押したままドラッグ = なめらかなアンカー（対称ハンドル）
// ・最初のアンカーをクリックすると閉じて終了
// ・Enter / Esc / ダブルクリック(タップ) / 「完了」ボタンで開いたパスを確定
// ・既存の開いたパスの端点をクリックすると、その続きを描ける（先頭なら向きを反転して継ぎ足す）
// ・Backspace / Delete で直前のアンカーを取り消し
// ・Shift で直前のアンカーから 45° 刻みに拘束
// パスは最初のクリックで doc に追加し、アンカーを置くたびに commit する（Undo は1アンカー単位）。

import { doc } from '../../model/doc.js';
import { editor } from '../editor.js';
import { makePath, anchor, reversePath, pathToD } from '../../model/path.js';
import { dist } from '../../geom/bezier.js';
import { BLUE, ovSquare, ovCircle, ovPath } from '../overlay.js';
import { fmt, hitPx, HIT_TOUCH_POINT } from '../../util.js';

let curId = null;
let drag = null;
let hoverPt = null;

const curPath = () => (curId ? doc.getPath(curId) : null);

function radius(ev) { return hitPx(ev, 10, HIT_TOUCH_POINT) * editor.view.px(1); }

function snap45(from, pt) {
  const dx = pt[0] - from[0], dy = pt[1] - from[1];
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const l = Math.hypot(dx, dy);
  return [from[0] + Math.cos(a) * l, from[1] + Math.sin(a) * l];
}

export function penFinish() {
  const p = curPath();
  curId = null; drag = null;
  if (p) {
    if (p.anchors.length < 2) { doc.removeIds([p.id]); editor.clearSel(); } else editor.setSel([p.id]);
    doc.commit();
  }
  editor.emit('pen');
  editor.requestRender();
}

function hitEndpoint(pt, R) {
  for (const p of doc.paths) {
    if (p.closed || p.anchors.length < 1) continue;
    if (dist(pt, p.anchors[p.anchors.length - 1].p) <= R) return { p, end: 'last' };
    if (p.anchors.length > 1 && dist(pt, p.anchors[0].p) <= R) return { p, end: 'first' };
  }
  return null;
}

export const penTool = {
  id: 'pen',

  get active() { return !!curId; },

  down(ev) {
    let pt = ev.pt;
    const R = radius(ev);
    let p = curPath();
    if (curId && !p) curId = null;
    if (!p) {
      const ep = hitEndpoint(pt, R);
      if (ep) { // 既存パスの続きを描く
        p = ep.p;
        if (ep.end === 'first') reversePath(p);
        curId = p.id;
        editor.setSel([p.id]);
        editor.emit('pen');
        return;
      }
      p = makePath({ anchors: [anchor(pt[0], pt[1])] });
      doc.addPath(p);
      curId = p.id;
      editor.setSel([p.id]);
      drag = { pid: p.id, i: 0, start: pt, sx: ev.sx, sy: ev.sy };
      doc.notify('change');
      editor.emit('pen');
      return;
    }
    if (ev.isDouble) { penFinish(); return; }
    if (p.anchors.length >= 3 && dist(pt, p.anchors[0].p) <= R) {
      p.closed = true;
      penFinish();
      return;
    }
    const last = p.anchors[p.anchors.length - 1];
    if (ev.shift) pt = snap45(last.p, pt);
    p.anchors.push(anchor(pt[0], pt[1]));
    drag = { pid: p.id, i: p.anchors.length - 1, start: pt, sx: ev.sx, sy: ev.sy };
    doc.notify('change');
  },

  move(ev) {
    hoverPt = ev.pt;
    if (!drag) { editor.requestRender(); return; }
    const p = doc.getPath(drag.pid);
    if (!p) return;
    const a = p.anchors[drag.i];
    if (Math.hypot(ev.sx - drag.sx, ev.sy - drag.sy) < 3) return;
    a.out = [ev.pt[0], ev.pt[1]];
    a.in = ev.alt ? a.in : [2 * a.p[0] - ev.pt[0], 2 * a.p[1] - ev.pt[1]];
    doc.notify('change');
  },

  up() {
    if (drag) { drag = null; doc.commit(); }
  },

  cancel() {
    // 2本指に切り替わったとき: 押下中のアンカーのハンドルドラッグだけやめる（アンカー自体は残す）
    drag = null;
  },

  hover(ev) { hoverPt = ev.pt; editor.requestRender(); },

  reset() { curId = null; drag = null; },

  deactivate() { if (curId) penFinish(); hoverPt = null; },

  key(e) {
    if (e.key === 'Enter' || e.key === 'Escape') { if (curId) { penFinish(); return true; } return false; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && curId) {
      const p = curPath();
      if (p) {
        p.anchors.pop();
        if (p.anchors.length < 1) { doc.removeIds([p.id]); curId = null; editor.clearSel(); }
        doc.commit();
        editor.emit('pen');
      }
      return true;
    }
    return false;
  },

  overlay(k) {
    const out = [];
    const p = curPath();
    if (p) {
      out.push(ovPath(pathToD(p), { w: 1, opacity: 0.6 }));
      // ゴム紐: 最後のアンカーからカーソルまで
      const last = p.anchors[p.anchors.length - 1];
      if (hoverPt && !drag && last) {
        const c1 = last.out || last.p;
        out.push(ovPath(`M${fmt(last.p[0])} ${fmt(last.p[1])}C${fmt(c1[0])} ${fmt(c1[1])} ${fmt(hoverPt[0])} ${fmt(hoverPt[1])} ${fmt(hoverPt[0])} ${fmt(hoverPt[1])}`, { w: 1, opacity: 0.7, dash: '4 3' }));
      }
      p.anchors.forEach((a, i) => {
        if (a.out) out.push(ovPath(`M${fmt(a.p[0])} ${fmt(a.p[1])}L${fmt(a.out[0])} ${fmt(a.out[1])}`, { w: 1, color: '#6b8fd6' }));
        if (a.in) out.push(ovPath(`M${fmt(a.p[0])} ${fmt(a.p[1])}L${fmt(a.in[0])} ${fmt(a.in[1])}`, { w: 1, color: '#6b8fd6' }));
        out.push(ovSquare(a.p, k, 8, { fill: i === p.anchors.length - 1 ? BLUE : '#fff' }));
      });
      // 閉じられる合図
      if (hoverPt && p.anchors.length >= 3 && dist(hoverPt, p.anchors[0].p) <= 10 * k) {
        out.push(ovCircle(p.anchors[0].p, k, 16, { fill: 'none', stroke: '#16a34a' }));
      }
    } else if (hoverPt) {
      // 続きを描ける端点の合図
      const ep = hitEndpoint(hoverPt, 10 * k);
      if (ep) out.push(ovCircle(ep.end === 'last' ? ep.p.anchors[ep.p.anchors.length - 1].p : ep.p.anchors[0].p, k, 16, { fill: 'none', stroke: '#16a34a' }));
    }
    return out.join('');
  },
};
