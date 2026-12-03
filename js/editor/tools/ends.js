// ends.js — 端ツール: 開いたパスの端をタップで選び、1つなら巻き分のばす・2つならつなぐ
//
// ・開いたパス（アンカー2個以上）の最初と最後のアンカーを、円（画面上の大きさ一定）で全部表示する。
//   閉じたパスには端がない。選んだ端は塗りつぶして強調（2つ選んだときは選んだ順に 1, 2 を添える）
// ・端をタップ/クリックで選択のオン/オフ。選べるのは最大2つで、3つ目を選ぶと古い方が外れる。
//   何もない所をタップ、Esc で選択を全部外す
// ・端を1つ選ぶと「1回/2回 巻き分のばす」: 端の接線方向にまっすぐ、針金を巻き付ける長さ（wrapTurnLength）の
//   n 倍だけ延長する。のばした先の端が選ばれたままなので続けて押せる
// ・端を2つ選ぶと「つなぐ」: 同じパスの両端なら閉じる。別のパスなら1本にまとめる（幾何は geom/ends.js）
// ・どの操作も Undo 1回分。Undo/Redo/読み込みで存在しなくなった端は選択から外す

import { doc } from '../../model/doc.js';
import { editor } from '../editor.js';
import { hitPx, HIT_TOUCH_POINT } from '../../util.js';
import { dist } from '../../geom/bezier.js';
import { wrapTurnLength } from '../../geom/gauge.js';
import { extendEnd, joinEnds, JOIN_TOL } from '../../geom/ends.js';
import { BLUE, ovCircle } from '../overlay.js';
import { fmt } from '../../util.js';
import { toast } from '../../ui/toast.js';
import { t } from '../../i18n.js';

let sel = [];            // [{pathId, which:'start'|'end'}]（最大2つ。古い順）
let hover = null;        // { pathId, which } | null
let touchUi = false;     // 直近の操作がタッチか（円を少し大きくする）

const isEnd = (s, pathId, which) => s.pathId === pathId && s.which === which;
const hasEnds = (p) => !p.closed && p.anchors.length >= 2;
const endAnchor = (p, which) => (which === 'start' ? p.anchors[0] : p.anchors[p.anchors.length - 1]);

// 存在しなくなった端（パスの消滅・閉じた・点が減った）を選択から外し、今の選択を返す
export function endsSel() {
  const ok = sel.filter((s) => { const p = doc.getPath(s.pathId); return p && hasEnds(p); });
  if (ok.length !== sel.length) sel = ok;
  return sel;
}

// 端を選ぶと、その端のパスも選択にする（パネルに長さ・巻き付けの長さが出るように）
function setEndsSel(list) {
  sel = list;
  editor.setSel([...new Set(list.map((s) => s.pathId))]);
  editor.requestRender(); editor.emit('ends');
}

function findEnd(ev) {
  const k = editor.view.px(1);
  const R = hitPx(ev, 11, HIT_TOUCH_POINT) * k;
  let best = null;
  for (const p of doc.paths) {
    if (!hasEnds(p)) continue;
    for (const which of ['start', 'end']) {
      const d = dist(ev.pt, endAnchor(p, which).p);
      if (d <= R && (!best || d < best.d)) best = { d, pathId: p.id, which };
    }
  }
  return best;
}

// 選んだ1つの端を n 回巻き分のばす（Undo 1回分）。のばした先の端を選択したままにする
export function extendSelected(n) {
  const s = endsSel();
  if (s.length !== 1) return false;
  const p = doc.getPath(s[0].pathId);
  if (!p) return false;
  const ok = extendEnd(p, s[0].which, n * wrapTurnLength(p.strokeMm));
  if (!ok) { toast(t('toast.extendFail')); return false; }
  doc.commit();
  editor.requestRender();
  editor.emit('ends');
  return true;
}

// 選んだ2つの端をつなぐ（Undo 1回分）。同じパスなら閉じる
export function joinSelected() {
  const s = endsSel();
  if (s.length !== 2) return false;
  const A = doc.getPath(s[0].pathId), B = doc.getPath(s[1].pathId);
  if (!A || !B) return false;
  const same = A === B;
  const thick = !same && Math.abs(A.strokeMm - B.strokeMm) > 1e-9;
  const bStroke = B.strokeMm;
  const r = joinEnds(A, s[0].which, B, s[1].which, JOIN_TOL);
  if (!r.ok) { toast(t('toast.joinFail')); return false; }
  if (!same) {
    doc.removeIds([B.id]);
  }
  sel = [];
  editor.setSel([A.id]);   // つないだ結果の長さがパネルに出るように
  doc.commit();
  if (thick) toast(t('toast.joinStroke', { b: bStroke, a: A.strokeMm }));
  editor.requestRender();
  editor.emit('ends');
  return true;
}

export const endsTool = {
  id: 'ends',

  hover(ev) {
    touchUi = ev.type === 'touch';
    const h = findEnd(ev);
    const key = h ? `${h.pathId}:${h.which}` : '';
    const cur = hover ? `${hover.pathId}:${hover.which}` : '';
    if (key !== cur) { hover = h ? { pathId: h.pathId, which: h.which } : null; editor.requestRender(); }
  },

  down(ev) {
    touchUi = ev.type === 'touch';
    const h = findEnd(ev);
    hover = null;
    const cur = endsSel();
    if (!h) { if (cur.length) setEndsSel([]); else editor.requestRender(); return; }
    if (cur.some((s) => isEnd(s, h.pathId, h.which))) {
      setEndsSel(cur.filter((s) => !isEnd(s, h.pathId, h.which)));
    } else {
      setEndsSel([...cur, { pathId: h.pathId, which: h.which }].slice(-2));   // 3つ目は古い方を外す
    }
  },

  key(e) {
    if (e.key === 'Escape') { if (endsSel().length) setEndsSel([]); return true; }
    return false;
  },

  reset() { hover = null; endsSel(); },   // Undo/Redo/読み込み後: 無くなった端を外す
  activate() { sel = []; hover = null; },
  deactivate() { sel = []; hover = null; },

  overlay(k) {
    const cur = endsSel();
    const base = touchUi ? 17 : 13;
    const out = [];
    for (const p of doc.paths) {
      if (!hasEnds(p)) continue;
      for (const which of ['start', 'end']) {
        const a = endAnchor(p, which);
        const on = cur.some((s) => isEnd(s, p.id, which));
        const hot = hover && isEnd(hover, p.id, which);
        if (on) continue;
        out.push(ovCircle(a.p, k, hot ? base + 4 : base, { fill: hot ? '#eaf1ff' : '#fff', stroke: hot ? BLUE : (p.color || '#444') }));
      }
    }
    cur.forEach((s, i) => {
      const p = doc.getPath(s.pathId);
      const a = endAnchor(p, s.which);
      out.push(ovCircle(a.p, k, base + 5, { fill: BLUE, stroke: '#fff' }));
      if (cur.length === 2) {
        out.push(`<text x="${fmt(a.p[0])}" y="${fmt(a.p[1])}" font-size="${fmt(11 * k)}" font-weight="700" fill="#fff" text-anchor="middle" dominant-baseline="central" style="pointer-events:none">${i + 1}</text>`);
      }
    });
    return out.join('');
  },
};
