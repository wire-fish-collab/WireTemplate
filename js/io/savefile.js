// savefile.js — ファイルの保存先を選べる保存ヘルパー（プロジェクト JSON・SVG 書き出しなど、すべての書き出しで共用）
//
// 優先順:
//   1) window.showSaveFilePicker がある（Chrome / Edge のデスクトップ）→ 保存ダイアログで場所と名前を選ぶ
//   2) navigator.canShare({files}) が true で、タッチ端末（iPhone / iPad / Android）→ navigator.share で
//      共有シートを開く。iPhone では「ファイルに保存」で保存先のフォルダを選べる
//   3) それ以外 → 従来どおり <a download> でダウンロード（保存先はブラウザの設定）
// ・キャンセル（AbortError）は何も言わず 'cancelled' を返す。選択ダイアログ/共有が他のエラーで失敗したら
//   ダウンロードにフォールバックする。
// ・showSaveFilePicker と navigator.share は「ユーザー操作の直後」でないと呼べないので、この関数は
//   最初の await より前に選択/共有を呼び出す。呼び出し側も Blob は同期で作ってから渡すこと（長い処理を挟まない）。
// ・env（テスト用）: { showSaveFilePicker, navigator, download } を差し替えられる。
// 返り値(Promise): 'picker' | 'shared' | 'downloaded' | 'cancelled'

import { downloadBlob } from '../util.js';
import { isIOSDevice } from '../print/safe.js';

// タッチ端末（スマホ・タブレット）か。デスクトップの Safari にも share はあるが、そちらはダウンロードに任せる
export function isTouchDevice(nav) {
  if (!nav) return false;
  const ua = nav.userAgent || '';
  return isIOSDevice(ua, nav.maxTouchPoints || 0) || /Android|Mobile/i.test(ua);
}

const isAbort = (e) => !!e && (e.name === 'AbortError' || e.code === 20);

// opts: { mime, ext（例 '.json'）, description（保存ダイアログの種類名）, title（共有シートの題）, env }
export async function saveFile(blob, filename, opts = {}) {
  const env = opts.env || {};
  const nav = env.navigator !== undefined ? env.navigator : (typeof navigator !== 'undefined' ? navigator : null);
  const picker = env.showSaveFilePicker !== undefined ? env.showSaveFilePicker : (typeof window !== 'undefined' ? window.showSaveFilePicker : null);
  const download = env.download || downloadBlob;
  const mime = opts.mime || blob.type || 'application/octet-stream';
  const ext = opts.ext || (filename.includes('.') ? filename.slice(filename.lastIndexOf('.')) : '');

  if (typeof picker === 'function') {
    try {
      const h = await picker.call(typeof window !== 'undefined' ? window : undefined, {
        suggestedName: filename,
        types: [{ description: opts.description || filename, accept: { [mime]: [ext] } }],
      });
      const w = await h.createWritable();
      await w.write(blob);
      await w.close();
      return 'picker';
    } catch (e) {
      if (isAbort(e)) return 'cancelled';
      download(blob, filename);
      return 'downloaded';
    }
  }

  if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && isTouchDevice(nav)) {
    // application/* は共有できない端末があるので、その場合は text/plain として（ファイル名の拡張子は保つ）
    const types = [mime];
    if (!/^(image|text|audio|video)\//.test(mime)) types.push('text/plain');
    for (const ty of types) {
      let file = null;
      try {
        file = new File([blob], filename, { type: ty });
        if (!nav.canShare({ files: [file] })) continue;
      } catch (e) { continue; }
      try {
        await nav.share({ files: [file], title: opts.title || filename });
        return 'shared';
      } catch (e) {
        if (isAbort(e)) return 'cancelled';
        break;
      }
    }
  }

  download(blob, filename);
  return 'downloaded';
}
