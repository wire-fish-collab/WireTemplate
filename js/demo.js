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

// ?demo=photo 用のテスト画像（canvas）: 暗い魚のシルエット（目は白抜き）と、線で描いた渦巻き
export function makeDemoPhoto() {
  const c = document.createElement('canvas');
  c.width = 960; c.height = 640;
  const g = c.getContext('2d');
  g.fillStyle = '#f4efe6';
  g.fillRect(0, 0, c.width, c.height);
  // 魚: 胴体 + 尾 + 背びれ
  g.fillStyle = '#222';
  g.beginPath();
  g.moveTo(90, 250);
  g.bezierCurveTo(190, 120, 420, 110, 560, 250);
  g.bezierCurveTo(430, 400, 200, 400, 90, 250);
  g.fill();
  g.beginPath();
  g.moveTo(540, 250); g.lineTo(700, 140); g.quadraticCurveTo(660, 250, 700, 360); g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(250, 150); g.quadraticCurveTo(320, 60, 400, 140); g.closePath();
  g.fill();
  // 目（白抜き + 瞳）
  g.fillStyle = '#f4efe6';
  g.beginPath(); g.arc(180, 225, 26, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#222';
  g.beginPath(); g.arc(186, 227, 11, 0, Math.PI * 2); g.fill();
  // 渦巻き（線画）
  g.strokeStyle = '#222';
  g.lineWidth = 7;
  g.lineCap = 'round';
  g.beginPath();
  const cx = 480, cy = 500;
  for (let i = 0; i <= 420; i++) {
    const a = i * 0.045, r = 6 + a * 7.2;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();
  // 波線
  g.beginPath();
  for (let x = 40; x <= 300; x += 4) {
    const y = 540 + Math.sin(x / 22) * 22;
    if (x === 40) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();
  return c;
}
