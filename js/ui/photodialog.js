// photodialog.js — 写真 → パス 変換ダイアログ
//
// 写真（File / Blob / canvas）を読み込み、長辺 800px に縮小した作業画像で変換をプレビューする。
// 設定を動かすと 150ms 待ってから js/trace の pipeline を Web Worker で実行し（runner.js）、
// 結果のパスを白黒化画像（切替）と写真の上に重ねて見せる。実行が 120ms を超えるあいだは
// 小さなスピナーを出す。「パスにする」で用紙の中央に1回の操作（元に戻せる）として追加する。
// 「下絵として残す」「下絵としてのみ使う」では写真を縮小 JPEG（長辺 1600px）にして doc.underlay に置く。

import { doc, paperDims, normalizeUnderlay } from '../model/doc.js';
import { editor } from '../editor/editor.js';
import { makePath, pathLength, pathBBox, translatePath, pathToD } from '../model/path.js';
import { scaleAnchors } from '../geom/fit.js';
import { createRunner } from '../trace/runner.js';
import { t } from '../i18n.js';
import { esc, fmt, clamp, unionRects } from '../util.js';
import { toast } from './toast.js';
import { contentBox } from '../print/safe.js';
import { autoPlaceAnnots } from '../annot/labels.js';

const $ = (id) => document.getElementById(id);
const WORK_MAX = 800;      // 作業画像の長辺（px）
const UNDER_MAX = 1600;    // 下絵に保存する画像の長辺（px）
const MANY_PATHS = 300;
const DEBOUNCE_MS = 150;

let S = null; // 開いている間の状態
let wired = false;

// ── 画像の読み込み ──
async function loadDrawable(source) {
  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    return { el: source, w: source.width, h: source.height, close() {} };
  }
  try {
    const bmp = await createImageBitmap(source);
    return { el: bmp, w: bmp.width, h: bmp.height, close() { try { bmp.close(); } catch (e) { /* 無視 */ } } };
  } catch (e) { /* <img> で再挑戦 */ }
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { el: img, w: img.naturalWidth, h: img.naturalHeight, close() { URL.revokeObjectURL(url); } };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function drawScaled(drawable, maxEdge) {
  const k = Math.min(1, maxEdge / Math.max(drawable.w, drawable.h));
  const W = Math.max(1, Math.round(drawable.w * k)), H = Math.max(1, Math.round(drawable.h * k));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';           // 透明部分は白として扱う
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(drawable.el, 0, 0, W, H);
  return c;
}

// ── パラメータ ──
function widthMm() { return clamp(parseFloat($('phWidth').value) || 100, 10, 3000); }
function readParams() {
  const mode = document.querySelector('input[name="phMode"]:checked').value;
  const mmPerPx = widthMm() / S.W;
  return {
    mode,
    threshold: +$('phThr').value,
    invert: $('phInvert').checked,
    face: mode === 'outline' && $('phFace').value === 'face',
    smooth: +$('phSmooth').value,
    minLenPx: Math.max(0, parseFloat($('phMin').value) || 0) / mmPerPx + 2,
  };
}

// ── 表示 ──
function fitStage() {
  if (!S) return;
  const wrap = $('phWrap'), st = $('phStage');
  const aw = Math.max(40, wrap.clientWidth - 24), ah = Math.max(40, wrap.clientHeight - 24);
  const k = Math.min(aw / S.W, ah / S.H);
  st.style.width = Math.round(S.W * k) + 'px';
  st.style.height = Math.round(S.H * k) + 'px';
}

function drawBase() {
  const c = $('phCanvas');
  c.width = S.W; c.height = S.H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, S.W, S.H);
  ctx.globalAlpha = $('phShowBin').checked ? 0.35 : 0.6;
  ctx.drawImage(S.work, 0, 0);
  ctx.globalAlpha = 1;
  if ($('phShowBin').checked && S.result) {
    if (!S.binCanvas || S.binFor !== S.result) {
      const bc = document.createElement('canvas');
      bc.width = S.W; bc.height = S.H;
      const bctx = bc.getContext('2d');
      const im = bctx.createImageData(S.W, S.H);
      const bin = S.result.bin;
      for (let i = 0; i < bin.length; i++) {
        if (bin[i]) { const o = i * 4; im.data[o] = 30; im.data[o + 1] = 70; im.data[o + 2] = 200; im.data[o + 3] = 140; }
      }
      bctx.putImageData(im, 0, 0);
      S.binCanvas = bc; S.binFor = S.result;
    }
    ctx.drawImage(S.binCanvas, 0, 0);
  }
}

function drawResult() {
  const r = S.result;
  const svg = $('phSvg');
  svg.setAttribute('viewBox', `0 0 ${S.W} ${S.H}`);
  let h = '';
  if (r) {
    for (const p of r.paths) {
      h += `<path d="${pathToD({ anchors: p.anchors, closed: p.closed }, 2)}" fill="none" stroke="#e8400c" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
    }
  }
  svg.innerHTML = h;
  // 情報
  const s = widthMm() / S.W;
  const n = r ? r.paths.length : 0;
  let total = 0;
  if (r) for (const p of r.paths) total += pathLength(makePath({ anchors: p.anchors, closed: p.closed })) * s;
  let html = `<span>${esc(t('ph.info', { n, len: Math.round(total), w: fmt(S.W * s, 1), h: fmt(S.H * s, 1) }))}</span>`;
  if (r && n > MANY_PATHS) html += `<br><span class="warn">${esc(t('ph.warn.many', { n }))}</span>`;
  if (r && n === 0) html += `<br><span class="warn">${esc(t('ph.warn.none'))}</span>`;
  $('phInfo').innerHTML = html;
  $('phOk').disabled = !r || n === 0;
}

function syncLabels() {
  $('phThrVal').textContent = $('phThr').value;
  $('phSmoothVal').textContent = $('phSmooth').value;
  $('phMinVal').textContent = fmt(parseFloat($('phMin').value) || 0, 1) + ' mm';
  const center = document.querySelector('input[name="phMode"]:checked').value === 'centerline';
  $('phFaceRow').hidden = center;
}

// ── 実行 ──
let timer = 0;
function schedule(immediate = false) {
  syncLabels();
  clearTimeout(timer);
  timer = setTimeout(run, immediate ? 0 : DEBOUNCE_MS);
}

async function run() {
  if (!S) return;
  const S0 = S;
  const params = readParams();
  const r = await S0.runner.run(S0.img, params);
  if (S !== S0 || !r) return;           // 閉じた / 新しい要求に置き換わった
  S0.result = r;
  drawBase();
  drawResult();
}

function setBusy(on) {
  clearTimeout(setBusy.t);
  const el = $('phSpin');
  if (!el) return;
  if (on) setBusy.t = setTimeout(() => { el.hidden = false; }, 120);
  else el.hidden = true;
}

// ── 確定 ──
function makeUnderlayData() {
  const c = drawScaled(S.drawable, UNDER_MAX);
  return c.toDataURL('image/jpeg', 0.82);
}

function placeUnderlay(x, y, w, h, locked) {
  const u = normalizeUnderlay({ dataUrl: makeUnderlayData(), x, y, w, h, opacity: 0.5, visible: true, locked });
  doc.state.underlay = u;
}

function accept() {
  if (!S || !S.result) return;
  const s = widthMm() / S.W;
  const stroke = clamp(parseFloat($('phStroke').value) || 1.2, 0.05, 20);
  const list = S.result.paths.slice().sort((a, b) => b.length - a.length)
    .map((p) => makePath({ anchors: scaleAnchors(p.anchors, s), closed: p.closed, strokeMm: stroke }));
  if (!list.length) return;
  const pd = paperDims(doc.page);
  const keep = $('phKeep').checked;
  const fw = S.W * s, fh = S.H * s;
  let ox, oy;
  if (keep) { ox = (pd.w - fw) / 2; oy = (pd.h - fh) / 2; }       // 写真の枠を用紙の中央に
  else {
    const bb = unionRects(list.map((p) => pathBBox(p)));
    ox = pd.w / 2 - (bb.minX + bb.maxX) / 2; oy = pd.h / 2 - (bb.minY + bb.maxY) / 2;
  }
  const ids = [];
  for (const p of list) { translatePath(p, ox, oy); doc.addPath(p); ids.push(p.id); }
  if (keep) placeUnderlay(ox, oy, fw, fh, true);
  autoPlaceAnnots(doc, ids);
  doc.commit();
  editor.setSel(ids);
  editor.setTool('select');
  toast(t('ph.done', { n: ids.length }));
  close();
}

function acceptUnderOnly() {
  if (!S) return;
  const pd = paperDims(doc.page);
  const w = widthMm(), h = w * S.H / S.W;
  placeUnderlay((pd.w - w) / 2, (pd.h - h) / 2, w, h, false);
  doc.commit();
  editor.requestRender();
  toast(t('ph.under.done'));
  close();
}

function close() {
  $('photoModal').classList.remove('open');
  clearTimeout(timer);
  setBusy(false);
  const s = S;
  S = null;
  if (s) { s.runner.dispose(); s.drawable.close(); }
  $('phSvg').innerHTML = '';
}

function wire() {
  if (wired) return;
  wired = true;
  const inputs = ['phThr', 'phSmooth', 'phMin', 'phWidth', 'phInvert', 'phFace'];
  for (const id of inputs) {
    const el = $(id);
    el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => schedule());
  }
  document.querySelectorAll('input[name="phMode"]').forEach((r) => r.addEventListener('change', () => schedule()));
  $('phShowBin').addEventListener('change', () => { if (S) drawBase(); });
  $('phClose').addEventListener('click', close);
  $('phCancel').addEventListener('click', close);
  $('phOk').addEventListener('click', accept);
  $('phUnderOnly').addEventListener('click', acceptUnderOnly);
  $('photoModal').addEventListener('pointerdown', (e) => { if (e.target === $('photoModal')) close(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S) close(); });
  new ResizeObserver(fitStage).observe($('phWrap'));
}

/**
 * 変換ダイアログを開く。
 * @param {File|Blob|HTMLCanvasElement} source
 * @param {{ name?: string, mode?: 'outline'|'centerline', threshold?: number, invert?: boolean }} opts
 */
export async function openPhotoDialog(source, opts = {}) {
  wire();
  if (S) close();
  let drawable;
  try { drawable = await loadDrawable(source); } catch (e) {
    toast(t('ph.error', { name: opts.name || source.name || '' }), 5000);
    return;
  }
  const work = drawScaled(drawable, WORK_MAX);
  const W = work.width, H = work.height;
  const img = work.getContext('2d').getImageData(0, 0, W, H);
  S = {
    drawable, work, img, W, H, result: null, binCanvas: null, binFor: null,
    runner: createRunner({ onBusy: setBusy }),
  };

  // 既定値: 出力幅 = 用紙の印刷可能幅 × 0.8（高さも収まるように）
  const pd = paperDims(doc.page);
  const cb = contentBox(pd, doc.page), aw = cb.maxX - cb.minX, ah = cb.maxY - cb.minY;
  const w0 = Math.max(10, Math.floor(Math.min(aw * 0.8, ah * 0.8 * W / H)));
  $('phName').textContent = opts.name || source.name || '';
  $('phWidth').value = w0;
  $('phStroke').value = 1.2;
  $('phKeep').checked = false;
  $('phShowBin').checked = false;
  $('phThr').value = opts.threshold ?? 128;
  $('phInvert').checked = !!opts.invert;
  $('phFace').value = 'standard';
  $('phSmooth').value = 5;
  $('phMin').value = 3;
  document.querySelector(`input[name="phMode"][value="${opts.mode === 'centerline' ? 'centerline' : 'outline'}"]`).checked = true;
  syncLabels();
  $('phOk').disabled = true;
  $('phInfo').textContent = '';

  $('photoModal').classList.add('open');
  fitStage();
  drawBase();
  drawResult();
  schedule(true);
}
