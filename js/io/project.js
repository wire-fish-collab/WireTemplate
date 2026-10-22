// project.js — プロジェクトの保存・読込と自動保存
//
// ・JSON ファイル: Blob + <a download> で保存、<input type=file> で読込
// ・自動保存: localStorage に 'commit' のたびに（少し間引いて）書き込み、起動時に復元
// ・好み（作者名・URL）は別キーに覚えて、次回の新規ドキュメントに入れる
// localStorage は例外を投げることがあるので util.js のラッパー経由で使う。

import { doc, normalizeState } from '../model/doc.js';
import { storageGet, storageSet, downloadBlob, safeFileName } from '../util.js';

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

let timer = null;
export function startAutosave() {
  doc.subscribe((reason) => {
    if (reason === 'change') return;
    clearTimeout(timer);
    timer = setTimeout(() => storageSet(AUTOSAVE_KEY, JSON.stringify(doc.state)), 300);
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

export function downloadProject() {
  const blob = new Blob([JSON.stringify(doc.state, null, 1)], { type: 'application/json' });
  downloadBlob(blob, safeFileName(doc.title.title) + '.wiretemplate.json');
}

export async function loadProjectFile(file) {
  const text = await file.text();
  const o = JSON.parse(text);
  if (!o || o.kind !== 'wiretemplate') throw new Error('not a wiretemplate project');
  normalizeState(o); // 形式チェックのみ（例外を出させる）
  doc.load(o);
}
