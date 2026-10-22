// fillet.js — 角の丸めツール
//
// ・角のアンカー（両側にセグメントがあるアンカー）にポインターを合わせると、角に内側から接する円と
//   丸めた結果の円弧（太線）、接点2つをプレビュー表示する（幾何は geom/fillet.js）
// ・半径はアクションバーの入力欄（mm、最後の値を localStorage に記憶、既定 5mm）
// ・マウス: 角をクリック = そのまま適用。押したまま角から離れる方向へドラッグ = 半径を変える
//   （円の中心がポインターに付いてくる。曲げられる最大値で頭打ち）。離すと適用
// ・タッチ: 角をタップ = 対象に選ぶ（プレビューが残る）→ 半径を入力 → 「適用」。もう一度同じ角を
//   タップしても適用。ドラッグで半径を変えた場合は離したときに適用
// ・Enter / 「適用」ボタンで適用、Esc / 「取り消し」/ 何もない所のタップで中止。Undo は1回分
// ・なめらかな点・ほぼ一直線の角・端点は丸められない（トースト/案内で知らせる）

import { doc } from '../../model/doc.js';
import { editor } from '../editor.js';
import { hitPx, HIT_TOUCH_POINT, storageGet, storageSet, fmt } from '../../util.js';
import { isSmooth } from '../../model/path.js';
import { dist } from '../../geom/bezier.js';
import { cornerSegs, cornerGeometry, maxRadius, planFillet, applyFillet } from '../../geom/fillet.js';
import { ovSquare, ovCircle, ovPath } from '../overlay.js';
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
let pinned = null;     // タップで選んだ角（タッチ）
let drag = null;
let planCache = null;

const $ = (id) => document.getElementById(id);
const active = () => (drag ? drag.c : (hover || pinned));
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

// アクションバーの案内文
function refreshInfo() {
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

export const filletTool = {
  id: 'fillet',

  activate() { hover = null; pinned = null; drag = null; planCache = null; syncInput(); refreshInfo(); },
  deactivate() { hover = null; pinned = null; drag = null; planCache = null; },
  reset() { hover = null; pinned = null; drag = null; planCache = null; refreshInfo(); },

  hover(ev) {
    const a = findAnchor(ev);
    const h = a && a.kind === 'corner' ? { pid: a.pid, i: a.i } : null;
    if (!same(h, hover)) { hover = h; invalidate(); }
  },

  down(ev) {
    const a = findAnchor(ev);
    if (!a) { if (pinned || hover) { pinned = null; hover = null; invalidate(); } return; }
    if (a.kind !== 'corner') { toast(a.kind === 'end' ? t('toast.filletEnd') : t('toast.notCorner')); return; }
    const c = { pid: a.pid, i: a.i };
    const wasPinned = same(pinned, c);
    pinned = c;
    hover = null;
    drag = { c, sx: ev.sx, sy: ev.sy, moved: false, touch: ev.type === 'touch', wasPinned };
    invalidate();
  },

  move(ev) {
    const d = drag;
    if (!d) return;
    if (!d.moved && Math.hypot(ev.sx - d.sx, ev.sy - d.sy) < 3) return;
    d.moved = true;
    const path = doc.getPath(d.c.pid);
    const cs = path && cornerSegs(path, d.c.i);
    if (!cs) return;
    const g = cornerGeometry(cs.inSeg, cs.outSeg);
    if (!g.ok) return;
    // 円の中心(角から r/sin(α/2) のところ)がポインターに付いてくるように半径を決める
    let r = dist(ev.pt, g.P) * Math.sin(g.alpha / 2);
    const rMax = maxRadius(cs.inSeg, cs.outSeg, g);
    r = Math.round(r * 10) / 10;
    if (r > rMax) r = Math.floor(rMax * 10) / 10;
    setR(Math.max(RMIN, r));
    invalidate();
  },

  up() {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.moved) { filletApply(); return; }
    // 動かさずに離した: タッチの最初のタップは「選ぶだけ」（半径を入力して適用ボタンへ）。
    // マウスのクリック、同じ角の2回目のタップは適用
    if (d.touch && !d.wasPinned) { invalidate(); return; }
    filletApply();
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
    out.push(`<circle cx="${fmt(C[0])}" cy="${fmt(C[1])}" r="${fmt(pl.r)}" fill="${ORANGE}" fill-opacity=".06" stroke="${ORANGE}" stroke-opacity=".7" stroke-width="1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`);
    out.push(ovCircle(C, k, 4, { fill: ORANGE, stroke: ORANGE }));
    const d = `M${fmt(pl.arc[0][0][0])} ${fmt(pl.arc[0][0][1])}` + pl.arc.map((s) => `C${fmt(s[1][0])} ${fmt(s[1][1])} ${fmt(s[2][0])} ${fmt(s[2][1])} ${fmt(s[3][0])} ${fmt(s[3][1])}`).join('');
    out.push(ovPath(d, { color: ORANGE, w: 3.5 }));
    out.push(ovCircle(pl.pIn, k, 9, { fill: '#fff', stroke: ORANGE }));
    out.push(ovCircle(pl.pOut, k, 9, { fill: '#fff', stroke: ORANGE }));
    out.push(ovSquare(P, k, 8, { fill: ORANGE, stroke: ORANGE }));
    return out.join('');
  },
};
