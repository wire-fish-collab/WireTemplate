// demo.js — サンプル型紙（?demo で読み込む）
//
// 針金の魚: 胴体・尾・背びれ・目の4本。太さをそれぞれ変えてあり（1.6/1.2/0.9/0.55mm）、
// 番手の自動判定（#16/#18/#20/#24）の確認にもなる。タイトルブロック付き。

import { defaultState } from './model/doc.js';
import { makePath, circlePath } from './model/path.js';
import { t } from './i18n.js';

export function buildDemo(doc) {
  const s = defaultState();
  const A = (p, i, o) => ({ p, in: i || null, out: o || null });
  const body = makePath({
    id: 'p1', label: 'A', closed: true, strokeMm: 1.6, color: '#2b6cb0', annot: { dx: -110, dy: 66 },
    anchors: [
      A([40, 110], [40, 122], [40, 98]),
      A([90, 82], [65, 82], [115, 82]),
      A([150, 108], [132, 90], [132, 126]),
      A([90, 138], [115, 138], [65, 138]),
    ],
  });
  const tail = makePath({
    id: 'p2', label: 'B', closed: true, strokeMm: 1.2, color: '#c05621', annot: { dx: -56, dy: -3 },
    anchors: [A([150, 108]), A([182, 84]), A([172, 108]), A([182, 132])],
  });
  const fin = makePath({
    id: 'p3', label: 'C', closed: false, strokeMm: 0.9, color: '#2f855a',
    anchors: [A([76, 83], null, [82, 64]), A([108, 84], [102, 64], null)],
  });
  const eye = circlePath(58, 104, 3.5, { id: 'p4', label: 'D', strokeMm: 0.55, color: '#6b46c1' });
  s.paths = [body, tail, fin, eye];
  s.seq = 10;
  s.title = {
    title: t('demo.title'), author: 'WIRE WORK YAOUO', url: 'https://yaouo.jp',
    desc: t('demo.desc'), x: null, y: null,
  };
  doc.load(s);
}
