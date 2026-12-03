// panel.js — 右の（スマホでは下の）プロパティパネル
//
// 入力欄は index.html に静的に置き、ここでは「値の反映（refresh）」と「入力 → doc への書き込み」だけを行う。
// 入力中は 'input' イベントで即時に画面へ反映（doc.notify('change')）し、'change'（確定）で commit する。
// refresh 中でも、いま打鍵中の欄は上書きしない（カーソルが飛ぶのを防ぐ）。

import { doc, PAPER_IDS, paperDims, fitUnderlay } from '../model/doc.js';
import { editor } from '../editor/editor.js';
import * as ops from '../editor/ops.js';
import { openPopMenu } from './popmenu.js';
import { gaugeText, wireLength, summaryData } from '../annot/labels.js';
import { wrapTurnLength } from '../geom/gauge.js';
import { savePrefs } from '../io/project.js';
import { t, applyI18n } from '../i18n.js';
import { esc, fmt, clamp } from '../util.js';
import { textState } from '../editor/tools/text.js';
import { MIN_MARGIN } from '../print/safe.js';

const $ = (id) => document.getElementById(id);

function setVal(el, v) {
  if (document.activeElement === el) return;
  if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
}

// 入力欄を doc に結びつける。get は書き込み関数（値, イベント）
function bindInput(id, onInput, { commit = true } = {}) {
  const el = $(id);
  const isCheck = el.type === 'checkbox' || el.tagName === 'SELECT';
  const ev = isCheck ? 'change' : 'input';
  el.addEventListener(ev, () => {
    onInput(el.type === 'checkbox' ? el.checked : el.value, el);
    if (isCheck) { if (commit) doc.commit(); else doc.notify('change'); } else doc.notify('change');
  });
  if (!isCheck) el.addEventListener('change', () => { if (commit) doc.commit(); });
}

export function initPanel() {
  // 用紙サイズの選択肢
  const sizeSel = $('inPaper');
  sizeSel.innerHTML = PAPER_IDS.map((id) => `<option value="${id}">${id}</option>`).join('');

  // ── 選択中のパス ──
  const selPaths = () => editor.selPaths();
  bindInput('inLabel', (v) => { const ps = selPaths(); if (ps.length === 1) ps[0].label = v; });
  bindInput('inStroke', (v) => {
    const n = parseFloat(v);
    if (n > 0) for (const p of selPaths()) p.strokeMm = Math.min(n, 20);
  });
  bindInput('inColor', (v) => { for (const p of selPaths()) p.color = v; });

  // ── 選択中のテキスト ──
  bindInput('inTextBody', (v) => { for (const x of editor.selTexts()) x.text = v; });
  bindInput('inTextSize', (v) => {
    const n = parseFloat(v);
    if (n > 0) { for (const x of editor.selTexts()) x.size = Math.min(n, 200); textState.size = n; }
  });
  bindInput('inTextColor', (v) => { for (const x of editor.selTexts()) x.color = v; });

  // ── 用紙 ──
  bindInput('inPaper', (v) => { doc.page.size = v; });
  bindInput('inOrient', (v) => { doc.page.orient = v; });
  bindInput('inMargin', (v) => { const n = parseFloat(v); if (n >= 0 && n < 100) doc.page.margin = Math.max(MIN_MARGIN, n); });
  $('inMargin').addEventListener('change', () => { $('inMargin').value = doc.page.margin; });   // 下限に丸めた値を表示に戻す

  // ── 注記・印刷の設定 ──
  // 注意: undo で state ごと入れ替わるので、設定は毎回 doc.settings を参照する
  bindInput('inShowLen', (v) => { doc.settings.showLength = v; });
  bindInput('inShowGauge', (v) => { doc.settings.showGauge = v; });
  bindInput('inGauge', (v) => { doc.settings.gaugeSystem = v; });
  bindInput('inAllow', (v) => { const n = parseFloat(v); doc.settings.allowance = isFinite(n) ? n : 0; });
  bindInput('inAnnotSize', (v) => { const n = parseFloat(v); if (n >= 1 && n <= 20) doc.settings.annotSize = n; });
  bindInput('inGray', (v) => { doc.settings.printGray = v; });
  bindInput('inShowSummary', (v) => { doc.settings.showSummary = v; });

  // ── 下絵（写真）──
  bindInput('inUnderOpacity', (v) => { const u = doc.underlay; if (u) u.opacity = clamp(parseFloat(v) / 100 || 0.5, 0.05, 1); });
  bindInput('inUnderVisible', (v) => { const u = doc.underlay; if (u) u.visible = v; });
  bindInput('inUnderUnlock', (v) => { const u = doc.underlay; if (u) u.locked = !v; });
  bindInput('inUnderW', (v) => {
    const u = doc.underlay, n = parseFloat(v);
    if (!u || !(n >= 5 && n <= 3000)) return;
    const cx = u.x + u.w / 2, cy = u.y + u.h / 2, k = n / u.w;   // 縦横比を保ち、中心を動かさない
    u.w = n; u.h *= k; u.x = cx - u.w / 2; u.y = cy - u.h / 2;
  });
  $('btnUnderRemove').addEventListener('click', () => { doc.state.underlay = null; doc.commit(); });
  // 用紙に合わせる: 縦横比が用紙と近ければ用紙全面（原寸）、違えば比を保って収まる最大に中央置き。Undo 1 ステップ
  $('btnUnderFit').addEventListener('click', () => {
    const u = doc.underlay;
    if (!u) return;
    Object.assign(u, fitUnderlay(u, paperDims(doc.page)));
    doc.commit();
  });
  // 線を細く表示（編集画面だけの端末設定。プロジェクトには保存しない）
  $('inUnderThin').addEventListener('change', (e) => editor.setThinPref(e.target.checked));

  // ── 配置: 「横に揃える」「縦に揃える」のポップアップ。必要な選択数に足りない項目は灰色にして理由を添える ──
  const alignItems = (defs) => {
    const n = editor.sel.size;
    return defs.map(([label, need, fn]) => ({
      label, action: fn, disabled: n < need, reason: n < need ? (need === 2 ? t('place.need2') : t('place.need3')) : '',
    }));
  };
  $('btnAlignH').addEventListener('click', (e) => openPopMenu(e.currentTarget, alignItems([
    [t('act.alignL'), 2, () => ops.align('left')],
    [t('act.alignHC'), 2, () => ops.align('hcenter')],
    [t('act.alignR'), 2, () => ops.align('right')],
    [t('act.distH'), 3, () => ops.distribute('x')],
  ])));
  $('btnAlignV').addEventListener('click', (e) => openPopMenu(e.currentTarget, alignItems([
    [t('act.alignT'), 2, () => ops.align('top')],
    [t('act.alignVC'), 2, () => ops.align('vcenter')],
    [t('act.alignB'), 2, () => ops.align('bottom')],
    [t('act.distV'), 3, () => ops.distribute('y')],
  ])));

  // ── タイトルブロック ──
  bindInput('inTitle', (v) => { doc.title.title = v; });
  bindInput('inAuthor', (v) => { doc.title.author = v; savePrefs({ author: v }); });
  bindInput('inUrl', (v) => { doc.title.url = v; savePrefs({ url: v }); });
  bindInput('inDesc', (v) => { doc.title.desc = v; });
  $('btnTitleReset').addEventListener('click', () => { doc.title.x = null; doc.title.y = null; doc.summary.x = null; doc.summary.y = null; doc.commit(); });

  // ボトムシート（狭い画面）
  const panel = $('panel');
  const handle = $('sheetHandle');
  handle.addEventListener('click', () => {
    panel.classList.toggle('collapsed');
    handle.setAttribute('aria-expanded', String(!panel.classList.contains('collapsed')));
  });
  if (window.matchMedia('(max-width: 700px)').matches) panel.classList.add('collapsed');

  // テキストを作った/選んだら入力欄へフォーカス（シートも開く）
  editor.on((what) => {
    if (what === 'focus-text') {
      panel.classList.remove('collapsed');
      setTimeout(() => { const el = $('inTextBody'); el.focus(); el.select(); }, 30);
    }
  });

  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; refresh(); }); };
  editor.on((what) => { if (['doc', 'doc-live', 'sel', 'lang', 'tool'].includes(what)) schedule(); });
  schedule();
}

function sameOrBlank(vals) {
  return vals.every((v) => v === vals[0]) ? vals[0] : '';
}

export function refresh() {
  const ps = editor.selPaths(), xs = editor.selTexts();
  $('selNone').hidden = ps.length + xs.length > 0;
  $('selPath').hidden = ps.length === 0;
  $('selText').hidden = xs.length === 0;

  if (ps.length) {
    setVal($('inLabel'), ps.length === 1 ? ps[0].label : '');
    $('inLabel').disabled = ps.length !== 1;
    setVal($('inStroke'), sameOrBlank(ps.map((p) => p.strokeMm)));
    setVal($('inColor'), ps[0].color);
    const total = ps.reduce((s, p) => s + wireLength(p, doc.settings), 0);
    $('outLen').textContent = ps.length === 1
      ? t('sel.len1', { v: total, g: gaugeText(ps[0].strokeMm, doc.settings) })
      : t('sel.lenN', { n: ps.length, v: total });
    $('outWrap').hidden = ps.length !== 1;
    if (ps.length === 1) {
      const d = ps[0].strokeMm;
      $('outWrap').textContent = t('sel.wrap', { a: wrapTurnLength(d).toFixed(1), b: (2 * wrapTurnLength(d)).toFixed(1) });
    }
    $('outAnchors').textContent = ps.length === 1
      ? t('sel.anchors', { n: ps[0].anchors.length, c: t(ps[0].closed ? 'sel.closed' : 'sel.open') }) : '';
  }
  if (xs.length) {
    setVal($('inTextBody'), xs.length === 1 ? xs[0].text : '');
    setVal($('inTextSize'), sameOrBlank(xs.map((x) => x.size)));
    setVal($('inTextColor'), xs[0].color);
  }
  const un = doc.underlay;
  $('underSec').hidden = !un;
  if (un) {
    setVal($('inUnderOpacity'), Math.round(un.opacity * 100));
    setVal($('inUnderVisible'), un.visible); setVal($('inUnderUnlock'), !un.locked);
    setVal($('inUnderW'), Math.round(un.w * 10) / 10);
    setVal($('inUnderThin'), editor.thinPref);
  }
  const pg = doc.page, st = doc.settings;
  setVal($('inPaper'), pg.size); setVal($('inOrient'), pg.orient); setVal($('inMargin'), pg.margin);
  setVal($('inShowLen'), st.showLength); setVal($('inShowGauge'), st.showGauge);
  setVal($('inGauge'), st.gaugeSystem); setVal($('inAllow'), st.allowance);
  setVal($('inAnnotSize'), st.annotSize); setVal($('inGray'), st.printGray);
  setVal($('inShowSummary'), st.showSummary);
  setVal($('inTitle'), doc.title.title); setVal($('inAuthor'), doc.title.author);
  setVal($('inUrl'), doc.title.url); setVal($('inDesc'), doc.title.desc);

  // 一覧表
  const box = $('summaryBox');
  if (!doc.paths.length) { box.innerHTML = `<p class="hint">${esc(t('sum.empty'))}</p>`; return; }
  const { rows, totals, totalLength } = summaryData(doc);
  let h = `<table class="sumtable"><thead><tr><th>${esc(t('sum.col.label'))}</th><th class="num">${esc(t('sum.col.len'))}</th><th>${esc(t('sum.col.gauge'))}</th></tr></thead><tbody>`;
  for (const r of rows) {
    h += `<tr data-id="${esc(r.id)}" class="${editor.sel.has(r.id) ? 'sel' : ''}"><td><b>${esc(r.label)}</b></td><td class="num">${r.length}</td><td>${esc(r.gauge)}</td></tr>`;
  }
  h += `</tbody><tfoot><tr><td>${esc(t('sum.total'))}</td><td class="num">${totalLength}</td><td></td></tr>`;
  for (const g of totals) {
    const name = g.name || t('annot.dia', { v: fmt(g.dia, 2) });
    h += `<tr><td colspan="3" class="grp">${esc(t('sum.group', { name, n: g.count, v: g.length }))}</td></tr>`;
  }
  h += '</tfoot></table>';
  box.innerHTML = h;
  box.querySelectorAll('tbody tr').forEach((tr) => tr.addEventListener('click', () => editor.setSel([tr.dataset.id])));
}
