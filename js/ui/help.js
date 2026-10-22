// help.js — 使い方ダイアログと、初回起動のお知らせバナー
//
// ダイアログの中身は index.html の静的な HTML（data-i18n で日英切替）。ここは開閉だけ。
// 初回バナー: 自動保存が無い（はじめて開いた）ときだけ「サンプルを開く / 使い方」を出す。
// ×で閉じたら二度と出さない（localStorage、例外は util.js のラッパーが握りつぶす）。
// 何か編集した・サンプルを開いた時点でも自動的に消える。

import { doc } from '../model/doc.js';
import { storageGet, storageSet } from '../util.js';
import { loadSample } from './files.js';

const $ = (id) => document.getElementById(id);
const WELCOME_KEY = 'wiretemplate.welcome.dismissed.v1';

export function openHelp() {
  $('helpModal').classList.add('open');
  const b = $('helpModal').querySelector('.help-body');
  if (b) b.scrollTop = 0;
  $('helpOk').focus();
}
export function closeHelp() { $('helpModal').classList.remove('open'); }
const isOpen = () => $('helpModal').classList.contains('open');

export function initHelp() {
  $('btnHelp').addEventListener('click', openHelp);
  $('helpClose').addEventListener('click', closeHelp);
  $('helpOk').addEventListener('click', closeHelp);
  $('helpModal').addEventListener('click', (e) => { if (e.target === $('helpModal')) closeHelp(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) closeHelp(); });
}

// restored: 自動保存から復元できたか（できたなら何も出さない）
export function initWelcome(restored) {
  const bar = $('welcome');
  const hide = () => { bar.hidden = true; };
  $('welcomeClose').addEventListener('click', () => { storageSet(WELCOME_KEY, '1'); hide(); });
  $('welcomeSample').addEventListener('click', () => { if (loadSample()) hide(); });
  $('welcomeHelp').addEventListener('click', openHelp);
  if (restored || storageGet(WELCOME_KEY)) return;
  bar.hidden = false;
  doc.subscribe((reason) => { if (reason === 'commit' || reason === 'load') hide(); });
}
