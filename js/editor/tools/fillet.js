// fillet.js — 角の丸めツール
//
// ・角のアンカー（両側にセグメントがある点）にポインターを合わせると、角に内側から接する円と
//   丸めた結果の円弧（太線）、接点2つをプレビュー表示する（幾何は geom/fillet.js）
// ・半径はアクションバーの入力欄（mm、最後の値を localStorage に記憶、既定 5mm）
// ・角をクリック/タップすると「固定された角」になり、入力欄の半径でプレビューが残る
//   （別の角をタップするとそちらに固定し直す。何もない所をタップすると固定を外す）
// ・固定された角には、半径を変えるハンドルが付く: 接点2つ・円の中心・角そのもの。
//   どれをドラッグしても半径が変わり（入力欄も更新）、曲げられる最大値で頭打ち。
//   ハンドルの判定は角の選び直し・空きタップより優先する（接点をつかんでも固定は外れない）
// ・指やボタンを離しただけでは適用しない。適用は「適用」ボタン / Enter / 固定された角のダブルクリック
//   （ダブルタップ）だけ。Esc /「取り消し」で中止。Undo は1回分
// ・なめらかな点・ほぼ一直線の角・端点は丸められない（トースト/案内で知らせる）

import { doc } from '../../model/doc.js';
import { editor } from '../editor.js';
import { hitPx, HIT_TOUCH_POINT, storageGet, storageSet, fmt } from '../../util.js';
import { isSmooth } from '../../model/path.js';
import { dist } from '../../geom/bezier.js';
import { cornerSegs, cornerGeometry, maxRadius, planFillet, applyFillet, radiusFromTangentPoint } from '../../geom/fillet.js';
import { ovSquare, ovCircle, ovPath, ovLine } from '../overlay.js';
import { toast } from '../../ui/toast.js';
import { t } from '../../i18n.js';

const KEY = 'wiretemplate.fillet.r';
const ORANGE = '#ea580c';
const RMIN = 0.1, RMAX_INPUT = 1000;

function loadR() {
  const v = parseFloat(storageGet(KEY));
  return v > 0 ? Math.min(v, RMAX_INPUT) : 5;
}
export const filletState = { r: loadR() };

let hover = null;      // マウスのホバー中の角 { pid, i }
let pinned = null;     // クリック/タップで固定した角 { pid, i }
let drag = null;       // { kind:'corner'|'center'|'in'|'out'|'empty', c, off, sx, sy, moved, touch, dbl(2回目の押下) }
let planCache = null;
let touchUi = false;   // 直近の操作がタッチか（ハンドルの見た目を大きくする）

const $ = (id) => document.getElementById(id);
const active = () => (drag && drag.c ? drag.c : (pinned || hover));
const same = (a, b) => (!a && !b) || (a && b && a.pid === b.pid && a.i === b.i);

function setR(r) {
  filletState.r = Math.min(RMAX_INPUT, Math.max(RMIN, r));
  storageSet(KEY, String(filletState.r));
  planCache = null;
  syncInput();
}

function syncInput() {
  const el = $('inFilletR');
  if (el && document.activeElement !== el) el.value = fmt(filletState.r, 2);
}

// 角の分類: 'corner' | 'smooth'（なめらか）| 'end'（端点など）
function classify(path, i) {
  if (!cornerSegs(path, i)) return 'end';
  return isSmooth(path.anchors[i]) ? 'smooth' : 'corner';
}

function findAnchor(ev) {
  const k = editor.view.px(1);
  const R = hitPx(ev, 12, HIT_TOUCH_POINT) * k;
  let best = null;
  for (const p of doc.paths) {
    p.anchors.forEach((a, i) => {
      const d = dist(ev.pt, a.p);
      if (d <= R && (!best || d < best.d)) best = { d, pid: p.id, i };
    });
  }
  if (!best) return null;
  return { pid: best.pid, i: best.i, kind: classify(doc.getPath(best.pid), best.i) };
}

function curPlan() {
  const tg = active();
  if (!tg) return null;
  const key = `${tg.pid}:${tg.i}:${filletState.r}`;
  if (planCache && planCache.key === key) return planCache.val;
  const p = doc.getPath(tg.pid);
  const cs = p && cornerSegs(p, tg.i);
  const val = cs ? planFillet(cs.inSeg, cs.outSeg, filletState.r) : { ok: false, reason: 'degenerate' };
  planCache = { key, val };
  return val;
}

const reasonText = (pl) => (pl.reason === 'straight' ? t('fillet.straight') : t('fillet.degenerate'));

// 角を固定（またはドラッグ中）しているか。アクションバーの「適用」「取り消し」の表示条件
export function filletPicked() { return !!(pinned || (drag && drag.c)); }

// アクションバーの案内文（ボタンの出し入れも変わるので、変更を通知する）
function refreshInfo() {
  editor.emit('fillet');
  const el = $('filletInfo');
  if (!el) return;
  const pl = curPlan();
  if (!pl) el.textContent = t('hint.fillet');
  else if (!pl.ok) el.textContent = reasonText(pl);
  else el.textContent = pl.clamped ? t('fillet.infoMax', { r: fmt(pl.r, 2) }) : t('fillet.info', { r: fmt(pl.r, 2) });
}

function invalidate() { planCache = null; refreshInfo(); editor.requestRender(); }

// 適用（Undo 1回分）。対象が無い/丸められないときはトーストだけ
export function filletApply() {
  const tg = active() || pinned;
  if (!tg) { toast(t('fillet.pick')); return false; }
  const path = doc.getPath(tg.pid);
  const cs = path && cornerSegs(path, tg.i);
  if (!cs) { toast(t('toast.notCorner')); return false; }
  const pl = planFillet(cs.inSeg, cs.outSeg, filletState.r);
  if (!pl.ok) { toast(reasonText(pl)); return false; }
  applyFillet(path, tg.i, pl);
  hover = null; pinned = null; drag = null; planCache = null;
  editor.setAnchorSel([]);
  editor.setSel([path.id]);
  doc.commit();
  if (pl.clamped) toast(t('fillet.clamped', { r: fmt(pl.r, 2) }));
  refreshInfo();
  return true;
}

export function filletCancel() {
  const had = !!(hover || pinned || drag);
  hover = null; pinned = null; drag = null;
  invalidate();
  return had;
}

// アクションバーの入力欄を配線（chrome.js から1回呼ぶ）
export function initFilletUi() {
  const el = $('inFilletR');
  if (!el) return;
  el.value = fmt(filletState.r, 2);
  el.addEventListener('input', () => {
    const n = parseFloat(el.value);
    if (n > 0) { setR(n); invalidate(); }
  });
  el.addEventListener('change', () => { el.value = fmt(filletState.r, 2); });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); filletApply(); }
    else if (e.key === 'Escape') { e.preventDefault(); filletCancel(); el.blur(); }
  });
  editor.on((what) => { if (what === 'lang' || what === 'tool') refreshInfo(); });
}

// 固定された角のハンドル（角・接点2つ・円の中心）のうち、ポインターに最も近いもの。なければ null
//   返り値: { kind:'corner'|'in'|'out'|'center', p:[x,y] }
function hitHandle(ev) {
  if (!pinned) return null;
  const path = doc.getPath(pinned.pid);
  const a = path && path.anchors[pinned.i];
  const pl = curPlan();
  if (!a || !pl || !pl.ok) return null;
  const R = hitPx(ev, 12, HIT_TOUCH_POINT) * editor.view.px(1);
  const cands = [
    { kind: 'corner', p: a.p }, { kind: 'in', p: pl.pIn }, { kind: 'out', p: pl.pOut }, { kind: 'center', p: pl.center },
  ];
  let best = null, bd = Infinity;
  for (const c of cands) {
    const d = dist(ev.pt, c.p);
    if (d <= R && d < bd) { bd = d; best = c; }
  }
  return best;
}

// ドラッグ中のポインター位置 pt から半径を決めて入力欄とプレビューを更新する
function dragRadius(d, pt) {
  const path = doc.getPath(d.c.pid);
  const cs = path && cornerSegs(path, d.c.i);
  if (!cs) return;
  const g = cornerGeometry(cs.inSeg, cs.outSeg);
  if (!g.ok) return;
  const q = [pt[0] + d.off[0], pt[1] + d.off[1]];   // つかんだ点とポインターのずれを保つ
  let r;
  if (d.kind === 'in' || d.kind === 'out') r = radiusFromTangentPoint(cs.inSeg, cs.outSeg, d.kind, q);
  else r = dist(q, g.P) * Math.sin(g.alpha / 2);    // 円の中心(角から r/sin(α/2) のところ)がポインターに付いてくる
  if (r == null) return;
  const rMax = maxRadius(cs.inSeg, cs.outSeg, g);
  r = Math.round(r * 10) / 10;
  if (r > rMax) r = Math.floor(rMax * 10) / 10;
  setR(Math.max(RMIN, r));
  invalidate();
}

export const filletTool = {
  id: 'fillet',

  activate() { hover = null; pinned = null; drag = null; planCache = null; syncInput(); refreshInfo(); },
  deactivate() { hover = null; pinned = null; drag = null; planCache = null; },
  reset() { hover = null; pinned = null; drag = null; planCache = null; refreshInfo(); },

  hover(ev) {
    touchUi = ev.type === 'touch';
    const a = findAnchor(ev);
    const h = a && a.kind === 'corner' ? { pid: a.pid, i: a.i } : null;
    if (!same(h, hover)) { hover = h; invalidate(); }
  },

  down(ev) {
    touchUi = ev.type === 'touch';
    const touch = touchUi;
    // 1. 固定された角のハンドル（角の選び直し・空きタップより優先）
    const h = hitHandle(ev);
    if (h) {
      // 角の 2 回目の押下 = ダブルクリック候補。動かさずに離したときだけ適用（そのまま半径ドラッグを始めても適用しない）
      drag = { kind: h.kind, c: pinned, off: [h.p[0] - ev.pt[0], h.p[1] - ev.pt[1]], sx: ev.sx, sy: ev.sy, moved: false, touch, dbl: h.kind === 'corner' && ev.isDouble };
      return;
    }
    // 2. 角のアンカー: 固定する（固定済みの角のダブルクリックは適用）
    const a = findAnchor(ev);
    if (a) {
      if (a.kind !== 'corner') { toast(a.kind === 'end' ? t('toast.filletEnd') : t('toast.notCorner')); return; }
      const c = { pid: a.pid, i: a.i };
      const dbl = ev.isDouble && same(pinned, c);
      const P = doc.getPath(c.pid).anchors[c.i].p;
      pinned = c;
      hover = null;
      drag = { kind: 'corner', c, off: [P[0] - ev.pt[0], P[1] - ev.pt[1]], sx: ev.sx, sy: ev.sy, moved: false, touch, dbl };
      invalidate();
      return;
    }
    // 3. 何もない所: 離したときに固定を外す（2本指の操作に切り替わったら外さない）
    drag = { kind: 'empty', c: null, sx: ev.sx, sy: ev.sy, moved: false, touch };
  },

  move(ev) {
    const d = drag;
    if (!d) return;
    if (!d.moved) {
      const thr = d.kind === 'corner' ? (d.touch ? 8 : 4) : d.kind === 'empty' ? 6 : 3;   // 角をタップしただけで半径が動かないように
      if (Math.hypot(ev.sx - d.sx, ev.sy - d.sy) < thr) return;
      d.moved = true;
    }
    if (d.kind !== 'empty') dragRadius(d, ev.pt);
  },

  // 離しても適用はしない（適用は「適用」ボタン / Enter / ダブルクリック）
  up() {
    const d = drag;
    drag = null;
    if (d && d.dbl && !d.moved) { filletApply(); return; }
    if (d && d.kind === 'empty' && !d.moved && (pinned || hover)) { pinned = null; hover = null; }
    invalidate();
  },

  cancel() { drag = null; invalidate(); },

  key(e) {
    if (e.key === 'Enter' && active()) { filletApply(); return true; }
    if (e.key === 'Escape' && (hover || pinned)) { filletCancel(); return true; }
    return false;
  },

  overlay(k) {
    const out = [];
    const tg = active();
    // 手がかり: 全パスのアンカーを小さく。角は少し目立たせる
    for (const p of doc.paths) {
      p.anchors.forEach((a, i) => {
        const isCorner = classify(p, i) === 'corner';
        out.push(ovSquare(a.p, k, isCorner ? 7 : 5, { fill: '#fff', stroke: isCorner ? ORANGE : '#9fb2cf' }));
      });
    }
    // 固定中に別の角へポインターを合わせたとき: タップで固定し直せる角を輪で示す
    if (hover && pinned && !same(hover, pinned)) {
      const hp = doc.getPath(hover.pid);
      if (hp && hp.anchors[hover.i]) out.push(ovCircle(hp.anchors[hover.i].p, k, 16, { fill: 'none', stroke: ORANGE }));
    }
    if (!tg) return out.join('');
    const path = doc.getPath(tg.pid);
    if (!path || !path.anchors[tg.i]) return out.join('');
    const P = path.anchors[tg.i].p;
    const pl = curPlan();
    if (!pl || !pl.ok) {
      out.push(ovCircle(P, k, 16, { fill: 'none', stroke: '#dc2626' }));
      return out.join('');
    }
    const C = pl.center;
    const H = touchUi ? 18 : 12;   // ハンドルの見た目（判定は hitHandle で 12px / タッチ 22px 半径）
    out.push(`<circle cx="${fmt(C[0])}" cy="${fmt(C[1])}" r="${fmt(pl.r)}" fill="${ORANGE}" fill-opacity=".06" stroke="${ORANGE}" stroke-opacity=".7" stroke-width="1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`);
    const d = `M${fmt(pl.arc[0][0][0])} ${fmt(pl.arc[0][0][1])}` + pl.arc.map((s) => `C${fmt(s[1][0])} ${fmt(s[1][1])} ${fmt(s[2][0])} ${fmt(s[2][1])} ${fmt(s[3][0])} ${fmt(s[3][1])}`).join('');
    out.push(ovPath(d, { color: ORANGE, w: 3.5 }));
    // ハンドル（つかんで半径を変える）: 中心から接点への半径の線 + 接点2つ + 中心 + 角
    out.push(ovLine(C, pl.pIn, { color: ORANGE, w: 1, dash: '3 3' }));
    out.push(ovLine(C, pl.pOut, { color: ORANGE, w: 1, dash: '3 3' }));
    out.push(ovCircle(pl.pIn, k, H, { fill: '#fff', stroke: ORANGE }));
    out.push(ovCircle(pl.pOut, k, H, { fill: '#fff', stroke: ORANGE }));
    out.push(ovCircle(C, k, H - 2, { fill: ORANGE, stroke: ORANGE }));
    out.push(ovSquare(P, k, touchUi ? 12 : 9, { fill: ORANGE, stroke: ORANGE }));
    return out.join('');
  },
};
