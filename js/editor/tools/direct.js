// direct.js — ダイレクト選択ツール（アンカーとハンドルの編集）
//
// ・選択中のパスのアンカーを四角、選択アンカーとその隣のハンドルを丸で表示
// ・アンカー/ハンドルのドラッグで移動。なめらかなアンカーのハンドルは反対側が連動して
//   一直線を保つ。Alt（タッチではトグルボタン）で連動を外して独立に動かす
// ・線の上をダブルクリック/ダブルタップ → その位置にアンカーを正確に挿入（形は変わらない）
// ・アンカーをダブルクリック → コーナー⇔なめらかを切替
// ・Delete / Backspace で選択アンカーを削除
// ・線の上のドラッグはパス全体の移動、空きのドラッグはアンカーの矩形選択
// ボタン用の操作（開閉・変換・アンカー削除）も、このファイルから export する。

import { doc } from '../../model/doc.js';
import { editor } from '../editor.js';
import { hitPx, HIT_TOUCH_POINT, HIT_TOUCH_LINE } from '../../util.js';
import {
  nearestOnPath, insertAnchor, toggleSmooth, isSmooth, pathToD, translatePath, removeAnchor,
} from '../../model/path.js';
import { dist } from '../../geom/bezier.js';
import { BLUE, ovRect, ovSquare, ovCircle, ovLine, ovPath } from '../overlay.js';

let drag = null;
let marqueeRect = null;
const clone = (o) => JSON.parse(JSON.stringify(o));
const keyOf = (pid, i) => `${pid}:${i}`;
const isSel = (pid, i) => editor.anchorSel.some((a) => a.pid === pid && a.i === i);

// ハンドルを表示するアンカー: 選択アンカーとその両隣
function handleAnchors() {
  const set = new Map();
  for (const { pid, i } of editor.anchorSel) {
    const p = doc.getPath(pid);
    if (!p) continue;
    const n = p.anchors.length;
    for (const j of [i - 1, i, i + 1]) {
      const jj = p.closed ? (j + n) % n : j;
      if (jj >= 0 && jj < n) set.set(keyOf(pid, jj), { pid, i: jj });
    }
  }
  return [...set.values()];
}

function hitAnchorOrHandle(ev) {
  const k = editor.view.px(1);
  const R = hitPx(ev, 10, HIT_TOUCH_POINT) * k;
  let best = null;
  const consider = (d, v) => { if (d <= R && (!best || d < best.d)) best = { d, ...v }; };
  for (const { pid, i } of handleAnchors()) {
    const a = doc.getPath(pid).anchors[i];
    if (a.in) consider(dist(ev.pt, a.in), { kind: 'handle', pid, i, which: 'in' });
    if (a.out) consider(dist(ev.pt, a.out), { kind: 'handle', pid, i, which: 'out' });
  }
  if (best) return best; // ハンドルはアンカーより優先
  for (const p of editor.selPaths()) {
    p.anchors.forEach((a, i) => consider(dist(ev.pt, a.p), { kind: 'anchor', pid: p.id, i }));
  }
  return best;
}

function snapshotAnchors(list) {
  const m = new Map();
  for (const { pid, i } of list) {
    const a = doc.getPath(pid)?.anchors[i];
    if (a) m.set(keyOf(pid, i), clone(a));
  }
  return m;
}

export const directTool = {
  id: 'direct',

  down(ev) {
    const hit = hitAnchorOrHandle(ev);
    if (hit && hit.kind === 'anchor') {
      if (ev.isDouble) {
        toggleSmooth(doc.getPath(hit.pid), hit.i);
        doc.commit();
        return;
      }
      if (!isSel(hit.pid, hit.i)) {
        editor.setAnchorSel(ev.shift ? [...editor.anchorSel, { pid: hit.pid, i: hit.i }] : [{ pid: hit.pid, i: hit.i }]);
      } else if (ev.shift) {
        editor.setAnchorSel(editor.anchorSel.filter((a) => !(a.pid === hit.pid && a.i === hit.i)));
        return;
      }
      drag = { kind: 'anchor', start: ev.pt, orig: snapshotAnchors(editor.anchorSel), sx: ev.sx, sy: ev.sy, moved: false };
      return;
    }
    if (hit && hit.kind === 'handle') {
      const a = doc.getPath(hit.pid).anchors[hit.i];
      drag = {
        kind: 'handle', pid: hit.pid, i: hit.i, which: hit.which, orig: clone(a), smooth: isSmooth(a),
        sx: ev.sx, sy: ev.sy, moved: false,
      };
      return;
    }
    // 選択中パスの線上: ダブル=アンカー挿入、ドラッグ=パス移動
    const k = editor.view.px(1);
    const tol = hitPx(ev, 9, HIT_TOUCH_LINE) * k;
    let seg = null;
    for (const p of editor.selPaths()) {
      if (p.anchors.length < 2) continue;
      const r = nearestOnPath(p, ev.pt);
      if (r && r.d - p.strokeMm / 2 <= tol && (!seg || r.d < seg.r.d)) seg = { p, r };
    }
    if (seg) {
      if (ev.isDouble) {
        const idx = insertAnchor(seg.p, seg.r.segIndex, seg.r.t);
        editor.setAnchorSel([{ pid: seg.p.id, i: idx }]);
        doc.commit();
        return;
      }
      const orig = new Map([[seg.p.id, clone(seg.p)]]);
      drag = { kind: 'movepath', pid: seg.p.id, start: ev.pt, orig, sx: ev.sx, sy: ev.sy, moved: false };
      return;
    }
    // 他のパスをクリック → 選択切替
    const h2 = editor.hitTest(ev.pt, hitPx(ev, 9, HIT_TOUCH_LINE));
    if (h2 && (h2.kind === 'path')) {
      editor.setAnchorSel([]);
      if (ev.shift) editor.addSel(h2.id); else editor.setSel([h2.id]);
      return;
    }
    // 空き → マーキー
    if (!ev.shift) editor.setAnchorSel([]);
    drag = { kind: 'marquee', start: ev.pt, additive: ev.shift, base: [...editor.anchorSel], sx: ev.sx, sy: ev.sy, moved: false };
  },

  move(ev) {
    if (!drag) return;
    const d = drag;
    if (!d.moved && Math.hypot(ev.sx - d.sx, ev.sy - d.sy) < 3) return;
    d.moved = true;
    if (d.kind === 'anchor') {
      let dx = ev.pt[0] - d.start[0], dy = ev.pt[1] - d.start[1];
      if (ev.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      for (const [key, o] of d.orig) {
        const [pid, i] = key.split(':');
        const a = doc.getPath(pid).anchors[+i];
        a.p = [o.p[0] + dx, o.p[1] + dy];
        a.in = o.in ? [o.in[0] + dx, o.in[1] + dy] : null;
        a.out = o.out ? [o.out[0] + dx, o.out[1] + dy] : null;
      }
    } else if (d.kind === 'handle') {
      const a = doc.getPath(d.pid).anchors[d.i];
      const other = d.which === 'in' ? 'out' : 'in';
      a[d.which] = [ev.pt[0], ev.pt[1]];
      const keepSym = d.smooth && !ev.alt && !editor.breakMode && d.orig[other];
      if (keepSym) {
        // 反対側のハンドルは、元の長さのまま逆向きに一直線に保つ
        const vx = d.orig.p[0] - ev.pt[0], vy = d.orig.p[1] - ev.pt[1];
        const vl = Math.hypot(vx, vy);
        if (vl > 1e-9) {
          const ol = Math.hypot(d.orig[other][0] - d.orig.p[0], d.orig[other][1] - d.orig.p[1]);
          a[other] = [d.orig.p[0] + (vx / vl) * ol, d.orig.p[1] + (vy / vl) * ol];
        }
      }
    } else if (d.kind === 'movepath') {
      const p = doc.getPath(d.pid);
      const o = d.orig.get(d.pid);
      p.anchors = clone(o.anchors);
      translatePath(p, ev.pt[0] - d.start[0], ev.pt[1] - d.start[1]);
    } else if (d.kind === 'marquee') {
      marqueeRect = {
        minX: Math.min(d.start[0], ev.pt[0]), maxX: Math.max(d.start[0], ev.pt[0]),
        minY: Math.min(d.start[1], ev.pt[1]), maxY: Math.max(d.start[1], ev.pt[1]),
      };
      editor.requestRender();
      return;
    }
    doc.notify('change');
  },

  up() {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.kind === 'marquee') {
      if (d.moved && marqueeRect) {
        const r = marqueeRect;
        const paths = editor.selPaths().length ? editor.selPaths() : doc.paths;
        const found = [];
        for (const p of paths) {
          p.anchors.forEach((a, i) => {
            if (a.p[0] >= r.minX && a.p[0] <= r.maxX && a.p[1] >= r.minY && a.p[1] <= r.maxY) found.push({ pid: p.id, i });
          });
        }
        if (!editor.selPaths().length && found.length) editor.setSel([...new Set(found.map((f) => f.pid))]);
        editor.setAnchorSel(d.additive ? [...d.base, ...found] : found);
      }
      marqueeRect = null;
      editor.requestRender();
      return;
    }
    if (d.moved) {
      if (d.kind === 'handle') { // ほぼ0長のハンドルは消す
        const a = doc.getPath(d.pid).anchors[d.i];
        for (const w of ['in', 'out']) if (a[w] && dist(a[w], a.p) < 0.05) a[w] = null;
      }
      doc.commit();
    }
  },

  cancel() {
    const d = drag;
    drag = null; marqueeRect = null;
    if (d && d.kind !== 'marquee' && d.moved) doc.revert();
    editor.requestRender();
  },

  reset() { drag = null; marqueeRect = null; },
  deactivate() { drag = null; marqueeRect = null; },

  key(e) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && editor.anchorSel.length) {
      deleteAnchors();
      return true;
    }
    return false;
  },

  overlay(k) {
    const out = [];
    for (const p of editor.selPaths()) {
      if (p.anchors.length < 1) continue;
      out.push(ovPath(pathToD(p), { w: 1, opacity: 0.9 }));
    }
    for (const { pid, i } of handleAnchors()) {
      const p = doc.getPath(pid);
      const a = p.anchors[i];
      for (const w of ['in', 'out']) {
        if (!a[w]) continue;
        out.push(ovLine(a.p, a[w], { color: '#6b8fd6' }));
        out.push(ovCircle(a[w], k, 8, { fill: '#fff' }));
      }
    }
    for (const p of editor.selPaths()) {
      p.anchors.forEach((a, i) => {
        const sel = isSel(p.id, i);
        out.push(ovSquare(a.p, k, 8, { fill: sel ? BLUE : '#fff' }));
      });
    }
    if (marqueeRect) out.push(ovRect(marqueeRect, { fill: BLUE, fillOpacity: 0.08, dash: '3 2' }));
    return out.join('');
  },
};

// ── ボタン操作 ──
export function deleteAnchors() {
  const byPath = new Map();
  for (const { pid, i } of editor.anchorSel) {
    if (!byPath.has(pid)) byPath.set(pid, []);
    byPath.get(pid).push(i);
  }
  const removePaths = [];
  for (const [pid, idxs] of byPath) {
    const p = doc.getPath(pid);
    if (!p) continue;
    idxs.sort((a, b) => b - a).forEach((i) => removeAnchor(p, i));
    if (p.anchors.length < 2) removePaths.push(pid);
  }
  if (removePaths.length) doc.removeIds(removePaths);
  editor.anchorSel = [];
  editor.setSel([...editor.sel].filter((id) => !removePaths.includes(id)));
  doc.commit();
}

export function toggleClosedSel() {
  const ps = editor.selPaths().filter((p) => p.anchors.length >= 2);
  if (!ps.length) return;
  for (const p of ps) p.closed = !p.closed;
  doc.commit();
}

export function convertAnchors() {
  if (!editor.anchorSel.length) return;
  for (const { pid, i } of editor.anchorSel) {
    const p = doc.getPath(pid);
    if (p && p.anchors[i]) toggleSmooth(p, i);
  }
  doc.commit();
}

export function toggleBreak() {
  editor.breakMode = !editor.breakMode;
  editor.emit('break');
}
