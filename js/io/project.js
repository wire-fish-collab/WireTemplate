// project.js — プロジェクトの保存・読込と自動保存
//
// ・JSON ファイル: savefile.js の saveFile で保存（保存先を選べる環境では選ぶ）、<input type=file> で読込
// ・自動保存: localStorage に 'commit' のたびに（少し間引いて）書き込み、起動時に復元
// ・好み（作者名・URL）は別キーに覚えて、次回の新規ドキュメントに入れる
// localStorage は例外を投げることがあるので util.js のラッパー経由で使う。
// 下絵の写真（dataUrl）が大きいとき（約 3MB 超）や容量超過のときは、下絵だけ自動保存から外す
// （保存ボタンの JSON ファイルには含まれる）。外したときは一度だけ画面に知らせる。

import { doc, normalizeState } from '../model/doc.js';
import { storageGet, storageSet, safeFileName } from '../util.js';
import { saveFile } from './savefile.js';
import { t } from '../i18n.js';
import { toast } from '../ui/toast.js';

const AUTOSAVE_KEY = 'wiretemplate.autosave.v1';
const PREFS_KEY = 'wiretemplate.prefs.v1';

export function loadPrefs() {
  try { return JSON.parse(storageGet(PREFS_KEY) || '{}') || {}; } catch (e) { return {}; }
}
export function savePrefs(p) { storageSet(PREFS_KEY, JSON.stringify({ ...loadPrefs(), ...p })); }

// 作者名・URL を（空なら）前回の値で埋める
export function applyPrefsToDoc() {
  const pr = loadPrefs();
  if (!doc.title.author && pr.author) doc.title.author = pr.author;
  if (!doc.title.url && pr.url) doc.title.url = pr.url;
}

export const AUTOSAVE_UNDERLAY_MAX = 3 * 1000 * 1000;
let warned = false;
const warnOnce = () => { if (!warned) { warned = true; try { toast(t('under.nosave'), 5000); } catch (e) { /* 無視 */ } } };

// 自動保存用の JSON を作って書き込む。下絵が大きすぎる/容量超過なら下絵なしで保存
export function autosaveNow() {
  const st = doc.state;
  const u = st.underlay;
  if (u && u.dataUrl && u.dataUrl.length > AUTOSAVE_UNDERLAY_MAX) {
    warnOnce();
    return storageSet(AUTOSAVE_KEY, JSON.stringify({ ...st, underlay: null }));
  }
  let ok = false;
  try { ok = storageSet(AUTOSAVE_KEY, JSON.stringify(st)); } catch (e) { ok = false; }
  if (!ok && u) {
    warnOnce();
    return storageSet(AUTOSAVE_KEY, JSON.stringify({ ...st, underlay: null }));
  }
  return ok;
}

let timer = null;
export function startAutosave() {
  doc.subscribe((reason) => {
    if (reason === 'change') return;
    clearTimeout(timer);
    timer = setTimeout(autosaveNow, 300);
  });
}

// 復元できたら true
export function restoreAutosave() {
  const s = storageGet(AUTOSAVE_KEY);
  if (!s) return false;
  try {
    const o = JSON.parse(s);
    if (!o || o.kind !== 'wiretemplate') return false;
    doc.load(o);
    return true;
  } catch (e) { return false; }
}

export function clearAutosave() { storageSet(AUTOSAVE_KEY, ''); }

// プロジェクト JSON を保存する（保存先を選べる環境では選ばせる。savefile.js）。Blob は同期で作る
export function downloadProject() {
  const blob = new Blob([JSON.stringify(doc.state, null, 1)], { type: 'application/json' });
  return saveFile(blob, safeFileName(doc.title.title) + '.wiretemplate.json', { mime: 'application/json', ext: '.json', description: 'WireTemplate project' });
}

export async function loadProjectFile(file) {
  const text = await file.text();
  const o = JSON.parse(text);
  if (!o || o.kind !== 'wiretemplate') throw new Error('not a wiretemplate project');
  normalizeState(o); // 形式チェックのみ（例外を出させる）
  doc.load(o);
}
