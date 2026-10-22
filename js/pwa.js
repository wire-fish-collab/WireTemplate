// pwa.js — Service Worker の登録と「新しいバージョンがあります」の通知
//
// 登録する条件:
//   ・https で配信されているとき（GitHub Pages など）は登録する。?nosw を付けると登録せず、
//     登録済みの SW とキャッシュも外す（不具合の切り分け用）。
//   ・localhost / 127.0.0.1 は開発中に古いキャッシュを見ないよう、既定では登録しない。確認したいときだけ ?sw を付ける。
// 新しい SW が待機状態になったら画面下にバーを出し、「再読み込み」で SKIP_WAITING → 新しい版で読み直す。

import { autosaveNow } from './io/project.js';

const $ = (id) => document.getElementById(id);
const isLocalHost = (h) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';

// 登録してよいか（テスト用に純粋関数にしてある）
export function shouldRegister(loc, hasSW = true) {
  if (!hasSW) return false;
  const p = new URLSearchParams(loc.search);
  if (p.has('nosw')) return false;
  if (isLocalHost(loc.hostname)) return p.has('sw');
  return loc.protocol === 'https:';
}

function showUpdateBar(worker) {
  const bar = $('updateBar');
  if (!bar) return;
  bar.hidden = false;
  $('btnUpdate').onclick = () => {
    $('btnUpdate').disabled = true;
    worker.postMessage('SKIP_WAITING');
  };
  $('btnUpdateLater').onclick = () => { bar.hidden = true; };
}

async function removeAll() {
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('wt-')).map((k) => caches.delete(k)));
  } catch (e) { /* 無視 */ }
}

export function initPwa() {
  if (!('serviceWorker' in navigator)) return;
  if (new URLSearchParams(location.search).has('nosw')) { removeAll(); return; }
  if (!shouldRegister(location, true)) return;

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 初回インストール時の claim では読み直さない（更新ボタンを押したときだけ）
    if (!reloading && $('btnUpdate') && $('btnUpdate').disabled) {
      reloading = true;
      try { autosaveNow(); } catch (e) { /* 無視 */ }
      location.reload();
    }
  });

  navigator.serviceWorker.register('sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateBar(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (!w) return;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(w);
      });
    });
    // 開きっぱなしのタブでも、ときどき更新を確認する（1時間ごと）
    setInterval(() => { reg.update().catch(() => {}); }, 60 * 60 * 1000);
  }).catch(() => { /* 登録できなくてもアプリは通常どおり動く */ });
}
