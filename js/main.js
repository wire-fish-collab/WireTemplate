// main.js — 起動処理: 画面部品の組み立て、保存データの復元、?demo の処理
//
// URL パラメータ:
//   ?demo        サンプル型紙（魚）を読み込む（自動保存は使わない・上書きしない）
//   ?demo=print  サンプルを読み込み、そのまま印刷プレビューを開く（スクリーンショット確認用）
//   ?demo=photo  生成したテスト画像（魚のシルエット・目・渦巻き）で写真変換ダイアログを開く。
//                &mode=centerline で中心線モード、&thr=100 でしきい値、&invert=1 で反転
//   ?sw / ?nosw  localhost で Service Worker を登録する / https でも登録しない（js/pwa.js）

import { doc } from './model/doc.js';
import { editor } from './editor/editor.js';
import { initOps } from './editor/ops.js';
import { selectTool } from './editor/tools/select.js';
import { directTool } from './editor/tools/direct.js';
import { penTool } from './editor/tools/pen.js';
import { textTool } from './editor/tools/text.js';
import { addAnchorTool, delAnchorTool } from './editor/tools/anchors.js';
import { endsTool } from './editor/tools/ends.js';
import { filletTool } from './editor/tools/fillet.js';
import { initChrome } from './ui/chrome.js';
import { initPanel } from './ui/panel.js';
import { initFiles } from './ui/files.js';
import { startAutosave, restoreAutosave, applyPrefsToDoc } from './io/project.js';
import { buildDemo } from './demo.js';
import { openPrintPreview } from './print/print.js';
import { openPhotoDialog } from './ui/photodialog.js';
import { makeDemoPhoto } from './demo.js';
import { applyI18n, getLang } from './i18n.js';
import { initHelp, initWelcome } from './ui/help.js';
import { initPwa } from './pwa.js';

function boot() {
  applyI18n();
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo');
  const photoDemo = params.get('demo') === 'photo';

  editor.init(document.getElementById('canvas'));
  editor.registerTools({
    select: selectTool, direct: directTool, pen: penTool, text: textTool,
    addanchor: addAnchorTool, delanchor: delAnchorTool, ends: endsTool, fillet: filletTool,
  });
  initOps();
  initChrome();
  initPanel();
  initFiles();
  initHelp();

  let restored = true;      // 初回バナーを出さない既定
  if (photoDemo) {
    doc.reset();            // 空の用紙から（自動保存は使わない）
  } else if (demo) {
    buildDemo(doc);
  } else {
    restored = restoreAutosave();
    if (!restored) { applyPrefsToDoc(); }   // 自動保存が無ければ空の A4 から
    startAutosave();
  }
  initWelcome(restored);
  editor.setTool('select');
  editor.fitPaper();
  document.documentElement.lang = getLang();
  if (params.get('demo') === 'print') openPrintPreview(doc);
  if (photoDemo) {
    openPhotoDialog(makeDemoPhoto(), {
      name: 'demo-fish.png', mode: ['outline', 'centerline'].includes(params.get('mode')) ? params.get('mode') : undefined,
      threshold: params.has('thr') ? +params.get('thr') : undefined, invert: params.get('invert') === '1',
    });
  }

  // iOS Safari のページ全体のピンチ拡大を止める（編集画面は touch-action: none で別途止めている）
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  initPwa();

  // 開発・確認用に公開
  window.__wt = { doc, editor };
}

boot();
