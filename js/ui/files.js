// files.js — ファイル操作（新規・開く・保存・SVG/写真の読み込み・書き出し・印刷）とドラッグ&ドロップ

import { doc } from '../model/doc.js';
import { editor } from '../editor/editor.js';
import { downloadProject, loadProjectFile, applyPrefsToDoc } from '../io/project.js';
import { buildSvg } from '../io/svgexport.js';
import { importSvgFiles } from './importdialog.js';
import { openPhotoDialog } from './photodialog.js';
import { openPrintPreview, closePrintPreview } from '../print/print.js';
import { safeFileName } from '../util.js';
import { saveFile } from '../io/savefile.js';
import { buildDemo } from '../demo.js';
import { toast } from './toast.js';
import { t } from '../i18n.js';

const $ = (id) => document.getElementById(id);

async function openProject(file) {
  try {
    await loadProjectFile(file);
    editor.fitPaper();
  } catch (e) { toast(t('file.badproject')); }
}

// サンプル型紙（針金の魚）を開く。編集中の内容があれば確認し、開いたら true
export function loadSample() {
  if (doc.paths.length || doc.texts.length) { if (!window.confirm(t('confirm.sample'))) return false; }
  buildDemo(doc);
  editor.fitPaper();
  return true;
}

// 保存先を選んで保存できたとき（ダウンロードとキャンセル以外）だけ知らせる
function afterSave(promise) {
  promise.then((how) => { if (how === 'picker' || how === 'shared') toast(t('file.saved')); }).catch(() => {});
}

const isPhoto = (f) => (/^image\//.test(f.type) && f.type !== 'image/svg+xml') || /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i.test(f.name);

async function handleFiles(files) {
  const list = [...files];
  const proj = list.find((f) => /\.json$/i.test(f.name));
  const svgs = list.filter((f) => /\.svg$/i.test(f.name) || f.type === 'image/svg+xml');
  const photo = list.find(isPhoto);
  if (svgs.length) await importSvgFiles(svgs);
  else if (photo) await openPhotoDialog(photo);
  else if (proj) await openProject(proj);
  else toast(t('file.unsupported'));
}

export function initFiles() {
  $('btnNew').addEventListener('click', () => {
    if (doc.paths.length || doc.texts.length) { if (!window.confirm(t('confirm.new'))) return; }
    doc.reset();
    applyPrefsToDoc();
    doc.commit();
    editor.fitPaper();
  });
  $('btnSample').addEventListener('click', () => loadSample());
  $('btnOpen').addEventListener('click', () => $('fileProject').click());
  $('fileProject').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) handleFiles([f]); });
  $('btnSave').addEventListener('click', () => afterSave(downloadProject()));
  $('btnImport').addEventListener('click', () => $('fileSvg').click());
  $('fileSvg').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) importSvgFiles(fs); });
  $('btnPhoto').addEventListener('click', () => $('filePhoto').click());
  $('filePhoto').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openPhotoDialog(f); });
  $('btnExport').addEventListener('click', () => {
    const blob = new Blob([buildSvg(doc)], { type: 'image/svg+xml' });   // 同期で作る（共有シートはユーザー操作の直後に呼ぶ必要がある）
    afterSave(saveFile(blob, safeFileName(doc.title.title) + '.svg', { mime: 'image/svg+xml', ext: '.svg', description: 'SVG' }));
  });

  // 印刷
  $('btnPrint').addEventListener('click', () => openPrintPreview(doc));
  $('printClose').addEventListener('click', closePrintPreview);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('preview-open')) closePrintPreview();
    // Ctrl/Cmd+P は編集画面ごと印刷されないよう、印刷プレビューを開く
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p' && !document.body.classList.contains('preview-open')) {
      e.preventDefault();
      openPrintPreview(doc);
    }
  });

  // ドラッグ&ドロップ
  const stage = $('stage');
  let depth = 0;
  stage.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; stage.classList.add('dragover'); });
  stage.addEventListener('dragover', (e) => e.preventDefault());
  stage.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) stage.classList.remove('dragover'); });
  stage.addEventListener('drop', (e) => {
    e.preventDefault(); depth = 0; stage.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  });
}
