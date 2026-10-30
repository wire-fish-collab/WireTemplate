// selmenu.js — 選択の近くに出す「…」ボタンと、その複製・削除・反転メニュー
//
// 選択ツール・テキストツールで何かを選んでいるとき、選択枠（editor.selBounds()）の右下の少し外側に
// 小さな丸いボタンを #stage の上に重ねる。押すと popmenu.js のメニューが開く。
// 位置は mm → 画面 px（sx = mm * scale + tx）で決め、描き直し（パン・ズーム・移動を含む）のたびに合わせ直す。
// 隠す条件: 選択が無い / 他のツール / ドラッグやピンチ中（view.mode が idle 以外）/ 選択が画面の外。
// 画面の端では内側に寄せ、ズームボタンや（スマホの）下のシートには重ならないようにする。
// キーボード（Cmd+D・Delete）は editor が別に受けるので、このボタンとは独立に動く。

import { editor } from '../editor/editor.js';
import * as ops from '../editor/ops.js';
import { ICONS } from './icons.js';
import { openPopMenu, closePopMenu } from './popmenu.js';
import { t } from '../i18n.js';

const SIZE = 32;      // ボタンの大きさ(px)
const OFFSET = 14;    // 選択枠の右下の角からの距離(px)。角の拡大縮小ハンドルに重ならないように
const TOOLS = ['select', 'text'];

let btn = null;

function menuItems() {
  return [
    { label: t('act.duplicate'), action: () => ops.duplicateSel() },
    { label: t('act.delete'), action: () => ops.deleteSel() },
    { label: t('act.flipH'), action: () => ops.flip('h') },
    { label: t('act.flipV'), action: () => ops.flip('v') },
  ];
}

const hide = () => { if (btn && !btn.hidden) btn.hidden = true; closePopMenu(btn); };

// ボタンの位置を合わせる（描き直しのたび・ポインターの上げ下げのたびに呼ぶ）
export function updateSelMenu() {
  if (!btn || !editor.view) return;
  const v = editor.view;
  const b = TOOLS.includes(editor.toolId) && editor.sel.size ? editor.selBounds() : null;
  if (!b || v.mode !== 'idle') { hide(); return; }
  const W = v.width, H = v.height;
  const x0 = b.minX * v.scale + v.tx, y0 = b.minY * v.scale + v.ty;
  const x1 = b.maxX * v.scale + v.tx, y1 = b.maxY * v.scale + v.ty;
  if (x1 < 0 || y1 < 0 || x0 > W || y0 > H) { hide(); return; }   // 選択が画面の外
  // 下端はスマホの下のシートの上まで（シートが stage の上に重なっている場合）
  const stage = btn.parentElement.getBoundingClientRect();
  let bottom = H;
  const panel = document.getElementById('panel');
  if (panel && getComputedStyle(panel).position === 'fixed') bottom = Math.min(H, panel.getBoundingClientRect().top - stage.top);
  let x = Math.max(4, Math.min(x1 + OFFSET, W - SIZE - 4));
  let y = Math.max(4, Math.min(y1 + OFFSET, bottom - SIZE - 4));
  if (y < 4) { hide(); return; }
  // ズームボタンと重なるときは、その左へ
  const zb = document.getElementById('zoomBtns');
  if (zb) {
    const z = zb.getBoundingClientRect();
    const zl = z.left - stage.left, zt = z.top - stage.top;
    if (x + SIZE > zl - 2 && y + SIZE > zt - 2 && x < z.right - stage.left) x = Math.max(4, zl - SIZE - 6);
  }
  btn.style.left = `${Math.round(x)}px`;
  btn.style.top = `${Math.round(y)}px`;
  btn.hidden = false;
}

export function initSelMenu() {
  const stage = document.getElementById('stage');
  if (!stage || btn) return;
  btn = document.createElement('button');
  btn.id = 'selMenuBtn';
  btn.type = 'button';
  btn.className = 'selmenu-btn';
  btn.hidden = true;
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.dataset.i18nTitle = 'sel.menu';
  btn.insertAdjacentHTML('afterbegin', ICONS.more);
  stage.appendChild(btn);
  btn.title = t('sel.menu');
  btn.setAttribute('aria-label', t('sel.menu'));
  // 押した瞬間にキャンバスへ伝わらないように
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => { e.stopPropagation(); openPopMenu(btn, menuItems(), { align: 'end' }); });

  editor.onRender(updateSelMenu);
  editor.on((what) => {
    if (what === 'lang') { btn.title = t('sel.menu'); btn.setAttribute('aria-label', btn.title); }
    if (what === 'sel' || what === 'tool') updateSelMenu();
  });
  // ドラッグ・ピンチの開始で隠し、終わったら出す（view.mode は View 側の pointer ハンドラのあとで切り替わるので、次のフレームで見る）
  const svg = editor.svg;
  const later = () => requestAnimationFrame(updateSelMenu);
  svg.addEventListener('pointerdown', later);
  svg.addEventListener('pointerup', later);
  svg.addEventListener('pointercancel', later);
  window.addEventListener('resize', later);
}
