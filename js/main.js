// main.js — 起動処理: 画面部品の組み立て、保存データの復元、?demo の処理
//
// URL パラメータ:
//   ?demo        サンプル型紙（魚）を読み込む（自動保存は使わない・上書きしない）
//   ?demo=print  サンプルを読み込み、そのまま印刷プレビューを開く（スクリーンショット確認用）

import { doc } from './model/doc.js';
import { editor } from './editor/editor.js';
import { initOps } from './editor/ops.js';
import { selectTool } from './editor/tools/select.js';
import { directTool } from './editor/tools/direct.js';
import { penTool } from './editor/tools/pen.js';
import { textTool } from './editor/tools/text.js';
import { initChrome } from './ui/chrome.js';
import { initPanel } from './ui/panel.js';
import { initFiles } from './ui/files.js';
import { startAutosave, restoreAutosave, applyPrefsToDoc } from './io/project.js';
import { buildDemo } from './demo.js';
import { openPrintPreview } from './print/print.js';
import { applyI18n, getLang } from './i18n.js';

function boot() {
  applyI18n();
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo');

  editor.init(document.getElementById('canvas'));
  editor.registerTools({ select: selectTool, direct: directTool, pen: penTool, text: textTool });
  initOps();
  initChrome();
  initPanel();
  initFiles();

  if (demo) {
    buildDemo(doc);
  } else {
    const restored = restoreAutosave();
    if (!restored) { applyPrefsToDoc(); }
    startAutosave();
  }
  editor.setTool('select');
  editor.fitPaper();
  document.documentElement.lang = getLang();
  if (params.get('demo') === 'print') openPrintPreview(doc);

  // 開発・確認用に公開
  window.__wt = { doc, editor };
}

boot();
