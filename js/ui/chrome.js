// chrome.js — ヘッダー・ツールバー・アクションバー・ズームボタンの配線
//
// HTML 側のボタン（id / data-cmd / data-tool）に、editor・ops・各ツールの関数をつなぐ。
// 狭い画面では「メニュー」ボタンでファイル操作のボタン群を開閉する。
// アクションバーは現在のツールのグループだけを出す（data-tools 属性）。さらにグループの中のボタンは、
// 今の状態で使えるものだけを出し（SHOW の判定。使えないものは hidden）、1 つも出ないグループでは
// 操作の説明文（.ahint）だけを出す。行の高さは固定なので、出し入れしても画面は跳ねない。

import { doc } from '../model/doc.js';
import { editor } from '../editor/editor.js';
import * as ops from '../editor/ops.js';
import { penFinish, penTool } from '../editor/tools/pen.js';
import { deleteAnchors, toggleClosedSel, convertAnchors, toggleBreak } from '../editor/tools/direct.js';
import { filletApply, filletCancel, initFilletUi, filletPicked } from '../editor/tools/fillet.js';
import { extendSelected, joinSelected, endsSel } from '../editor/tools/ends.js';
import { ICONS } from './icons.js';
import { initSelMenu } from './selmenu.js';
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
  extend1: () => extendSelected(1),
  extend2: () => extendSelected(2),
  joinEnds: () => joinSelected(),
};

// アクションバーのボタンの表示条件（data-cmd 別）。無いものは常に表示
const SHOW = {
  flipH: () => editor.sel.size > 0,
  flipV: () => editor.sel.size > 0,
  penFinish: () => penTool.active,
  toggleClosed: () => editor.selPaths().some((p) => p.anchors.length >= 2),
  convert: () => editor.anchorSel.length > 0,
  breakToggle: () => editor.anchorSel.length > 0 || editor.breakMode,
  deleteAnchor: () => editor.anchorSel.length > 0,
  filletApply: () => filletPicked(),
  filletCancel: () => filletPicked(),
  extend1: () => editor.toolId === 'ends' && endsSel().length === 1,
  extend2: () => editor.toolId === 'ends' && endsSel().length === 1,
  joinEnds: () => editor.toolId === 'ends' && endsSel().length === 2,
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
  initSelMenu();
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
      if (g.hidden) return;
      // ボタンの表示条件 → 1 つも出ないときだけ説明文を出す（data-always の説明文は常に出す）
      let any = false;
      g.querySelectorAll('button[data-cmd]').forEach((b) => {
        const f = SHOW[b.dataset.cmd];
        b.hidden = f ? !f() : false;
        if (!b.hidden) any = true;
      });
      g.querySelectorAll('.ahint').forEach((h) => { h.hidden = any && !h.hasAttribute('data-always'); });
    });
    document.getElementById('btnUndo').disabled = !doc.canUndo;
    document.getElementById('btnRedo').disabled = !doc.canRedo;
    const br = document.querySelector('[data-cmd="breakToggle"]');
    if (br) br.classList.toggle('active', editor.breakMode);
  };
  editor.on((what) => { if (what !== 'doc-live') refresh(); });
  refresh();
}
