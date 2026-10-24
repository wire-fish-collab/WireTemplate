// importdialog.js — SVG 読み込みダイアログ
//
// ファイルを解析 → 単位（dpi）・倍率・「用紙に収める」を選ばせ、プレビューと寸法(mm)を見せてから
// 用紙の中央に配置する。複数ファイルは1つずつ順にダイアログを出す。
// 単位の既定は svgimport.js の推定（mm/in/pt 指定ならそれ、px なら Illustrator=72dpi・他=96dpi）。
// <text> は「文字も読み込む」（既定オン）で自由テキストとして取り込む。
// WireTemplate 自身が書き出した SVG（メタデータ付き）は、このダイアログを出さず、件数だけ確認して
// 書き出し時の位置のまま復元する（svgimport.js の applyWireTemplateImport）。

import { doc, paperDims } from '../model/doc.js';
import { editor } from '../editor/editor.js';
import { parseSvgText, finalizeImport, resolveMmPerUnit, layoutImported, applyWireTemplateImport } from '../io/svgimport.js';
import { pathToD } from '../model/path.js';
import { t } from '../i18n.js';
import { esc, fmt } from '../util.js';
import { toast } from './toast.js';
import { contentBox } from '../print/safe.js';
import { autoPlaceAnnots } from '../annot/labels.js';

const $ = (id) => document.getElementById(id);
let current = null; // { parsed, resolve, name }

function readOpts() {
  const v = document.querySelector('input[name="impDpi"]:checked').value;
  const dpi = v === 'auto' ? null : +v;
  const pct = Math.max(1, Math.min(100000, parseFloat($('impPct').value) || 100));
  return { dpi, scalePct: pct, fit: $('impFit').checked, texts: $('impTexts').checked };
}

function update() {
  if (!current) return;
  const o = readOpts();
  const res = finalizeImport(current.parsed, { dpi: o.dpi, scalePct: o.scalePct, texts: o.texts });
  const bb = res.bbox, w = bb.maxX - bb.minX, h = bb.maxY - bb.minY;
  const pd = paperDims(doc.page);
  const cb = contentBox(pd, doc.page), aw = cb.maxX - cb.minX, ah = cb.maxY - cb.minY;
  let s = 1;
  if (o.fit && w > 0 && h > 0) s = Math.min(1, aw / w, ah / h);
  const fitNote = o.fit && s < 1 ? ` → ${fmt(w * s, 1)} × ${fmt(h * s, 1)} mm (${fmt(s * 100, 0)}%)` : '';
  $('impResult').innerHTML = `<b>${esc(t('imp.size'))}</b> ${fmt(w, 1)} × ${fmt(h, 1)} mm${esc(fitNote)}<br>`
    + `<span class="hint">${esc(t('imp.count', { n: res.paths.length }))}${res.texts.length ? ' / ' + esc(t('imp.countTexts', { n: res.texts.length })) : ''}</span>`
    + (w > aw || h > ah ? `<br><span class="warn">${esc(t('imp.bigger'))}</span>` : '');
  // プレビュー
  const pad = Math.max(w, h) * 0.06 + 1;
  const thin = Math.max(w, h) / 250;
  $('impSvg').setAttribute('viewBox', `${fmt(bb.minX - pad)} ${fmt(bb.minY - pad)} ${fmt(w + pad * 2)} ${fmt(h + pad * 2)}`);
  $('impSvg').innerHTML = res.paths.map((p) =>
    `<path d="${pathToD(p)}" fill="none" stroke="${p.color}" stroke-width="${fmt(Math.max(p.strokeMm, thin))}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')
    + res.texts.map((tx) => `<text x="${fmt(tx.x)}" y="${fmt(tx.y)}" font-size="${fmt(tx.size)}" fill="${tx.color}">`
      + tx.text.split('\n').map((l, i) => `<tspan x="${fmt(tx.x)}" dy="${i ? fmt(tx.size * 1.25) : 0}">${esc(l)}</tspan>`).join('') + '</text>').join('');
  current.last = { res, ...o };
}

function setupAutoLabel(parsed) {
  const a = resolveMmPerUnit(parsed.meta, null);
  let txt;
  if (a.kind === 'absolute') txt = t('imp.auto.abs');
  else txt = t('imp.auto.dpi', { dpi: a.dpi, ai: parsed.meta.illustrator ? t('imp.auto.ai') : '' });
  $('impAutoLabel').textContent = txt;
}

function close(result) {
  $('importModal').classList.remove('open');
  const c = current;
  current = null;
  if (c) c.resolve(result);
}

let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  document.querySelectorAll('input[name="impDpi"]').forEach((r) => r.addEventListener('change', update));
  $('impPct').addEventListener('input', update);
  $('impFit').addEventListener('change', update);
  $('impTexts').addEventListener('change', update);
  $('impClose').addEventListener('click', () => close(null));
  $('impCancel').addEventListener('click', () => close(null));
  $('impOk').addEventListener('click', () => { const l = current && current.last; close(l || null); });
  $('importModal').addEventListener('pointerdown', (e) => { if (e.target === $('importModal')) close(null); });
}

function showDialog(name, parsed) {
  wire();
  return new Promise((resolve) => {
    current = { parsed, resolve, name };
    $('impName').textContent = name;
    document.querySelector('input[name="impDpi"][value="auto"]').checked = true;
    $('impPct').value = 100;
    $('impFit').checked = false;
    $('impTexts').checked = true;
    $('impTextsRow').hidden = !parsed.texts.length;
    setupAutoLabel(parsed);
    update();
    $('importModal').classList.add('open');
  });
}

export async function importSvgFiles(files) {
  const newIds = [];
  let nPaths = 0, nTexts = 0, relabeled = 0;
  for (const file of files) {
    let parsed;
    try { parsed = parseSvgText(await file.text()); } catch (e) { toast(t('imp.error', { name: file.name })); continue; }
    if (parsed.wt) {
      // WireTemplate 自身の書き出し: 件数だけ確認して、書き出し時の位置のまま復元
      const pj = parsed.wt.project;
      if (!window.confirm(t('imp.wt.confirm', { name: file.name, paths: pj.paths.length, texts: pj.texts.length }))) continue;
      const r = applyWireTemplateImport(doc, pj);
      doc.commit();
      newIds.push(...r.ids); nPaths += r.paths; nTexts += r.texts; relabeled += r.relabeled;
      continue;
    }
    if (!parsed.paths.length && !parsed.texts.length) { toast(t('imp.empty', { name: file.name })); continue; }
    const r = await showDialog(file.name, parsed);
    if (!r) continue;
    layoutImported(r.res.paths, doc.page, { fit: r.fit }, r.res.texts);
    // 書き出し由来の記号は、既存のパス（や先に取り込んだパス）と重なるときだけ付け直す
    const used = new Set(doc.paths.map((p) => p.label));
    for (const p of r.res.paths) {
      if (p.label && used.has(p.label)) { p.label = ''; relabeled++; }
    }
    const ids = [];
    for (const p of r.res.paths) { doc.addPath(p); used.add(p.label); ids.push(p.id); }
    for (const tx of r.res.texts) ids.push(doc.addText({ ...tx }).id);
    autoPlaceAnnots(doc, r.res.paths.map((p) => p.id));
    newIds.push(...ids);
    nPaths += r.res.paths.length; nTexts += r.res.texts.length;
    doc.commit();
  }
  if (newIds.length) {
    editor.setSel(newIds);
    editor.setTool('select');
    const msg = nTexts ? t('imp.done.texts', { n: nPaths, m: nTexts }) : t('imp.done', { n: nPaths });
    toast(relabeled ? `${msg} / ${t('imp.relabeled', { n: relabeled })}` : msg, relabeled ? 5000 : 2600);
  }
}
