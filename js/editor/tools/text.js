// text.js — テキストツール
//
// キャンバスをクリック → その位置に自由テキストを作成して選択し、
// 右パネルのテキスト入力欄にフォーカスを移す（内容・大きさ・色はパネルで編集）。
// 既存テキストのクリックで選択、ドラッグで移動。

import { doc } from '../../model/doc.js';
import { editor } from '../editor.js';
import { hitPx, HIT_TOUCH_LINE } from '../../util.js';
import { t } from '../../i18n.js';

let drag = null;
export const textState = { size: 5 };

export const textTool = {
  id: 'text',

  down(ev) {
    const hit = editor.hitTest(ev.pt, hitPx(ev, 9, HIT_TOUCH_LINE));
    if (hit && hit.kind === 'text') {
      editor.setSel([hit.id]);
      const x = doc.getText(hit.id);
      drag = { id: hit.id, start: ev.pt, o: [x.x, x.y], sx: ev.sx, sy: ev.sy, moved: false };
      editor.emit('focus-text');
      return;
    }
    const x = doc.addText({ text: t('text.default'), x: ev.pt[0], y: ev.pt[1], size: textState.size, color: '#111111' });
    doc.commit();
    editor.setSel([x.id]);
    editor.emit('focus-text');
  },

  move(ev) {
    if (!drag) return;
    if (!drag.moved && Math.hypot(ev.sx - drag.sx, ev.sy - drag.sy) < 3) return;
    drag.moved = true;
    const x = doc.getText(drag.id);
    if (!x) return;
    x.x = drag.o[0] + ev.pt[0] - drag.start[0];
    x.y = drag.o[1] + ev.pt[1] - drag.start[1];
    doc.notify('change');
  },

  up() {
    const d = drag;
    drag = null;
    if (d && d.moved) doc.commit();
  },

  cancel() {
    if (drag && drag.moved) doc.revert();
    drag = null;
  },

  reset() { drag = null; },
  deactivate() { drag = null; },
};
