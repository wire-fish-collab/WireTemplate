// view.js — 編集画面（SVG）のパン・ズーム・ポインター入力の振り分け
//
// 画面は <svg id="canvas"> 1枚。中の <g id="world"> に transform="translate(tx ty) scale(s)" を
// 掛け、world 内部の座標は 1単位 = 1mm（s = 1mm あたりの画面ピクセル数）。
// wirecraft/js/view/viewport.js の考え方（ホイール/ピンチ/ドラッグ）を SVG の transform 方式にした。
//
// 入力は Pointer Events に統一（マウス・ペン・タッチ共通）:
//   ・1本指/マウス: 現在のツールへ（down/move/up/hover）
//   ・2本指: ピンチズーム + 2本指パン（ツール操作が始まっていたら cancel して中断）
//   ・ホイール: カーソル位置を中心にズーム（Ctrl+ホイール=トラックパッドのピンチ）
//   ・スペース押下中のドラッグ / 中ボタンドラッグ: パン
//   ・ダブルクリック/ダブルタップは自前で判定（タッチでは dblclick が来ないため）
// ツールへ渡すイベント ev: { pt:[x,y](mm), sx, sy(画面px), shift, alt, ctrl, type, isDouble, button }

const SVGNS = 'http://www.w3.org/2000/svg';
const MIN_S = 0.2, MAX_S = 200;

export class View {
  constructor(svg, handlers) {
    this.svg = svg;
    this.handlers = handlers; // { down, move, up, hover, cancel }
    this.scale = 2;           // px / mm
    this.tx = 0; this.ty = 0;
    this.spaceDown = false;
    this.pointers = new Map();
    this.mode = 'idle';       // 'idle' | 'tool' | 'pan' | 'gesture'
    this._pinch = null;
    this._lastTap = null;
    this._panLast = null;
    this._pendingFit = null;

    this.world = document.createElementNS(SVGNS, 'g');
    this.world.setAttribute('id', 'world');
    this.layerPaper = document.createElementNS(SVGNS, 'g');
    this.layerUnder = document.createElementNS(SVGNS, 'g');   // 下絵の写真（編集画面だけ）
    this.layerContent = document.createElementNS(SVGNS, 'g');
    this.layerOverlay = document.createElementNS(SVGNS, 'g');
    this.world.append(this.layerPaper, this.layerUnder, this.layerContent, this.layerOverlay);
    svg.appendChild(this.world);
    this.onTransform = null;

    svg.addEventListener('pointerdown', (e) => this._down(e));
    svg.addEventListener('pointermove', (e) => this._move(e));
    svg.addEventListener('pointerup', (e) => this._up(e));
    // ブラウザ都合の中断（pointercancel / キャプチャ喪失）は「取り消し」ではなく、
    // 最後に分かっている位置で操作を確定する。Safari などでは lostpointercapture が
    // pointerup より先に届くことがあり、取り消し扱いだと離した瞬間に移動が元に戻ってしまう。
    svg.addEventListener('pointercancel', (e) => this._up(e, true));
    svg.addEventListener('lostpointercapture', (e) => { if (this.pointers.has(e.pointerId)) this._up(e, true); });
    svg.addEventListener('wheel', (e) => this._wheel(e), { passive: false });
    svg.addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => this._resized()).observe(svg);
  }

  get width() { return this.svg.clientWidth; }
  get height() { return this.svg.clientHeight; }

  apply() {
    this.world.setAttribute('transform', `translate(${this.tx} ${this.ty}) scale(${this.scale})`);
    if (this.onTransform) this.onTransform();
  }

  toModel(clientX, clientY) {
    const r = this.svg.getBoundingClientRect();
    return [(clientX - r.left - this.tx) / this.scale, (clientY - r.top - this.ty) / this.scale];
  }

  // 画面 px → mm
  px(n) { return n / this.scale; }

  zoomAt(sx, sy, f) {
    const ns = Math.min(MAX_S, Math.max(MIN_S, this.scale * f));
    const real = ns / this.scale;
    this.tx = sx - (sx - this.tx) * real;
    this.ty = sy - (sy - this.ty) * real;
    this.scale = ns;
    this.apply();
  }
  zoomCenter(f) { this.zoomAt(this.width / 2, this.height / 2, f); }
  panBy(dx, dy) { this.tx += dx; this.ty += dy; this.apply(); }

  // 矩形 bb（mm）が収まるようにする。サイズ未確定なら保留
  fit(bb, pad = 30) {
    const w = this.width, h = this.height;
    if (!w || !h) { this._pendingFit = [bb, pad]; return; }
    this._pendingFit = null;
    const bw = Math.max(bb.maxX - bb.minX, 1e-6), bh = Math.max(bb.maxY - bb.minY, 1e-6);
    const small = w < 700; // 狭い画面は余白を詰める
    const p = small ? Math.min(pad, 12) : pad;
    this.scale = Math.min(MAX_S, Math.max(MIN_S, Math.min((w - p * 2) / bw, (h - p * 2) / bh)));
    this.tx = w / 2 - ((bb.minX + bb.maxX) / 2) * this.scale;
    this.ty = h / 2 - ((bb.minY + bb.maxY) / 2) * this.scale;
    this.apply();
  }
  _resized() {
    if (this._pendingFit && this.width && this.height) { const [bb, pad] = this._pendingFit; this.fit(bb, pad); }
    else if (this.onTransform) this.onTransform();
  }

  _norm(e) {
    const r = this.svg.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    return {
      pt: [(sx - this.tx) / this.scale, (sy - this.ty) / this.scale], sx, sy,
      shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey,
      type: e.pointerType, button: e.button, isDouble: false, id: e.pointerId,
    };
  }

  _down(e) {
    if (e.pointerType === 'mouse' && e.button > 1) return;
    try { this.svg.setPointerCapture(e.pointerId); } catch (err) { /* 無視 */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      if (this.mode === 'tool') this.handlers.cancel();
      this.mode = 'gesture';
      const [a, b] = [...this.pointers.values()];
      this._pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      return;
    }
    if (this.pointers.size > 2) return;
    if (e.button === 1 || this.spaceDown) {
      this.mode = 'pan';
      this._panLast = { x: e.clientX, y: e.clientY };
      this.svg.classList.add('panning');
      e.preventDefault();
      return;
    }
    const ev = this._norm(e);
    // ダブルクリック判定（350ms 以内・8px 以内の2回目）
    const now = performance.now();
    if (this._lastTap && now - this._lastTap.t < 350 && Math.hypot(ev.sx - this._lastTap.sx, ev.sy - this._lastTap.sy) < 8) {
      ev.isDouble = true;
      this._lastTap = null;
    } else this._lastTap = { t: now, sx: ev.sx, sy: ev.sy };
    this.mode = 'tool';
    this._lastEv = ev;
    this.handlers.down(ev);
  }

  _move(e) {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.mode === 'gesture' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const r = this.svg.getBoundingClientRect();
      if (this._pinch && this._pinch.d > 0) this.zoomAt(cx - r.left, cy - r.top, d / this._pinch.d);
      if (this._pinch) this.panBy(cx - this._pinch.cx, cy - this._pinch.cy);
      this._pinch = { d, cx, cy };
      return;
    }
    if (this.mode === 'pan' && this._panLast) {
      this.panBy(e.clientX - this._panLast.x, e.clientY - this._panLast.y);
      this._panLast = { x: e.clientX, y: e.clientY };
      return;
    }
    if (this.mode === 'tool') { this._lastEv = this._norm(e); this.handlers.move(this._lastEv); return; }
    if (this.mode === 'idle' && this.pointers.size === 0) this.handlers.hover(this._norm(e));
  }

  _up(e, cancelled = false) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* 無視 */ }
    if (this.mode === 'tool') {
      // 中断時のイベントは座標が当てにならないので、直前の move/down の位置を使う
      this.handlers.up(cancelled && this._lastEv ? this._lastEv : this._norm(e));
    }
    this._lastEv = null;
    if (this.mode === 'gesture' && this.pointers.size < 2) { this._pinch = null; this.mode = 'wait'; }
    if (this.pointers.size === 0) {
      this.mode = 'idle'; this._panLast = null;
      this.svg.classList.remove('panning');
    }
  }

  _wheel(e) {
    e.preventDefault();
    const r = this.svg.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) { this.panBy(-e.deltaX, 0); return; }
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    const k = e.ctrlKey ? 0.01 : 0.0018;
    this.zoomAt(sx, sy, Math.exp(-dy * k));
  }

  setSpace(on) {
    this.spaceDown = on;
    this.svg.classList.toggle('panready', on);
  }
}
