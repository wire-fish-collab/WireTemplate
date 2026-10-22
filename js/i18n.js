// i18n.js — 多言語化（日本語 / 英語）
//
// 画面に出す文字列はすべて t('key') 経由（js/locales/ja.js, en.js）。
// 既定言語は navigator.language（ja で始まれば ja、それ以外は en）。切替はヘッダーのボタンで、
// 選んだ言語は localStorage に保存する（アクセスは util.js の try/catch ラッパー経由）。
// 静的な HTML は data-i18n（本文）/ data-i18n-title（ツールチップ）/ data-i18n-ph（placeholder）
// 属性を付けておき、applyI18n() でまとめて差し替える。

import ja from './locales/ja.js';
import en from './locales/en.js';
import { storageGet, storageSet } from './util.js';

const DICTS = { ja, en };
const LANG_KEY = 'wiretemplate.lang';
let lang = 'en';
const listeners = new Set();

export function detectLang() {
  const saved = storageGet(LANG_KEY);
  if (saved === 'ja' || saved === 'en') return saved;
  const nav = (typeof navigator !== 'undefined' && navigator.language) || 'en';
  return /^ja\b/i.test(nav) ? 'ja' : 'en';
}

export function getLang() { return lang; }

export function setLang(l, { save = true } = {}) {
  if (!DICTS[l]) return;
  lang = l;
  if (save) storageSet(LANG_KEY, l);
  if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = l;
  for (const fn of listeners) fn(l);
}

export function onLangChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// t('key', {v: 1}) — {v} を置換。キーが無ければ en → キー名の順にフォールバック
export function t(key, params) {
  let s = DICTS[lang][key];
  if (s === undefined) s = DICTS.en[key];
  if (s === undefined) s = key;
  if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? params[k] : m));
  return s;
}

// DOM 内の data-i18n* 属性をまとめて適用
export function applyI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const s = t(el.dataset.i18nTitle);
    el.title = s;
    el.setAttribute('aria-label', s);
  });
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  if (root === document) { // タイトルと説明文（検索・共有用）も言語に合わせる
    document.title = t('meta.title');
    const d = document.querySelector('meta[name="description"]');
    if (d) d.setAttribute('content', t('meta.desc'));
  }
}

setLang(detectLang(), { save: false });

export const _dicts = DICTS; // テスト用（キー網羅チェック）
