// doc.js — ドキュメント（状態）と Undo/Redo 履歴
//
// 状態は1つの JSON 化可能なオブジェクト doc.state にまとめる:
//   page     用紙設定 { size, orient, margin }。margin は下限 MIN_MARGIN。実際に内容を置ける範囲は
//            印刷の安全域とのmax（print/safe.js の contentBox）
//   underlay 下絵の写真 null | { dataUrl, x, y, w, h(mm), opacity, visible, locked }。
//            画面にだけ出し、印刷・SVG書き出しには含めない
//   paths    パス一覧（path.js 参照）  texts  自由テキスト一覧
//   title    タイトルブロック { title, author, url, desc, x, y }（x,y が null なら既定位置）
//   settings 注記・印刷の設定   summary  一覧表の位置 { x, y }
//
// （下絵の dataUrl は大きいので、履歴のスナップショットでは参照トークンに置き換えて保持する）
//
// 編集中は state を直接書き換えて notify('change') で再描画し、操作が確定した時点で
// commit() する。commit は JSON スナップショットを履歴に積む（Undo/Redo はこのスナップショットを
// 読み戻すだけ）。ドラッグ中のキャンセルは revert() で直近のスナップショットに戻す。
// 自動保存などは subscribe(fn) で 'commit' を受けて行う（project.js）。

import { nextLabel } from '../annot/labels.js';
import { MIN_MARGIN, DEFAULT_MARGIN } from '../print/safe.js';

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
    page: { size: 'A4', orient: 'portrait', margin: DEFAULT_MARGIN },
    paths: [],
    texts: [],
    title: { title: '', author: '', url: '', desc: '', x: null, y: null },
    settings: {
      gaugeSystem: 'jp', allowance: 0, showLength: true, showGauge: true,
      annotSize: 4, showSummary: false, printGray: true,
    },
    summary: { x: null, y: null },
    underlay: null,
    seq: 1,
  };
}

// 下絵の補完。不正なら null
export function normalizeUnderlay(u) {
  if (!u || typeof u.dataUrl !== 'string' || !u.dataUrl.startsWith('data:image/')) return null;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const w = num(u.w, 0), h = num(u.h, 0);
  if (!(w > 0 && h > 0)) return null;
  return {
    dataUrl: u.dataUrl, x: num(u.x, 0), y: num(u.y, 0), w, h,
    opacity: Math.max(0.05, Math.min(1, num(u.opacity, 0.5))),
    visible: u.visible !== false, locked: u.locked !== false,
  };
}

// 下絵の四隅ハンドルでの拡大縮小（縦横比を保ち、つかんだ角の対角を固定する）。
//   o = 操作開始時の { x, y, w, h }、corner = 'nw'|'ne'|'sw'|'se'、pt = いまのポインター位置(mm)。
//   つかんだ角から対角への向きにポインターを射影して倍率を決めるので、斜めになぞっても滑らかに動く。
//   幅は minW(mm) 未満にしない。返り値: { x, y, w, h }
export function underlayCornerScale(o, corner, pt, minW = 5) {
  const fx = corner.includes('e') ? 1 : -1, fy = corner.includes('s') ? 1 : -1;
  const ax = fx > 0 ? o.x : o.x + o.w, ay = fy > 0 ? o.y : o.y + o.h;   // 固定する対角
  const gx = fx > 0 ? o.x + o.w : o.x, gy = fy > 0 ? o.y + o.h : o.y;   // つかんだ角
  const vx = gx - ax, vy = gy - ay;
  let s = ((pt[0] - ax) * vx + (pt[1] - ay) * vy) / (vx * vx + vy * vy);
  s = Math.max(s, minW / o.w);
  const w = o.w * s, h = o.h * s;
  return { x: fx > 0 ? ax : ax - w, y: fy > 0 ? ay : ay - h, w, h };
}

// 下絵を用紙 pd = {w,h} に合わせた位置・大きさ。縦横比が用紙とほぼ同じ（差 tol 以内）なら用紙全面、
// 違うときは縦横比を保って用紙に収まる最大の大きさにして中央に置く。返り値: { x, y, w, h }
export function fitUnderlay(u, pd, tol = 0.03) {
  const ua = u.w / u.h, pa = pd.w / pd.h;
  if (Math.abs(ua / pa - 1) <= tol) return { x: 0, y: 0, w: pd.w, h: pd.h };
  const k = Math.min(pd.w / u.w, pd.h / u.h);
  const w = u.w * k, h = u.h * k;
  return { x: (pd.w - w) / 2, y: (pd.h - h) / 2, w, h };
}

// 読み込んだ JSON を安全に補完（欠けた項目は既定値で埋める）
export function normalizeState(o) {
  const d = defaultState();
  const s = { ...d, ...o };
  s.page = { ...d.page, ...(o.page || {}) };
  if (!PAPERS[s.page.size]) s.page.size = 'A4';
  if (s.page.orient !== 'landscape') s.page.orient = 'portrait';
  // 余白は印刷の安全域より小さくしない（古いファイルの 10mm などは引き上げる）
  s.page.margin = Math.max(MIN_MARGIN, +s.page.margin || DEFAULT_MARGIN);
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
  s.underlay = normalizeUnderlay(o.underlay);
  s.seq = Math.max(o.seq || 1, 1 + s.paths.length + s.texts.length);
  return s;
}

const HISTORY_MAX = 100;
const IMG_TOKEN = '@@img:';

class Doc {
  constructor() {
    this.state = defaultState();
    this.listeners = new Set();
    this.stack = [];
    this.idx = -1;
    this._imgs = [];   // 履歴で共有する下絵画像（dataUrl）の一覧
    this._resetHistory();
  }

  // ── 状態へのショートカット ──
  get page() { return this.state.page; }
  get paths() { return this.state.paths; }
  get texts() { return this.state.texts; }
  get title() { return this.state.title; }
  get settings() { return this.state.settings; }
  get summary() { return this.state.summary; }
  get underlay() { return this.state.underlay; }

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
  _snap() {
    const u = this.state.underlay;
    if (!u || !u.dataUrl) return JSON.stringify(this.state);
    let i = this._imgs.indexOf(u.dataUrl);
    if (i < 0) i = this._imgs.push(u.dataUrl) - 1;
    return JSON.stringify({ ...this.state, underlay: { ...u, dataUrl: IMG_TOKEN + i } });
  }
  _parse(snap) {
    const o = JSON.parse(snap);
    const u = o.underlay;
    if (u && typeof u.dataUrl === 'string' && u.dataUrl.startsWith(IMG_TOKEN)) {
      u.dataUrl = this._imgs[+u.dataUrl.slice(IMG_TOKEN.length)] || '';
      if (!u.dataUrl) o.underlay = null;
    }
    return o;
  }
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
    this.state = this._parse(this.stack[this.idx]);
    this.notify('change');
  }
  get canUndo() { return this.idx > 0; }
  get canRedo() { return this.idx < this.stack.length - 1; }
  undo() {
    if (!this.canUndo) return false;
    this.idx--;
    this.state = this._parse(this.stack[this.idx]);
    this.notify('undo');
    return true;
  }
  redo() {
    if (!this.canRedo) return false;
    this.idx++;
    this.state = this._parse(this.stack[this.idx]);
    this.notify('redo');
    return true;
  }

  // 丸ごと置き換え（履歴は初期化）
  load(obj) {
    this.state = normalizeState(obj);
    this._imgs = [];
    this._resetHistory();
    this.notify('load');
  }
  reset() { this.load(defaultState()); }
}

export const doc = new Doc();
export { Doc };
