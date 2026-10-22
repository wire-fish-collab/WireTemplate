// chrome.js — ヘッダー・ツールバー・アクションバー・ズームボタンの配線
//
// HTML 側のボタン（id / data-cmd / data-tool）に、editor・ops・各ツールの関数をつなぐ。
// 狭い画面では「メニュー」ボタンでファイル操作のボタン群を開閉する。
// アクションバーは現在のツールに応じてグループを出し分ける（data-tools 属性）。

import { doc } from '../model/doc.js';
import { editor } from '../editor/editor.js';
import * as ops from '../editor/ops.js';
import { penFinish, penTool } from '../editor/tools/pen.js';
import { deleteAnchors, toggleClosedSel, convertAnchors, toggleBreak } from '../editor/tools/direct.js';
import { filletApply, filletCancel, initFilletUi } from '../editor/tools/fillet.js';
import { ICONS } from './icons.js';
import { t, getLang, setLang, onLangChange, applyI18n } from '../i18n.js';

const CMDS = {
  duplicate: () => ops.duplicateSel(),
  delete: () => ops.deleteSel(),
  flipH: () => ops.flip('h'),
  flipV: () => ops.flip('v'),
  alignL: () => ops.align('left'),
  alignHC: () => ops.align('hcenter'),
  alignR: () => ops.align('right'),
  alignT: () => ops.align('top'),
  alignVC: () => ops.align('vcenter'),
  alignB: () => ops.align('bottom'),
  distH: () => ops.distribute('x'),
  distV: () => ops.distribute('y'),
  arrange: () => ops.autoArrange(),
  relabel: () => ops.relabel(),
  placeAnnots: () => ops.placeAnnots(),
  penFinish: () => penFinish(),
  toggleClosed: () => toggleClosedSel(),
  convert: () => convertAnchors(),
  breakToggle: () => toggleBreak(),
  deleteAnchor: () => deleteAnchors(),
  filletApply: () => filletApply(),
  filletCancel: () => filletCancel(),
};

export function initChrome() {
  // アイコン
  document.querySelectorAll('[data-icon]').forEach((el) => { el.insertAdjacentHTML('afterbegin', ICONS[el.dataset.icon] || ''); });

  // ツール切替
  document.querySelectorAll('[data-tool]').forEach((b) => {
    b.addEventListener('click', () => editor.setTool(b.dataset.tool));
  });
  // アクションバー
  document.querySelectorAll('[data-cmd]').forEach((b) => {
    b.addEventListener('click', () => { const f = CMDS[b.dataset.cmd]; if (f) f(); });
  });
  initFilletUi();
  // ズーム
  document.getElementById('btnFit').addEventListener('click', () => editor.fitPaper());
  document.getElementById('btnZoomIn').addEventListener('click', () => editor.view.zoomCenter(1.25));
  document.getElementById('btnZoomOut').addEventListener('click', () => editor.view.zoomCenter(0.8));
  // Undo / Redo
  document.getElementById('btnUndo').addEventListener('click', () => doc.undo());
  document.getElementById('btnRedo').addEventListener('click', () => doc.redo());
  // 言語
  const langBtn = document.getElementById('btnLang');
  const syncLang = () => { langBtn.textContent = getLang() === 'ja' ? 'English' : '日本語'; };
  langBtn.addEventListener('click', () => setLang(getLang() === 'ja' ? 'en' : 'ja'));
  onLangChange(() => { applyI18n(); syncLang(); editor.requestRender(); editor.emit('lang'); });
  syncLang();

  // 狭い画面: ファイル操作のボタン群は「メニュー」から開くドロップダウンになる（CSS 側で切替）
  const menuBtn = document.getElementById('btnMenu');
  const menu = document.getElementById('fileBtns');
  const setMenu = (open) => {
    document.body.classList.toggle('menu-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  };
  menuBtn.addEventListener('click', (e) => { e.stopPropagation(); setMenu(!document.body.classList.contains('menu-open')); });
  menu.addEventListener('click', () => setMenu(false));
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) setMenu(false); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

  const refresh = () => {
    document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === editor.toolId));
    document.querySelectorAll('.agroup[data-tools]').forEach((g) => {
      g.hidden = !g.dataset.tools.split(' ').includes(editor.toolId);
    });
    document.getElementById('btnUndo').disabled = !doc.canUndo;
    document.getElementById('btnRedo').disabled = !doc.canRedo;
    const br = document.querySelector('[data-cmd="breakToggle"]');
    if (br) br.classList.toggle('active', editor.breakMode);
    const pf = document.querySelector('[data-cmd="penFinish"]');
    if (pf) pf.disabled = !penTool.active;
  };
  editor.on((what) => { if (what !== 'doc-live') refresh(); });
  refresh();
}
