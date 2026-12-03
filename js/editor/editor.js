// editor.js — 編集画面の中枢（選択・ツール切替・描画・当たり判定・キー入力）
//
// ・doc（model/doc.js）の変更通知を受けて SVG を作り直す（rAF で間引く）。
//   内容は render.js の文字列を innerHTML、重ね描きは各ツールの overlay() が返す文字列。
// ・選択は id の Set（パスとテキスト）。ダイレクト選択のアンカー選択は anchorSel。
// ・ツールは { activate, deactivate, down, move, up, hover, cancel, key, overlay } を持つオブジェクト。
// ・UI（パネル・ツールバー）は editor.on(fn) で選択やツールの変更を受け取る。

import { doc, paperDims } from '../model/doc.js';
import { View } from './view.js';
import { renderContent, itemRects, paperRect } from '../render/render.js';
import { pathBBox, pathToD, nearestOnPath } from '../model/path.js';
import { annotLayout } from '../annot/labels.js';
import { titleLayout } from '../annot/titleblock.js';
import { summaryLayout } from '../annot/summary.js';
import { textObjLayout } from '../render/render.js';
import { fmt, unionRects, pointInRect, storageGet, storageSet } from '../util.js';
import { contentBox } from '../print/safe.js';
import { BLUE, ovPath, ovRect } from './overlay.js';

const THIN_KEY = 'wiretemplate.thin.v1';   // 「線を細く表示」（'0' で OFF。既定 ON。プロジェクトには保存しない）

export const editor = {
  doc,
  view: null,
  tools: {},
  tool: null,
  toolId: '',
  sel: new Set(),
  anchorSel: [],        // [{pid, i}]
  breakMode: false,     // ハンドルの対称性を壊して動かす（タッチ用トグル）
  listeners: new Set(),
  renderHooks: new Set(),   // 描き直しのたびに呼ぶ関数（選択の近くに出す HTML の部品の位置合わせ用）
  _raf: 0,

  init(svg) {
    this.svg = svg;
    this.view = new View(svg, {
      down: (ev) => this.tool && this.tool.down && this.tool.down(ev),
      move: (ev) => this.tool && this.tool.move && this.tool.move(ev),
      up: (ev) => this.tool && this.tool.up && this.tool.up(ev),
      hover: (ev) => this.tool && this.tool.hover && this.tool.hover(ev),
      cancel: () => this.tool && this.tool.cancel && this.tool.cancel(),
    });
    this.view.onTransform = () => this.requestRender();
    doc.subscribe((reason) => {
      if (reason === 'undo' || reason === 'redo' || reason === 'load') this.sanitize();
      this.requestRender();
      this.emit(reason === 'change' ? 'doc-live' : 'doc');
    });
    window.addEventListener('keydown', (e) => this._keydown(e));
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') this.view.setSpace(false); });
    window.addEventListener('blur', () => this.view.setSpace(false));
  },

  registerTools(tools) { this.tools = tools; },

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  onRender(fn) { this.renderHooks.add(fn); return () => this.renderHooks.delete(fn); },
  emit(what, arg) { for (const fn of this.listeners) fn(what, arg); },

  setTool(id) {
    if (!this.tools[id] || id === this.toolId) return;
    if (this.tool && this.tool.deactivate) this.tool.deactivate();
    this.toolId = id;
    this.tool = this.tools[id];
    this.svg.className.baseVal = this.svg.className.baseVal.replace(/\btool-\w+/g, '').trim() + ' tool-' + id;
    if (id !== 'direct') this.anchorSel = [];
    if (this.tool.activate) this.tool.activate();
    this.requestRender();
    this.emit('tool');
  },

  // ── 選択 ──
  setSel(ids) {
    this.sel = new Set(ids);
    this.anchorSel = this.anchorSel.filter((a) => this.sel.has(a.pid));
    this.requestRender();
    this.emit('sel');
  },
  addSel(id) { this.setSel([...this.sel, id]); },
  toggleSel(id) { const s = new Set(this.sel); if (s.has(id)) s.delete(id); else s.add(id); this.setSel(s); },
  clearSel() { this.setSel([]); },
  selectAll() { this.setSel([...doc.paths.map((p) => p.id), ...doc.texts.map((x) => x.id)]); },
  selPaths() { return doc.paths.filter((p) => this.sel.has(p.id)); },
  selTexts() { return doc.texts.filter((x) => this.sel.has(x.id)); },
  setAnchorSel(list) { this.anchorSel = list; this.requestRender(); this.emit('anchor'); },

  // undo/redo/load 後に存在しない id を取り除く
  sanitize() {
    const ids = new Set([...doc.paths.map((p) => p.id), ...doc.texts.map((x) => x.id)]);
    this.sel = new Set([...this.sel].filter((id) => ids.has(id)));
    this.anchorSel = this.anchorSel.filter((a) => {
      const p = doc.getPath(a.pid);
      return p && a.i < p.anchors.length;
    });
    if (this.tool && this.tool.reset) this.tool.reset();
    this.emit('sel');
  },

  // 選択範囲全体の外接矩形（パスは線幅なし、テキストは概算）
  selBounds() {
    const rs = [];
    for (const p of this.selPaths()) if (p.anchors.length) rs.push(pathBBox(p));
    for (const x of this.selTexts()) rs.push(textObjLayout(x).rect);
    return unionRects(rs);
  },

  // ── 当たり判定: 手前にあるものから ──
  // 返り値: { kind:'annot'|'title'|'summary'|'text'|'path', id } | null
  hitTest(pt, px = 9) {
    const k = this.view.px(1);
    const tol = px * k;
    for (let i = doc.paths.length - 1; i >= 0; i--) {
      const p = doc.paths[i];
      if (p.anchors.length < 2) continue;
      if (pointInRect(pt, annotLayout(p, doc).rect, tol * 0.4)) return { kind: 'annot', id: p.id };
    }
    const T = titleLayout(doc);
    if (T && pointInRect(pt, T.rect, tol * 0.4)) return { kind: 'title', id: 'title' };
    const S = summaryLayout(doc);
    if (S && pointInRect(pt, S.rect, 0)) return { kind: 'summary', id: 'summary' };
    for (let i = doc.texts.length - 1; i >= 0; i--) {
      const x = doc.texts[i];
      if (pointInRect(pt, textObjLayout(x).rect, tol * 0.4)) return { kind: 'text', id: x.id };
    }
    let best = null;
    for (let i = doc.paths.length - 1; i >= 0; i--) {
      const p = doc.paths[i];
      if (!p.anchors.length) continue;
      let d;
      if (p.anchors.length === 1) d = Math.hypot(pt[0] - p.anchors[0].p[0], pt[1] - p.anchors[0].p[1]);
      else {
        const bb = pathBBox(p);
        const m = tol + p.strokeMm / 2;
        if (pt[0] < bb.minX - m || pt[0] > bb.maxX + m || pt[1] < bb.minY - m || pt[1] > bb.maxY + m) continue;
        d = nearestOnPath(p, pt).d;
      }
      d -= p.strokeMm / 2;
      if (d <= tol && (!best || d < best.d - 1e-9)) best = { kind: 'path', id: p.id, d };
    }
    return best;
  },

  // ── 描画 ──
  requestRender() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
  },

  render() {
    if (!this.view) return;
    const v = this.view, k = v.px(1);
    const pd = paperDims(doc.page);
    const cb = contentBox(pd, doc.page);   // 実効余白（印刷の安全域とのmax）の内側を点線で示す
    v.layerPaper.innerHTML =
      `<rect x="${fmt(1.2 * k * 3)}" y="${fmt(1.2 * k * 3)}" width="${fmt(pd.w)}" height="${fmt(pd.h)}" fill="#000" fill-opacity=".18"/>`
      + `<rect x="0" y="0" width="${fmt(pd.w)}" height="${fmt(pd.h)}" fill="#fff"/>`
      + `<rect x="${fmt(cb.minX)}" y="${fmt(cb.minY)}" width="${fmt(cb.maxX - cb.minX)}" height="${fmt(cb.maxY - cb.minY)}" fill="none" stroke="#9db4d6" stroke-width="1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`;
    this.renderUnderlay();
    const thin = this.isThin();
    v.layerContent.innerHTML = renderContent(doc, { gray: false, thin });

    const ov = [];
    // 選択中の太さ付きハイライト（細い表示のときは、下絵を隠さないよう画面上 4px の細い帯）
    for (const p of this.selPaths()) {
      if (p.anchors.length < 1) continue;
      const w = thin ? 'stroke-width="4" vector-effect="non-scaling-stroke"' : `stroke-width="${fmt(p.strokeMm + 5 * k)}"`;
      ov.push(`<path d="${pathToD(p)}" fill="none" stroke="${BLUE}" stroke-opacity=".28" ${w} stroke-linecap="round" stroke-linejoin="round"/>`);
    }
    for (const x of this.selTexts()) ov.push(ovRect(textObjLayout(x).rect, { dash: '3 2' }));
    if (this.tool && this.tool.overlay) ov.push(this.tool.overlay(k));
    v.layerOverlay.innerHTML = ov.join('');
    for (const fn of this.renderHooks) fn();
  },

  // 下絵: <image> を1つ使い回し、画像（dataUrl）が変わったときだけ href を差し替える
  // （毎フレーム巨大な文字列を設定し直さないため）。印刷・SVG書き出しには含めない
  renderUnderlay() {
    const u = doc.underlay;
    const layer = this.view.layerUnder;
    if (!u || !u.visible) { if (layer.firstChild) layer.textContent = ''; this._underSrc = null; return; }
    let img = layer.firstChild;
    if (!img) {
      img = document.createElementNS('http://www.w3.org/2000/svg', 'image');
      img.setAttribute('preserveAspectRatio', 'none');
      img.style.pointerEvents = 'none';
      layer.appendChild(img);
      this._underSrc = null;
    }
    if (this._underSrc !== u.dataUrl) { img.setAttribute('href', u.dataUrl); this._underSrc = u.dataUrl; }
    img.setAttribute('x', fmt(u.x)); img.setAttribute('y', fmt(u.y));
    img.setAttribute('width', fmt(u.w)); img.setAttribute('height', fmt(u.h));
    img.setAttribute('opacity', fmt(u.opacity, 2));
  },

  // 「線を細く表示」の設定（端末ごと。既定 ON）。実際に細くするのは下絵が表示されている間だけ
  get thinPref() { return storageGet(THIN_KEY) !== '0'; },
  setThinPref(on) { storageSet(THIN_KEY, on ? '1' : '0'); this.requestRender(); },
  isThin() { const u = doc.underlay; return !!(u && u.visible && this.thinPref); },

  // 動かせる（表示中で、ロックされていない）下絵の上か
  underlayHit(pt) {
    const u = doc.underlay;
    if (!u || !u.visible || u.locked) return false;
    return pt[0] >= u.x && pt[0] <= u.x + u.w && pt[1] >= u.y && pt[1] <= u.y + u.h;
  },

  fitPaper() {
    const r = paperRect(doc);
    // 用紙外にはみ出した内容も入れる
    const items = itemRects(doc).map((i) => i.rect);
    const bb = unionRects([r, ...items]);
    this.view.fit(bb, 30);
  },

  // ── キーボード ──
  _keydown(e) {
    const tag = (e.target && e.target.tagName) || '';
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable);
    if (e.code === 'Space' && !typing) {
      this.view.setSpace(true);
      e.preventDefault();
      return;
    }
    if (typing) return;
    if (document.body.classList.contains('preview-open') || document.querySelector('.modal-overlay.open')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) doc.redo(); else doc.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); doc.redo(); return; }
    if (mod && k === 'a') { e.preventDefault(); this.selectAll(); return; }
    if (mod && k === 'd') { e.preventDefault(); this.emit('cmd:duplicate'); return; }
    if (mod) return;
    if (this.tool && this.tool.key && this.tool.key(e)) { e.preventDefault(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.emit('cmd:delete'); return; }
    if (e.key === 'Escape') { this.clearSel(); return; }
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 5 : 0.5;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      this.emit('cmd:nudge', [dx, dy]);
      return;
    }
    switch (k) {
      case 'v': this.setTool('select'); break;
      case 'a': this.setTool('direct'); break;
      case 'p': this.setTool('pen'); break;
      case '+': this.setTool('addanchor'); break;   // Illustrator と同じ + / -
      case '-': this.setTool('delanchor'); break;
      case 'e': this.setTool('ends'); break;
      case 'r': this.setTool('fillet'); break;
      case 't': this.setTool('text'); break;
      case 'f': this.fitPaper(); break;
      default: return;
    }
    e.preventDefault();
  },
};
