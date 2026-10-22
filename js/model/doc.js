// doc.js — ドキュメント（状態）と Undo/Redo 履歴
//
// 状態は1つの JSON 化可能なオブジェクト doc.state にまとめる:
//   page     用紙設定 { size, orient, margin }
//   paths    パス一覧（path.js 参照）  texts  自由テキスト一覧
//   title    タイトルブロック { title, author, url, desc, x, y }（x,y が null なら既定位置）
//   settings 注記・印刷の設定   summary  一覧表の位置 { x, y }
//
// 編集中は state を直接書き換えて notify('change') で再描画し、操作が確定した時点で
// commit() する。commit は JSON スナップショットを履歴に積む（Undo/Redo はこのスナップショットを
// 読み戻すだけ）。ドラッグ中のキャンセルは revert() で直近のスナップショットに戻す。
// 自動保存などは subscribe(fn) で 'commit' を受けて行う（project.js）。

import { nextLabel } from '../annot/labels.js';

export const PAPERS = {
  A4: [210, 297], A3: [297, 420], B4: [257, 364], B5: [182, 257], Letter: [215.9, 279.4],
};
export const PAPER_IDS = Object.keys(PAPERS);

export function paperDims(page) {
  const [w, h] = PAPERS[page.size] || PAPERS.A4;
  return page.orient === 'landscape' ? { w: h, h: w } : { w, h };
}

export function defaultState() {
  return {
    kind: 'wiretemplate', version: 1,
    page: { size: 'A4', orient: 'portrait', margin: 10 },
    paths: [],
    texts: [],
    title: { title: '', author: '', url: '', desc: '', x: null, y: null },
    settings: {
      gaugeSystem: 'jp', allowance: 0, showLength: true, showGauge: true,
      annotSize: 4, showSummary: false, printGray: true,
    },
    summary: { x: null, y: null },
    seq: 1,
  };
}

// 読み込んだ JSON を安全に補完（欠けた項目は既定値で埋める）
export function normalizeState(o) {
  const d = defaultState();
  const s = { ...d, ...o };
  s.page = { ...d.page, ...(o.page || {}) };
  if (!PAPERS[s.page.size]) s.page.size = 'A4';
  if (s.page.orient !== 'landscape') s.page.orient = 'portrait';
  s.title = { ...d.title, ...(o.title || {}) };
  s.settings = { ...d.settings, ...(o.settings || {}) };
  s.summary = { ...d.summary, ...(o.summary || {}) };
  s.paths = (o.paths || []).map((p) => ({
    id: p.id, label: p.label || '', closed: !!p.closed,
    strokeMm: p.strokeMm > 0 ? p.strokeMm : 1.2, color: p.color || '#444444',
    annot: { dx: p.annot?.dx ?? 2, dy: p.annot?.dy ?? -2 },
    anchors: (p.anchors || []).map((a) => ({ p: a.p, in: a.in || null, out: a.out || null })),
  }));
  s.texts = (o.texts || []).map((x) => ({
    id: x.id, text: x.text || '', x: x.x || 0, y: x.y || 0, size: x.size > 0 ? x.size : 5, color: x.color || '#111111',
  }));
  s.seq = Math.max(o.seq || 1, 1 + s.paths.length + s.texts.length);
  return s;
}

const HISTORY_MAX = 100;

class Doc {
  constructor() {
    this.state = defaultState();
    this.listeners = new Set();
    this.stack = [];
    this.idx = -1;
    this._resetHistory();
  }

  // ── 状態へのショートカット ──
  get page() { return this.state.page; }
  get paths() { return this.state.paths; }
  get texts() { return this.state.texts; }
  get title() { return this.state.title; }
  get settings() { return this.state.settings; }
  get summary() { return this.state.summary; }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  // reason: 'change'（描画のみ） | 'commit' | 'load' | 'undo' | 'redo'
  notify(reason = 'change') { for (const fn of this.listeners) fn(reason); }

  newId(prefix = 'o') { return `${prefix}${this.state.seq++}`; }
  getPath(id) { return this.state.paths.find((p) => p.id === id) || null; }
  getText(id) { return this.state.texts.find((p) => p.id === id) || null; }

  addPath(path) {
    if (!path.id) path.id = this.newId('p');
    if (!path.label) path.label = nextLabel(this.state.paths);
    this.state.paths.push(path);
    return path;
  }
  addText(text) {
    if (!text.id) text.id = this.newId('t');
    this.state.texts.push(text);
    return text;
  }
  removeIds(ids) {
    const set = new Set(ids);
    this.state.paths = this.state.paths.filter((p) => !set.has(p.id));
    this.state.texts = this.state.texts.filter((p) => !set.has(p.id));
  }

  // ── 履歴 ──
  _snap() { return JSON.stringify(this.state); }
  _resetHistory() { this.stack = [this._snap()]; this.idx = 0; }

  commit() {
    const s = this._snap();
    if (s === this.stack[this.idx]) { this.notify('change'); return false; }
    this.stack.length = this.idx + 1;
    this.stack.push(s);
    if (this.stack.length > HISTORY_MAX) this.stack.shift();
    this.idx = this.stack.length - 1;
    this.notify('commit');
    return true;
  }
  revert() { // 確定前の変更を捨てる
    this.state = JSON.parse(this.stack[this.idx]);
    this.notify('change');
  }
  get canUndo() { return this.idx > 0; }
  get canRedo() { return this.idx < this.stack.length - 1; }
  undo() {
    if (!this.canUndo) return false;
    this.idx--;
    this.state = JSON.parse(this.stack[this.idx]);
    this.notify('undo');
    return true;
  }
  redo() {
    if (!this.canRedo) return false;
    this.idx++;
    this.state = JSON.parse(this.stack[this.idx]);
    this.notify('redo');
    return true;
  }

  // 丸ごと置き換え（履歴は初期化）
  load(obj) {
    this.state = normalizeState(obj);
    this._resetHistory();
    this.notify('load');
  }
  reset() { this.load(defaultState()); }
}

export const doc = new Doc();
export { Doc };
