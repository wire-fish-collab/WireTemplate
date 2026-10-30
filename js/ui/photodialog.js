// photodialog.js — 写真 → パス 変換ダイアログ
//
// 2つの段階で進む。
//   1/2 紙の四隅: 写真に四角形（四隅のハンドル）を重ねて表示する。初期位置は warp.js の detectPaperQuad による
//       自動検出（見つからなければ写真全体の少し内側）。指/マウスで動かして直す。「全体を使う」は補正なし
//       （写真アプリで切り抜き済みの写真向け）。出力サイズは「用紙に合わせる」（ドキュメントの用紙を、
//       四角形の縦横比に合う向きで）か、幅×高さの mm 指定。
//   2/2 線の拾い方: 四隅を rectify() で真上から見た画像に直し（1mm あたりの画素数が分かる）、その画像で
//       変換をプレビューする。設定を動かすと 150ms 待ってから js/trace の pipeline を Web Worker で実行し
//       （runner.js）、結果のパスを写真の上に（パスごとに色を変えて）重ねる。「パスにする」で1回の操作
//       （元に戻せる）として追加する。
// 「用紙に合わせる」を選んだときは補正後の画像が用紙全面（x=0, y=0 から）に当たるので、パスも下絵も紙の
// 上の実際の位置に置く。幅/高さ指定のときは従来どおり用紙の中央（下絵つきなら画像の枠を中央）に置く。
// 設定（四隅以外）は localStorage に覚える。

import { doc, paperDims, PAPERS, normalizeUnderlay } from '../model/doc.js';
import { editor } from '../editor/editor.js';
import { makePath, pathLength, pathBBox, translatePath, pathToD } from '../model/path.js';
import { scaleAnchors } from '../geom/fit.js';
import { createRunner } from '../trace/runner.js';
import { detectPaperQuad, rectify } from '../trace/warp.js';
import {
  quadAspect, choosePaperOrient, aspectDiff, isConvexQuad, isFullQuad, fullQuad,
  SETTINGS_KEY, sanitizeSettings,
} from '../trace/photoplan.js';
import { t } from '../i18n.js';
import { esc, fmt, clamp, unionRects, storageGet, storageSet } from '../util.js';
import { toast } from './toast.js';
import { contentBox } from '../print/safe.js';
import { autoPlaceAnnots } from '../annot/labels.js';

const $ = (id) => document.getElementById(id);
const SRC_MAX = 2400;      // 補正の元にする画像の長辺（px）。撮影した写真はここまで縮める
const DETECT_MAX = 800;    // 四隅の自動検出に使う縮小画像の長辺（px）
const VIEW_MAX = 1200;     // 1/2 の表示用の長辺（px）
const TRACE_MAX = 1400;    // 補正後（変換に使う）画像の長辺（px）
const MANY_PATHS = 300;
const DEBOUNCE_MS = 150;
const QUAD_INSET = 0.02;   // 紙が見つからないときの仮の四隅（写真の縁から 2%）
const ASPECT_WARN = 0.15;  // 四隅の縦横比と出力サイズの縦横比の差がこれ以上なら注意を出す
const PALETTE = ['#e8400c', '#1a73e8', '#0b9a5a', '#9b30d9', '#d19a00', '#e0218a', '#00a0b0', '#6b4f3a'];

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

function drawScaled(el, w0, h0, maxEdge) {
  const k = Math.min(1, maxEdge / Math.max(w0, h0));
  const W = Math.max(1, Math.round(w0 * k)), H = Math.max(1, Math.round(h0 * k));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';           // 透明部分は白として扱う
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(el, 0, 0, W, H);
  return c;
}

const imageData = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height);
const numOf = (id, d) => { const v = parseFloat($(id).value); return isFinite(v) ? v : d; };

// ── 保存する設定（四隅は保存しない） ──
function collectSettings() {
  const prev = S.settings;
  return sanitizeSettings({
    mode: document.querySelector('input[name="phMode"]:checked').value,
    outSel: document.querySelector('input[name="phOut"]:checked').value,
    flat: $('phFlat').checked, off: +$('phOff').value, thr: +$('phThr').value,
    invert: $('phInvert').checked, face: $('phFace').value === 'face',
    smooth: +$('phSmooth').value, minMm: numOf('phMin', prev.minMm), strokeMm: numOf('phStroke', prev.strokeMm),
    euler: $('phEuler').checked, gapMm: numOf('phGap', prev.gapMm),
    // 全体を使う（補正なし）のあいだの「紙の端を無視」は 0 にしているので、保存値は変えない
    borderMm: S.rectFull ? prev.borderMm : numOf('phBorder', prev.borderMm),
    keep: $('phKeep').checked,
  });
}
function saveSettings() {
  if (!S) return;
  S.settings = collectSettings();
  storageSet(SETTINGS_KEY, JSON.stringify(S.settings));
}
function applySettings(st) {
  document.querySelector(`input[name="phMode"][value="${st.mode}"]`).checked = true;
  document.querySelector(`input[name="phOut"][value="${st.outSel}"]`).checked = true;
  $('phFlat').checked = st.flat; $('phOff').value = st.off; $('phThr').value = st.thr;
  $('phInvert').checked = st.invert; $('phFace').value = st.face ? 'face' : 'standard';
  $('phSmooth').value = st.smooth; $('phMin').value = st.minMm; $('phStroke').value = st.strokeMm;
  $('phEuler').checked = st.euler; $('phGap').value = st.gapMm; $('phBorder').value = st.borderMm;
  $('phKeep').checked = st.keep;
}

// ── 表示 ──
function setStep(n) {
  S.step = n;
  $('photoModal').dataset.step = String(n);
  $('phStep1').hidden = n !== 1;
  $('phStep2').hidden = n !== 2;
  fitStage();
}

function fitStage() {
  if (!S) return;
  const wrap = $('phWrap'), st = $('phStage');
  const w = S.step === 1 ? S.srcW : S.W, h = S.step === 1 ? S.srcH : S.H;
  const m = S.step === 1 ? 36 : 12;   // 1/2 は四隅のハンドル（半径 28px）がはみ出すぶん余白を広く
  const aw = Math.max(40, wrap.clientWidth - m * 2), ah = Math.max(40, wrap.clientHeight - m * 2);
  const k = Math.min(aw / w, ah / h);
  st.style.width = Math.round(w * k) + 'px';
  st.style.height = Math.round(h * k) + 'px';
}

function setBusy(on) {
  clearTimeout(setBusy.t);
  const el = $('phSpin');
  if (!el) return;
  if (on) setBusy.t = setTimeout(() => { el.hidden = false; }, 120);
  else el.hidden = true;
}

// ═══ 1/2 紙の四隅 ═══
function paperBase() {
  const [w, h] = PAPERS[doc.page.size] || PAPERS.A4;
  return { w, h };
}

// 幅の初期値（用紙の印刷可能範囲の 8 割に収まる大きさ）
function defaultWidth(aspect) {
  const cb = contentBox(paperDims(doc.page), doc.page), aw = cb.maxX - cb.minX, ah = cb.maxY - cb.minY;
  return Math.max(10, Math.floor(Math.min(aw * 0.8, ah * 0.8 * aspect)));
}

function isFull() { return isFullQuad(S.quad, S.srcW, S.srcH, 1); }

// 出力サイズの計画: { paperFit, orient, mmW, mmH, full, aspect }
function outputPlan() {
  const full = isFull();
  const aspect = quadAspect(S.quad);
  const sel = document.querySelector('input[name="phOut"]:checked').value;
  if (sel === 'paper') {
    const pb = paperBase();
    const o = choosePaperOrient(aspect, pb.w, pb.h);
    return { paperFit: true, orient: o.orient, mmW: o.w, mmH: o.h, full, aspect };
  }
  const mmW = clamp(numOf('phOutW', 100), 10, 3000);
  const mmH = full ? mmW * S.srcH / S.srcW : clamp(numOf('phOutH', 100), 10, 3000);
  return { paperFit: false, orient: null, mmW, mmH, full, aspect };
}

// 「幅と高さを指定」の初期値を入れる
function prefillCustom() {
  const full = isFull();
  if (full) {
    $('phOutW').value = defaultWidth(S.srcW / S.srcH);
  } else {
    const pb = paperBase(), o = choosePaperOrient(quadAspect(S.quad), pb.w, pb.h);
    $('phOutW').value = o.w; $('phOutH').value = o.h;
  }
}

function updateQuadView() {
  const { srcW: W, srcH: H, quad } = S;
  $('phQuadPoly').setAttribute('points', quad.map((p) => `${(p[0] / W * 100).toFixed(3)},${(p[1] / H * 100).toFixed(3)}`).join(' '));
  document.querySelectorAll('.ph-handle').forEach((el) => {
    const p = quad[+el.dataset.i];
    el.style.left = (p[0] / W * 100) + '%';
    el.style.top = (p[1] / H * 100) + '%';
  });
  S.quadOk = isConvexQuad(quad, 0.01 * W * H);
  updateOutputUi();
}

function updateOutputUi() {
  const plan = outputPlan();
  const custom = !plan.paperFit;
  $('phOutCustom').hidden = !custom;
  if (custom) {
    $('phOutH').disabled = plan.full;
    if (plan.full) $('phOutH').value = fmt(plan.mmW * S.srcH / S.srcW, 1);
  }
  // 用紙の表示（向きは四角形の縦横比で決まる）
  const pb = paperBase();
  const o = choosePaperOrient(plan.aspect, pb.w, pb.h);
  $('phOutPaperLbl').textContent = t('ph.out.paper', {
    size: doc.page.size, orient: o.orient === 'portrait' ? t('ph.orient.portrait') : t('ph.orient.landscape'), w: fmt(o.w, 1), h: fmt(o.h, 1),
  });
  // 縦横比のずれと、四隅の不正
  let msg = '';
  if (!S.quadOk) msg = t('ph.quad.bad');
  else if (!plan.full && aspectDiff(plan.aspect, plan.mmW / plan.mmH) > ASPECT_WARN) msg = t('ph.out.warn');
  $('phOutWarn').hidden = !msg;
  $('phOutWarn').textContent = msg;
  $('phQuadHint').textContent = S.notFound ? t('ph.quad.notfound') : t('ph.quad.hint');
  $('phNext').disabled = !S.quadOk;
}

function drawStep1() {
  const c = $('phCanvas');
  c.width = S.view.width; c.height = S.view.height;
  c.getContext('2d').drawImage(S.view, 0, 0);
  updateQuadView();
}

function autoDetect() {
  const q = detectPaperQuad(S.det);
  if (q) {
    const kx = S.srcW / S.det.width, ky = S.srcH / S.det.height;
    S.quad = q.map((p) => [p[0] * kx, p[1] * ky]);
    S.notFound = false;
  } else {
    S.quad = fullQuad(S.srcW, S.srcH, QUAD_INSET);
    S.notFound = true;
  }
  updateQuadView();
}

function useWhole() {
  S.quad = fullQuad(S.srcW, S.srcH, 0);
  S.notFound = false;
  // 写真の縦横比が用紙（縦・横どちらか）と違うなら、用紙に合わせると伸びるので幅指定にする
  const pb = paperBase(), asp = S.srcW / S.srcH;
  const o = choosePaperOrient(asp, pb.w, pb.h);
  if (aspectDiff(asp, o.w / o.h) > 0.08) {
    document.querySelector('input[name="phOut"][value="custom"]').checked = true;
    prefillCustom();
  }
  updateQuadView();
  saveSettings();
}

// 四隅ハンドルのドラッグ（Pointer Events。マウス・タッチ・ペン共通）
function wireHandles() {
  let drag = null;
  document.querySelectorAll('.ph-handle').forEach((el) => {
    const i = +el.dataset.i;
    const toSrc = (e) => {
      const r = $('phStage').getBoundingClientRect();
      return [(e.clientX - r.left) / r.width * S.srcW, (e.clientY - r.top) / r.height * S.srcH];
    };
    el.addEventListener('pointerdown', (e) => {
      if (!S || S.step !== 1) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* 取れなくても、そのまま動かせる */ }
      const p = toSrc(e);
      drag = { id: e.pointerId, dx: S.quad[i][0] - p[0], dy: S.quad[i][1] - p[1] };   // 掴んだ位置のずれを保つ
      el.classList.add('drag');
    });
    el.addEventListener('pointermove', (e) => {
      if (!S || !drag || drag.id !== e.pointerId) return;
      e.preventDefault();
      const p = toSrc(e);
      S.quad[i] = [clamp(p[0] + drag.dx, 0, S.srcW), clamp(p[1] + drag.dy, 0, S.srcH)];
      S.notFound = false;
      updateQuadView();
    });
    const end = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      drag = null;
      el.classList.remove('drag');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  });
}

// ═══ 2/2 線の拾い方 ═══
async function goStep2() {
  if (!S || !S.quadOk) return;
  const plan = outputPlan();
  setBusy(true);
  await new Promise((res) => setTimeout(res, 30));   // ボタンの表示を更新してから重い処理へ
  if (!S) return;
  const full = plan.full;
  const key = JSON.stringify([S.quad.map((p) => p.map((v) => Math.round(v * 10))), plan.mmW, plan.mmH, full]);
  if (S.rectKey !== key) {
    const r = rectify(S.src, full ? null : S.quad, plan.mmW, plan.mmH, TRACE_MAX);
    const work = document.createElement('canvas');
    work.width = r.img.width; work.height = r.img.height;
    work.getContext('2d').putImageData(new ImageData(r.img.data, r.img.width, r.img.height), 0, 0);
    S.img = r.img; S.work = work; S.W = r.img.width; S.H = r.img.height;
    S.rectKey = key; S.result = null; S.binCanvas = null; S.binFor = null;
  }
  setBusy(false);
  S.paperFit = plan.paperFit;
  S.orient = plan.orient;
  S.mmW = plan.mmW;
  $('phWidth').value = fmt(plan.mmW, 1);
  $('phWidthRow').hidden = S.paperFit;
  // 紙の端を無視: 補正したときは設定値（既定 3mm）、補正なし（全体を使う）のときは 0
  if (S.rectFull !== full) { S.rectFull = full; $('phBorder').value = full ? 0 : S.settings.borderMm; }
  setStep(2);
  $('phOk').disabled = true;
  $('phInfo').textContent = '';
  drawBase();
  drawResult();
  schedule(true);
}

function backToStep1() {
  if (!S) return;
  clearTimeout(timer);
  setBusy(false);
  setStep(1);
  drawStep1();
}

const mmW = () => clamp(numOf('phWidth', S.mmW), 10, 3000);
const pxPerMm = () => S.W / S.mmW;

function readParams() {
  const mode = document.querySelector('input[name="phMode"]:checked').value;
  const center = mode === 'centerline';
  const face = !center && $('phFace').value === 'face';
  const flat = $('phFlat').checked && !face;
  const ppm = pxPerMm();
  return {
    mode,
    invert: $('phInvert').checked,
    face,
    smooth: +$('phSmooth').value,
    minLenPx: Math.max(0, numOf('phMin', 0)) * ppm + 2,
    // 照明ムラの補正: 背景で割る + しきい値の自動決定（スライダーは調整量）+ ヒステリシス
    flatten: flat, autoThr: flat, hyst: flat,
    thrOffset: +$('phOff').value,
    threshold: +$('phThr').value,
    ignoreBorderPx: Math.max(0, numOf('phBorder', 0)) * ppm,
    junction: true,
    euler: center && $('phEuler').checked,
    gapPx: center ? Math.max(0, numOf('phGap', 0)) * ppm : null,
  };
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
    // パスごとに色を変えて、どこで分かれているかが見えるようにする
    r.paths.forEach((p, i) => {
      h += `<path d="${pathToD({ anchors: p.anchors, closed: p.closed }, 2)}" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
    });
  }
  svg.innerHTML = h;
  // 情報
  const s = S.mmW / S.W;
  const n = r ? ((r.info && r.info.count) ?? r.paths.length) : 0;
  let total = 0;
  if (r) for (const p of r.paths) total += pathLength(makePath({ anchors: p.anchors, closed: p.closed })) * s;
  let html = `<span>${esc(t('ph.info', { n, len: Math.round(total), w: fmt(S.W * s, 1), h: fmt(S.H * s, 1) }))}</span>`;
  if (r && n > MANY_PATHS) html += `<br><span class="warn">${esc(t('ph.warn.many', { n }))}</span>`;
  if (r && n === 0) html += `<br><span class="warn">${esc(t('ph.warn.none'))}</span>`;
  $('phInfo').innerHTML = html;
  $('phOk').disabled = !r || n === 0;
}

function syncLabels() {
  const center = document.querySelector('input[name="phMode"]:checked').value === 'centerline';
  const face = !center && $('phFace').value === 'face';
  const flat = $('phFlat').checked && !face;
  const off = +$('phOff').value;
  $('phThrVal').textContent = $('phThr').value;
  $('phOffVal').textContent = (off > 0 ? '+' : '') + off;
  $('phSmoothVal').textContent = $('phSmooth').value;
  $('phMinVal').textContent = fmt(numOf('phMin', 0), 1) + ' mm';
  $('phGapVal').textContent = fmt(numOf('phGap', 0), 1) + ' mm';
  $('phBorderVal').textContent = fmt(numOf('phBorder', 0), 1) + ' mm';
  $('phFaceRow').hidden = center;
  $('phEulerRow').hidden = !center;
  $('phGapRow').hidden = !center;
  $('phFlat').disabled = face;            // 似顔絵モードでは照明ムラ補正は効かない
  $('phOffRow').hidden = !flat;
  $('phThrRow').hidden = flat;
}

// ── 実行 ──
let timer = 0;
function schedule(immediate = false) {
  syncLabels();
  saveSettings();
  clearTimeout(timer);
  timer = setTimeout(run, immediate ? 0 : DEBOUNCE_MS);
}

async function run() {
  if (!S || S.step !== 2) return;
  const S0 = S;
  const params = readParams();
  const r = await S0.runner.run(S0.img, params);
  if (S !== S0 || S0.step !== 2 || !r) return;           // 閉じた / 戻った / 新しい要求に置き換わった
  S0.result = r;
  drawBase();
  drawResult();
}

// ── 確定 ──
function placeUnderlay(x, y, w, h, locked) {
  // 補正後の画像を、パスと同じ長方形に置く
  const u = normalizeUnderlay({ dataUrl: S.work.toDataURL('image/jpeg', 0.82), x, y, w, h, opacity: 0.5, visible: true, locked });
  doc.state.underlay = u;
}

// 画像の枠（mm）の左上。用紙に合わせたときは用紙の左上、それ以外は用紙の中央
function frameOrigin(pd, fw, fh) {
  return S.paperFit ? [0, 0] : [(pd.w - fw) / 2, (pd.h - fh) / 2];
}

// 用紙に合わせた向きが書類の向きと違い、まだ何も描いていないなら、書類の向きを合わせる
function matchOrient() {
  if (S.paperFit && S.orient && doc.page.orient !== S.orient && !doc.paths.length && !doc.texts.length) {
    doc.page.orient = S.orient;
  }
}

function accept() {
  if (!S || !S.result) return;
  saveSettings();
  S.mmW = mmW();
  const s = S.mmW / S.W;
  const stroke = clamp(numOf('phStroke', 1.2), 0.05, 20);
  const list = S.result.paths.slice().sort((a, b) => b.length - a.length)
    .map((p) => makePath({ anchors: scaleAnchors(p.anchors, s), closed: p.closed, strokeMm: stroke }));
  if (!list.length) return;
  matchOrient();
  const pd = paperDims(doc.page);
  const keep = $('phKeep').checked;
  const fw = S.W * s, fh = S.H * s;
  let ox, oy;
  if (S.paperFit || keep) [ox, oy] = frameOrigin(pd, fw, fh);       // 画像の枠を基準に（用紙に合わせたときは用紙そのもの）
  else {
    const bb = unionRects(list.map((p) => pathBBox(p)));
    ox = pd.w / 2 - (bb.minX + bb.maxX) / 2; oy = pd.h / 2 - (bb.minY + bb.maxY) / 2;
  }
  const ids = [];
  for (const p of list) { translatePath(p, ox, oy); doc.addPath(p); ids.push(p.id); }
  if (keep) placeUnderlay(...frameOrigin(pd, fw, fh), fw, fh, true);
  autoPlaceAnnots(doc, ids);
  doc.commit();
  editor.setSel(ids);
  editor.setTool('select');
  toast(t('ph.done', { n: ids.length }));
  close();
}

function acceptUnderOnly() {
  if (!S) return;
  saveSettings();
  S.mmW = mmW();
  matchOrient();
  const pd = paperDims(doc.page);
  const fw = S.mmW, fh = S.mmW * S.H / S.W;
  placeUnderlay(...frameOrigin(pd, fw, fh), fw, fh, false);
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
  if (s) s.runner.dispose();
  $('phSvg').innerHTML = '';
}

function wire() {
  if (wired) return;
  wired = true;
  const inputs = ['phThr', 'phOff', 'phSmooth', 'phMin', 'phInvert', 'phFace', 'phFlat', 'phEuler', 'phGap', 'phBorder'];
  for (const id of inputs) {
    const el = $(id);
    el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => schedule());
  }
  // 幅（幅指定のときだけ表示）: 変換結果は同じで、mm への換算だけが変わる
  $('phWidth').addEventListener('input', () => {
    if (!S || S.step !== 2) return;
    S.mmW = mmW();
    schedule();
  });
  for (const id of ['phStroke', 'phKeep']) $(id).addEventListener('change', () => saveSettings());
  document.querySelectorAll('input[name="phMode"]').forEach((r) => r.addEventListener('change', () => schedule()));
  $('phShowBin').addEventListener('change', () => { if (S && S.step === 2) drawBase(); });

  // 1/2
  document.querySelectorAll('input[name="phOut"]').forEach((r) => r.addEventListener('change', () => {
    if (!S) return;
    if (r.value === 'custom' && r.checked) prefillCustom();
    updateOutputUi();
    saveSettings();
  }));
  $('phOutW').addEventListener('input', () => { if (S) updateOutputUi(); });
  $('phOutH').addEventListener('input', () => { if (S) updateOutputUi(); });
  $('phAuto').addEventListener('click', () => { if (S) autoDetect(); });
  $('phFull').addEventListener('click', () => { if (S) useWhole(); });
  $('phNext').addEventListener('click', goStep2);
  $('phBack').addEventListener('click', backToStep1);
  wireHandles();

  $('phClose').addEventListener('click', close);
  $('phCancel').addEventListener('click', close);
  $('phCancel1').addEventListener('click', close);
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
 *   threshold を渡したときは照明ムラ補正を切り、その絶対しきい値を使う（確認用）
 */
export async function openPhotoDialog(source, opts = {}) {
  wire();
  if (S) close();
  let drawable;
  try { drawable = await loadDrawable(source); } catch (e) {
    toast(t('ph.error', { name: opts.name || source.name || '' }), 5000);
    return;
  }
  // 補正の元画像（長辺 2400px まで）、検出用（800px）、表示用（1200px）
  const srcC = drawScaled(drawable.el, drawable.w, drawable.h, SRC_MAX);
  drawable.close();
  const src = imageData(srcC);
  const det = imageData(drawScaled(srcC, srcC.width, srcC.height, DETECT_MAX));
  const view = drawScaled(srcC, srcC.width, srcC.height, VIEW_MAX);
  const st = sanitizeSettings(storageGet(SETTINGS_KEY));
  if (opts.mode) st.mode = opts.mode === 'outline' ? 'outline' : 'centerline';
  if (opts.threshold != null) { st.flat = false; st.thr = clamp(Math.round(opts.threshold), 0, 255); }
  if (opts.invert) st.invert = true;
  S = {
    src, det, view, srcW: src.width, srcH: src.height, step: 1, settings: st,
    quad: fullQuad(src.width, src.height, QUAD_INSET), quadOk: true, notFound: false,
    img: null, work: null, W: 0, H: 0, mmW: 100, paperFit: false, orient: null, rectKey: null, rectFull: null,
    result: null, binCanvas: null, binFor: null,
    runner: createRunner({ onBusy: setBusy }),
  };

  $('phName').textContent = opts.name || source.name || '';
  applySettings(st);
  $('phShowBin').checked = false;
  if (st.outSel === 'custom') prefillCustom();
  syncLabels();
  $('phOk').disabled = true;
  $('phInfo').textContent = '';

  $('photoModal').classList.add('open');
  setStep(1);
  autoDetect();
  drawStep1();
}
