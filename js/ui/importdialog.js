// importdialog.js — SVG 読み込みダイアログ
//
// ファイルを解析 → 単位（dpi）・倍率・「用紙に収める」を選ばせ、プレビューと寸法(mm)を見せてから
// 用紙の中央に配置する。複数ファイルは1つずつ順にダイアログを出す。
// 単位の既定は svgimport.js の推定（mm/in/pt 指定ならそれ、px なら Illustrator=72dpi・他=96dpi）。

import { doc, paperDims } from '../model/doc.js';
import { editor } from '../editor/editor.js';
import { parseSvgText, finalizeImport, resolveMmPerUnit, layoutImported, boundsOf } from '../io/svgimport.js';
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
  return { dpi, scalePct: pct, fit: $('impFit').checked };
}

function update() {
  if (!current) return;
  const o = readOpts();
  const res = finalizeImport(current.parsed, { dpi: o.dpi, scalePct: o.scalePct });
  const bb = res.bbox, w = bb.maxX - bb.minX, h = bb.maxY - bb.minY;
  const pd = paperDims(doc.page);
  const cb = contentBox(pd, doc.page), aw = cb.maxX - cb.minX, ah = cb.maxY - cb.minY;
  let s = 1;
  if (o.fit && w > 0 && h > 0) s = Math.min(1, aw / w, ah / h);
  const fitNote = o.fit && s < 1 ? ` → ${fmt(w * s, 1)} × ${fmt(h * s, 1)} mm (${fmt(s * 100, 0)}%)` : '';
  $('impResult').innerHTML = `<b>${esc(t('imp.size'))}</b> ${fmt(w, 1)} × ${fmt(h, 1)} mm${esc(fitNote)}<br>`
    + `<span class="hint">${esc(t('imp.count', { n: res.paths.length }))}</span>`
    + (w > aw || h > ah ? `<br><span class="warn">${esc(t('imp.bigger'))}</span>` : '');
  // プレビュー
  const pad = Math.max(w, h) * 0.06 + 1;
  const thin = Math.max(w, h) / 250;
  $('impSvg').setAttribute('viewBox', `${fmt(bb.minX - pad)} ${fmt(bb.minY - pad)} ${fmt(w + pad * 2)} ${fmt(h + pad * 2)}`);
  $('impSvg').innerHTML = res.paths.map((p) =>
    `<path d="${pathToD(p)}" fill="none" stroke="${p.color}" stroke-width="${fmt(Math.max(p.strokeMm, thin))}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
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
    setupAutoLabel(parsed);
    update();
    $('importModal').classList.add('open');
  });
}

export async function importSvgFiles(files) {
  const newIds = [];
  for (const file of files) {
    let parsed;
    try { parsed = parseSvgText(await file.text()); } catch (e) { toast(t('imp.error', { name: file.name })); continue; }
    if (!parsed.paths.length) { toast(t('imp.empty', { name: file.name })); continue; }
    const r = await showDialog(file.name, parsed);
    if (!r) continue;
    layoutImported(r.res.paths, doc.page, { fit: r.fit });
    const ids = [];
    for (const p of r.res.paths) { doc.addPath(p); ids.push(p.id); }
    autoPlaceAnnots(doc, ids);
    newIds.push(...ids);
    doc.commit();
  }
  if (newIds.length) {
    editor.setSel(newIds);
    editor.setTool('select');
    toast(t('imp.done', { n: newIds.length }));
  }
}
