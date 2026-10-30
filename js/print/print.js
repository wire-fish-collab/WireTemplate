// print.js — 印刷ページの組み立てと印刷プレビュー
//
// 「印刷」ボタン → 印刷ページを #printRoot に作ってプレビュー表示 → 案内（倍率100%）を出してから
// window.print()。
//
// 【安全域】ページは用紙いっぱいではなく「用紙 - 安全余白」(端末ごとに変えられる。既定は左右15mm・上下20mm、
// iPhone/iPad は上下25mm。safe.js の getSafe) だけを覆う SVG で、
// @page { size: <用紙>; margin: <上> <右> <下> <左> } も同じ値にする。用紙いっぱいにすると、
// プリンターの印字不可領域や iPhone(Safari) のヘッダー/フッター(URL・日付)のぶん、ページ全体が
// 勝手に縮小されて 100mm が 87mm などになるため（定数と理由は safe.js）。
//   ・内容（パス+注記+タイトル）が安全域に収まる → 用紙上の本来の位置のまま1ページ
//   ・はみ出す → 安全域サイズのタイルに分割。四隅のトンボ、のりしろ(重なり)の線、
//     ページ番号「行-列」を付ける（wirecraft/js/output/template.js の tilePages/tileSvg を一般化）
//   ・全ページに 100mm 確認バー（印刷倍率の確認用）
// 【印刷補正】それでも端末ごとに縮む場合に備え、印刷した 100mm バーの実測値(mm)を端末ごとに
// localStorage へ保存し、SVG を 100/実測 倍に拡大して出す（拡大ぶん、1ページに載る設計範囲は
// 安全域/倍率に縮むので、分割もそれに合わせて計算し直す）。補正はプロジェクトには保存しない。
// 【2枚目に溢れない工夫】ページ枠(ページ箱)の高さは安全域より「下端の予備 slack」(端末ごと。標準は
// iOS 12mm・他 2mm。safe.js) 低くし、overflow:hidden・break-inside:avoid で、最後のページの後ろに
// 空白ページが出ないようにする（css/app.css）。iPhone は箱を ~1% 拡大して印刷し下端が溢れることがある。
// 【印刷テストページ】buildTestPage: 同じ @page・余白・補正の道筋で出す診断用 1 ページ（横と縦の 100mm バー、
// 上下の目盛り）。実測値と下端の予備をこれで決められる。予備は 0 として測る（溢れ量そのものが読める）。
// 【印刷ボタン】iOS は印刷ボタンを押しても入力欄がブラーされず change が来ないので、printNow が
// 全入力を読んで適用・再描画してから window.print() を呼ぶ。
// 【用紙の中央に寄せる】1 ページに収まる型紙は、内容全体（パス・注記・タイトル・一覧）の外接矩形をページの
// 上下左右の中央に置く（端末設定 center。既定 ON。OFF なら編集画面の位置のまま）。ページ箱自体も、CSS で
// 左右 auto にして、ブラウザが @page の余白を守っても守らなくても用紙の左右中央に来るようにする。
// 【位置のずれ補正】テストページで測った紙の端から枠までの余白（左右・上下）の差の半分だけ、ページ箱の中で
// 内容を逆にずらす（shift。viewBox を動かすだけなので、縮小やはみ出し・2 枚目は起きない。テストページには掛けない）。
// buildPrintPages / buildTestPage は DOM 非依存の純粋関数（テスト可能）。openPrintPreview 以降だけが DOM を触る。

import { t, applyI18n } from '../i18n.js';
import { paperDims } from '../model/doc.js';
import { renderContent, itemRects, contentBounds, FONT } from '../render/render.js';
import { fmt, esc, rectsOverlapArea, storageGet, storageSet } from '../util.js';
import { wrapText } from '../annot/titleblock.js';
import {
  PAGE_SLACK, CALIB_MIN, CALIB_MAX, SAFE_MIN, SAFE_MAX, SLACK_MIN, SLACK_MAX, getSafe, setSafe, resetSafe, onSafeChange,
  safeArea, designArea, pageBox, slackOf, planSinglePage, clampMeasured, correctionFactor, pageMargins, offsetShift, isIOSDevice,
} from './safe.js';

export { getSafe, PAGE_SLACK, safeArea, designArea, pageBox, planSinglePage, clampMeasured, correctionFactor, pageMargins, offsetShift };

// pad: タイル枠の内側の余白 / footer: タイル下のページ番号+確認バーの帯 / overlap: のりしろ（すべて設計上の mm）
export const TILE = { pad: 5, footer: 18, overlap: 10 };
const CAL_W = 100, CAL_H = 7;
const CAL_KEY = 'wiretemplate.printcal.v1';
const CENTER_KEY = 'wiretemplate.printcenter.v1';     // 「用紙の中央に寄せる」（'0' で OFF。既定 ON）
const OFFSET_KEY = 'wiretemplate.printoffset.v1';     // 位置のずれ補正の実測 { l, r, t, b }（空欄は '')

// 100mm 確認バー。x,y は左上
export function calibrationBar(x, y) {
  const ticks = [];
  for (let i = 0; i <= 10; i++) {
    ticks.push(`<line x1="${i * 10}" y1="0" x2="${i * 10}" y2="${i % 5 === 0 ? 3.4 : 2.2}" stroke="#333" stroke-width="0.3"/>`);
  }
  return `<g data-calib="1" transform="translate(${fmt(x)} ${fmt(y)})">`
    + `<line x1="0" y1="0" x2="100" y2="0" stroke="#333" stroke-width="0.4"/>${ticks.join('')}`
    + `<text x="50" y="6.4" font-size="2.6" text-anchor="middle" fill="#333">${esc(t('print.calib'))}</text></g>`;
}

// 外側の <svg>。出力サイズはページ箱(mm)、viewBox は設計座標（補正で拡大するぶん viewBox のほうが小さい）
const svgOpen = (sa, vb) => `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(sa.w, 2)}mm" height="${fmt(sa.h, 2)}mm" viewBox="${fmt(vb.x, 3)} ${fmt(vb.y, 3)} ${fmt(vb.w, 3)} ${fmt(vb.h, 3)}" style="width:${fmt(sa.w, 2)}mm;height:${fmt(sa.h, 2)}mm" font-family="${FONT}">`;

// 位置のずれ補正: 紙の上で右・下へ shift(mm) だけずらすには、映す範囲(viewBox)を逆向きに動かす
const shiftVb = (vb, shift, factor) => (shift ? { ...vb, x: vb.x - shift.x / factor, y: vb.y - shift.y / factor } : vb);

// bb を (tw×th) のタイルで覆う。返り値: [{x, y, row, col, nx, ny}]（x,y はタイル左上の文書座標）
export function tilePages(bb, tw, th, overlap) {
  const stepX = tw - overlap, stepY = th - overlap;
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY;
  const nx = w <= tw ? 1 : Math.ceil((w - overlap) / stepX);
  const ny = h <= th ? 1 : Math.ceil((h - overlap) / stepY);
  const ox = bb.minX - (nx * stepX + overlap - w) / 2;
  const oy = bb.minY - (ny * stepY + overlap - h) / 2;
  const tiles = [];
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) tiles.push({ x: ox + c * stepX, y: oy + r * stepY, row: r, col: c, nx, ny });
  return tiles;
}

// ページ割りの計画（純粋関数）。bb = 内容の外接矩形|null、paper = {w,h}、factor = 補正倍率
//   1ページ: { tiled:false, viewBox }
//   分割:    { tiled:true, tiles, tw, th, area:{w,h}（1ページが映す設計範囲） }
export function planPages(bb, paper, factor = 1, safe = getSafe(), opts = {}) {
  const single = planSinglePage(bb, paper, factor, 0.3, safe, { center: !!opts.center });
  const area = designArea(paper, factor, safe);
  if (single.fits) return { tiled: false, viewBox: single.viewBox, area };
  const tw = area.w - TILE.pad * 2, th = area.h - TILE.pad * 2 - TILE.footer;
  const tiles = tilePages({ minX: bb.minX - 1, minY: bb.minY - 1, maxX: bb.maxX + 1, maxY: bb.maxY + 1 }, tw, th, TILE.overlap);
  return { tiled: true, tiles, tw, th, area };
}

// 確認バーを置く隅: 内容との重なりが最小の隅（同点なら右下）。vb の内側 2mm
// （vb は下端の予備を引いたページ箱の範囲なので、予備の帯には入らない）
function pickCalibCorner(items, vb) {
  const m = 2, mb = m + 1;
  const cands = [
    { x: vb.x + vb.w - m - CAL_W, y: vb.y + vb.h - mb - CAL_H }, { x: vb.x + m, y: vb.y + vb.h - mb - CAL_H },
    { x: vb.x + vb.w - m - CAL_W, y: vb.y + m }, { x: vb.x + m, y: vb.y + m },
  ];
  let best = cands[0], bo = Infinity;
  for (const c of cands) {
    const r = { minX: c.x, minY: c.y, maxX: c.x + CAL_W, maxY: c.y + CAL_H };
    const o = items.reduce((s, it) => s + rectsOverlapArea(r, it.rect), 0);
    if (o < bo - 1e-9) { bo = o; best = c; }
  }
  return best;
}

// 端末ごとの印刷補正（100mm バーの実測値 mm）。プロジェクトには保存しない
export function getMeasured() {
  const v = parseFloat(storageGet(CAL_KEY));
  return isFinite(v) ? clampMeasured(v) : 100;
}
// この端末（このアプリ）で 100mm バーを測って保存した値があるか。保存先は URL ごと・
// iPhone ではホーム画面アプリと Safari のタブでも別なので、「まだ測っていない」の案内に使う
export function hasMeasured() {
  return isFinite(parseFloat(storageGet(CAL_KEY)));
}

// 「用紙の中央に寄せる」（端末ごと。既定 ON）
export function getCenter() { return storageGet(CENTER_KEY) !== '0'; }
export function setCenter(on) { storageSet(CENTER_KEY, on ? '1' : '0'); }

// 位置のずれ補正の実測（紙の端から枠までの余白 mm。空欄 = 使わない）。端末ごと
export function getOffsets() {
  try {
    const o = JSON.parse(storageGet(OFFSET_KEY) || 'null') || {};
    const f = (v) => (v === '' || v === null || v === undefined || !isFinite(+v) ? '' : String(v));
    return { l: f(o.l), r: f(o.r), t: f(o.t), b: f(o.b) };
  } catch (e) { return { l: '', r: '', t: '', b: '' }; }
}
export function setOffsets(o) { storageSet(OFFSET_KEY, JSON.stringify(o)); }
export const shiftOf = (o) => offsetShift({ left: o.l, right: o.r, top: o.t, bottom: o.b });
export function setMeasured(v) {
  const m = clampMeasured(v);
  storageSet(CAL_KEY, String(m));
  return m;
}

// 印刷ページ群を作る。opts.measured = 100mm バーの実測(mm、既定100=補正なし)、
// opts.safe = 端末の安全余白（省略すると getSafe()）、opts.center = 1 ページに収まる内容を中央に寄せる（既定 false）、
// opts.shift = {x,y}（mm）位置のずれ補正: 印刷全体を紙の上で右・下へ x,y mm ずらす（内容をページ箱の中で動かす）
// 返り値: { pages:[svg文字列], tiled, nx, ny, paper:{w,h}, safe:{x,y,w,h}（安全域）, box:{w,h}（ページ箱）, margins, factor, measured }
export function buildPrintPages(doc, opts = {}) {
  const pd = paperDims(doc.page);
  const measured = clampMeasured(opts.measured ?? 100);
  const factor = correctionFactor(measured);
  const safe = opts.safe || getSafe();
  const sa = safeArea(pd, safe);
  const box = pageBox(pd, safe);
  const items = itemRects(doc);
  const cb = contentBounds(doc);
  const content = renderContent(doc, { gray: doc.settings.printGray });
  const plan = planPages(cb, pd, factor, safe, { center: !!opts.center });
  const sh = opts.shift && (opts.shift.x || opts.shift.y) ? opts.shift : null;
  const base = { paper: pd, safe: sa, box, margins: safe, factor, measured, shift: sh || { x: 0, y: 0 } };

  if (!plan.tiled) {
    const vbS = shiftVb(plan.viewBox, sh, factor);   // 確認バーは、ずらした後に実際に映る範囲の内側に置く
    const c = pickCalibCorner(items, vbS);
    return {
      ...base,
      pages: [`${svgOpen(box, vbS)}${content}${calibrationBar(c.x, c.y)}</svg>`],
      tiled: false, nx: 1, ny: 1,
    };
  }

  const { tw, th, area } = plan;
  const { pad, overlap } = TILE;
  const title = doc.title.title ? doc.title.title : '';
  const vb = { x: 0, y: 0, w: area.w, h: area.h };
  const pages = plan.tiles.map((tl) => {
    const marks = [];
    const corners = [[pad, pad], [pad + tw, pad], [pad, pad + th], [pad + tw, pad + th]];
    for (const [cx, cy] of corners) {
      marks.push(`<path d="M${fmt(cx - 4)} ${fmt(cy)}H${fmt(cx + 4)}M${fmt(cx)} ${fmt(cy - 4)}V${fmt(cy + 4)}" stroke="#999" stroke-width="0.3" fill="none"/>`);
    }
    if (tl.col < tl.nx - 1) {
      const lx = pad + tw - overlap;
      marks.push(`<line x1="${fmt(lx)}" y1="${pad}" x2="${fmt(lx)}" y2="${fmt(pad + th)}" stroke="#aaa" stroke-width="0.25" stroke-dasharray="2 2"/>`);
      marks.push(`<text x="${fmt(lx + 1.5)}" y="${pad + 6}" font-size="3" fill="#888">${esc(t('print.glue'))}</text>`);
    }
    if (tl.row < tl.ny - 1) {
      const ly = pad + th - overlap;
      marks.push(`<line x1="${pad}" y1="${fmt(ly)}" x2="${fmt(pad + tw)}" y2="${fmt(ly)}" stroke="#aaa" stroke-width="0.25" stroke-dasharray="2 2"/>`);
      marks.push(`<text x="${pad + 1.5}" y="${fmt(ly + 4)}" font-size="3" fill="#888">${esc(t('print.glue'))}</text>`);
    }
    // 帯の上段: ページ番号と説明、下段: 100mm 確認バー
    const fy = pad + th;
    const pageNo = `${tl.row + 1}-${tl.col + 1}`;
    const foot = `<text x="${pad}" y="${fmt(fy + 7)}" font-size="5" font-weight="700" fill="#222">${pageNo}</text>`
      + `<text x="${pad + 16}" y="${fmt(fy + 7)}" font-size="3" fill="#555">${esc(t('print.pageinfo', { ny: tl.ny, nx: tl.nx }))}${title ? ' / ' + esc(title) : ''}</text>`
      + calibrationBar(pad, fy + 10);
    return `${svgOpen(box, shiftVb(vb, sh, factor))}<svg x="${pad}" y="${pad}" width="${fmt(tw, 2)}" height="${fmt(th, 2)}" viewBox="${fmt(tl.x, 3)} ${fmt(tl.y, 3)} ${fmt(tw, 2)} ${fmt(th, 2)}" overflow="hidden">${content}</svg>`
      + `<rect x="${pad}" y="${pad}" width="${fmt(tw, 2)}" height="${fmt(th, 2)}" fill="none" stroke="#ddd" stroke-width="0.2"/>${marks.join('')}${foot}</svg>`;
  });
  return { ...base, pages, tiled: true, nx: plan.tiles[0].nx, ny: plan.tiles[0].ny };
}

// ── 印刷テストページ（診断用 1 ページ） ──
// 横と縦の 100mm バー、上下の目盛り（ページ箱の上端/下端からの距離 mm）、使い方の文章を、
// 型紙と同じ @page・余白・補正の道筋で出す。ページ箱の高さは下端の予備 0 として測るので、
// 2 枚目に出た目盛りの最大の数字がそのまま「溢れ量」になる（点線は現在の下端の予備の位置）。
export const TEST = { barX: 10, hBarY: 16, vBarY: 28, rulerLen: 40, textX: 22, rulerPad: 4 };

function barLines(x, y, vertical) {
  const L = [], sw = 0.3;
  for (let i = 0; i <= 10; i++) {
    const len = i % 5 === 0 ? 3.4 : 2.2, d = i * 10;
    L.push(vertical
      ? `<line x1="${x}" y1="${y + d}" x2="${x + len}" y2="${y + d}" stroke="#333" stroke-width="${sw}"/>`
      : `<line x1="${x + d}" y1="${y}" x2="${x + d}" y2="${y + len}" stroke="#333" stroke-width="${sw}"/>`);
  }
  return vertical
    ? `<g data-bar="v" data-len="100"><line x1="${x}" y1="${y}" x2="${x}" y2="${y + 100}" stroke="#333" stroke-width="0.4"/>${L.join('')}`
      + `<text transform="translate(${x - 2.6} ${y + 50}) rotate(-90)" font-size="2.6" text-anchor="middle" fill="#333">${esc(t('print.test.v'))}</text></g>`
    : `<g data-bar="h" data-len="100"><line x1="${x}" y1="${y}" x2="${x + 100}" y2="${y}" stroke="#333" stroke-width="0.4"/>${L.join('')}`
      + `<text x="${x + 50}" y="${y - 2}" font-size="2.6" text-anchor="middle" fill="#333">${esc(t('print.test.h'))}</text></g>`;
}

// ページ箱の上端/下端からの距離の目盛り（右端。1mm ごとの目盛り、5mm ごとに数字、40mm まで）
function ruler(W, H, fromTop) {
  const ax = W - TEST.rulerPad, n = TEST.rulerLen, out = [];
  const yAt = (d) => (fromTop ? d : H - d);
  out.push(`<line x1="${fmt(ax)}" y1="${fmt(yAt(0))}" x2="${fmt(ax)}" y2="${fmt(yAt(n))}" stroke="#333" stroke-width="0.3"/>`);
  for (let d = 0; d <= n; d++) {
    const y = yAt(d), five = d % 5 === 0;
    out.push(`<line x1="${fmt(ax - (five ? 3.6 : 1.8))}" y1="${fmt(y)}" x2="${fmt(ax)}" y2="${fmt(y)}" stroke="#333" stroke-width="${five ? 0.3 : 0.2}"/>`);
    if (five) {
      let ty = y + 0.9;
      if (ty > H - 0.4) ty = H - 0.4;          // 端の 0 は箱の内側に収める
      if (ty < 2.4) ty = 2.4;
      out.push(`<text data-rl="${fromTop ? 't' : 'b'}" x="${fmt(ax - 5)}" y="${fmt(ty)}" font-size="2.6" text-anchor="end" fill="#222">${d}</text>`);
    }
  }
  const cy = fromTop ? yAt(n) + 5 : yAt(n) - 2.5;
  out.push(`<text x="${fmt(ax)}" y="${fmt(cy)}" font-size="2.6" text-anchor="end" fill="#222">${esc(fromTop ? t('print.test.top') : t('print.test.bottom'))}</text>`);
  return out.join('');
}

// opts: { paper:{w,h}（既定 A4 縦）, measured（100mm バーの実測）, safe（省略すると getSafe()）}
// 返り値は buildPrintPages と同じ形（pages は 1 つ）に test:true を足したもの
export function buildTestPage(opts = {}) {
  const pd = opts.paper || { w: 210, h: 297 };
  const measured = clampMeasured(opts.measured ?? 100);
  const factor = correctionFactor(measured);
  const safe = opts.safe || getSafe();
  const sa = safeArea(pd, safe);
  const box = { w: sa.w, h: sa.h };                       // 下端の予備 0 で測る
  const vb = { x: 0, y: 0, w: box.w / factor, h: box.h / factor };
  const W = vb.w, H = vb.h, slack = slackOf(safe);
  const parts = [];
  parts.push(`<rect x="0.15" y="0.15" width="${fmt(W - 0.3)}" height="${fmt(H - 0.3)}" fill="none" stroke="#333" stroke-width="0.3"/>`);
  parts.push(barLines(TEST.barX, TEST.hBarY, false), barLines(TEST.barX, TEST.vBarY, true));
  parts.push(ruler(W, H, false), ruler(W, H, true));
  if (slack > 0) {
    const sy = H - slack / factor;
    parts.push(`<line x1="${fmt(W - 60)}" y1="${fmt(sy)}" x2="${fmt(W - TEST.rulerPad - 6)}" y2="${fmt(sy)}" stroke="#d33" stroke-width="0.3" stroke-dasharray="2 1.2"/>`
      + `<text x="${fmt(W - 60)}" y="${fmt(sy - 1)}" font-size="2.6" fill="#d33">${esc(t('print.test.slackline', { v: fmt(slack, 1) }))}</text>`);
  }
  // 説明文
  const tx = TEST.textX, maxW = Math.max(40, W - tx - 20);
  let y = TEST.vBarY + 4;
  parts.push(`<text x="${tx}" y="${y}" font-size="5.5" font-weight="700" fill="#111">${esc(t('print.test.title'))}</text>`);
  y += 8;
  const status = t('print.test.status', {
    corr: measured === 100 ? t('print.corr.none') : t('print.corr', { v: correctionPercent(measured) }),
    lr: fmt(safe.lr ?? safe.left, 1), tb: fmt(safe.tb ?? safe.top, 1), slack: fmt(slack, 1),
  });
  for (const txt of [t('print.test.help1'), t('print.test.help2'), t('print.test.help3'), t('print.test.help4')]) {
    for (const l of wrapText(txt, 3.4, maxW)) { parts.push(`<text x="${tx}" y="${fmt(y)}" font-size="3.4" fill="#222">${esc(l)}</text>`); y += 5.2; }
    y += 2.5;
  }
  for (const l of wrapText(status, 3, maxW)) { parts.push(`<text x="${tx}" y="${fmt(y)}" font-size="3" fill="#555">${esc(l)}</text>`); y += 4.6; }
  const page = `${svgOpen(box, vb)}<g data-test="1">${parts.join('')}</g></svg>`;
  return { pages: [page], tiled: false, nx: 1, ny: 1, paper: pd, safe: sa, box, margins: safe, factor, measured, test: true };
}

// 補正率の表示用文字列: 実測 87 → "+14.9%"
export function correctionPercent(measured) {
  const p = (correctionFactor(measured) - 1) * 100;
  return `${p >= 0 ? '+' : '-'}${Math.abs(p).toFixed(1)}%`;
}

// ── 以下 DOM ──
// プレビューを開く。#printOverlay / #printRoot / #printGo / #printClose / #printMeasured / #printMarginLR /
// #printMarginTB / #printSlack / #printMarginReset / #printTest は index.html にある
let bound = false;
let lastDoc = null;
let testMode = false;     // true の間はテストページを表示・印刷する
const $ = (id) => document.getElementById(id);

function render(doc) {
  const safe = getSafe();
  const measured = getMeasured();
  const res = testMode ? buildTestPage({ paper: paperDims(doc.page), measured, safe })
    : buildPrintPages(doc, { measured, safe, center: getCenter(), shift: shiftOf(getOffsets()) });
  const bx = res.box;
  const root = $('printRoot');
  root.innerHTML = res.pages.map((svg, i) => `<div class="print-page" style="width:${fmt(bx.w, 2)}mm;height:${fmt(bx.h, 2)}mm" data-page="${i + 1}">${svg}</div>`).join('');
  // 印刷時のページ余白 = 安全余白（内容は余白の内側だけ。縮小がかからない）
  let st = $('pageStyle');
  if (!st) { st = document.createElement('style'); st.id = 'pageStyle'; document.head.appendChild(st); }
  st.textContent = `@page { size: ${fmt(res.paper.w, 2)}mm ${fmt(res.paper.h, 2)}mm; margin: ${fmt(safe.top, 2)}mm ${fmt(safe.right, 2)}mm ${fmt(safe.bottom, 2)}mm ${fmt(safe.left, 2)}mm; }`;
  const paper = `${doc.page.size} ${t('page.' + doc.page.orient)}`;
  $('printInfo').textContent = res.test ? t('print.test.info', { paper })
    : res.tiled ? t('print.info.tiled', { n: res.pages.length, ny: res.ny, nx: res.nx, paper })
      : t('print.info.single', { paper });
  $('printCorr').textContent = res.measured === 100 ? t('print.corr.none') : t('print.corr', { v: correctionPercent(res.measured) });
  for (const [id, v] of [['printMeasured', res.measured], ['printMarginLR', safe.lr], ['printMarginTB', safe.tb], ['printSlack', safe.slack]]) {
    const el = $(id);
    if (el && document.activeElement !== el) el.value = id === 'printMeasured' ? v : fmt(v, 1);
  }
  // 未測定の案内（この端末・このアプリに保存された実測値が無いとき）。iPhone/iPad ではホーム画面アプリと Safari で保存先が別
  const um = $('printUnmeasured');
  if (um) {
    um.hidden = hasMeasured();
    const ui = $('printUnmeasuredIos');
    if (ui) ui.hidden = !isIOS();
  }
  const ce = $('printCenter');
  if (ce) ce.checked = getCenter();
  const off = getOffsets();
  for (const [id, v] of [['printOffL', off.l], ['printOffR', off.r], ['printOffT', off.t], ['printOffB', off.b]]) {
    const el = $(id);
    if (el && document.activeElement !== el) el.value = v;
  }
  const tb = $('printTest');
  if (tb) {
    tb.dataset.i18n = testMode ? 'print.test.back' : 'print.test.go';
    tb.textContent = testMode ? t('print.test.back') : t('print.test.go');
  }
  return res;
}

const isIOS = () => typeof navigator !== 'undefined' && isIOSDevice(navigator.userAgent, navigator.maxTouchPoints);
const OFF_KEYS = ['l', 'r', 't', 'b'];
const OFF_IDS = { printOffL: 'l', printOffR: 'r', printOffT: 't', printOffB: 'b' };

const inRange = (v, lo, hi) => isFinite(v) && v >= lo && v <= hi;
const near = (a, b) => Math.abs(a - b) < 1e-9;

// 入力欄の値を保存して反映する。strict=false: 範囲内の値だけ採用（入力の途中は触らない）。
// strict=true: 範囲に丸めて採用する（数でない欄は、実測は 100、余白と予備は現在値）。
// 返り値: 何か変えたか
function applyInputs(strict) {
  let changed = false;
  const mv = parseFloat($('printMeasured').value);
  if (inRange(mv, CALIB_MIN, CALIB_MAX) || strict) {
    const nm = isFinite(mv) ? clampMeasured(mv) : 100;
    if (!near(nm, getMeasured())) { setMeasured(nm); changed = true; }
  }
  const cur = getSafe();
  const pick = (id, lo, hi, c) => {
    const v = parseFloat($(id).value);
    if (inRange(v, lo, hi)) return v;
    return strict && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : c;
  };
  const lr = pick('printMarginLR', SAFE_MIN, SAFE_MAX, cur.lr), tb = pick('printMarginTB', SAFE_MIN, SAFE_MAX, cur.tb);
  const sl = pick('printSlack', SLACK_MIN, SLACK_MAX, cur.slack);
  if (!near(lr, cur.lr) || !near(tb, cur.tb) || !near(sl, cur.slack)) { setSafe({ lr, tb, slack: sl }); changed = true; }   // 通知で再描画される
  // 用紙の中央に寄せる / 位置のずれ補正の実測（数でない・負の値は空欄 = 使わない）
  const ce = $('printCenter');
  if (ce && ce.checked !== getCenter()) { setCenter(ce.checked); changed = true; }
  const oc = getOffsets(), on = { ...oc };
  for (const [id, k] of Object.entries(OFF_IDS)) {
    const el = $(id);
    if (!el) continue;
    const v = parseFloat(el.value);
    on[k] = isFinite(v) && v >= 0 && v <= 100 ? String(v) : '';
  }
  if (OFF_KEYS.some((k) => oc[k] !== on[k])) { setOffsets(on); changed = true; }
  return changed;
}

// 印刷する。iOS は印刷ボタンを押しても入力欄がブラーされず change が来ないため、ここで全入力を読んで
// 適用し、同期で描き直してから window.print() を呼ぶ（補正・余白・予備を確実に反映する）
export function printNow(win = window) {
  const a = document.activeElement;
  if (a && typeof a.blur === 'function') a.blur();
  if (lastDoc) { applyInputs(true); render(lastDoc); }
  win.print();
}

// テストページを表示して印刷する（もう一度押すと型紙の表示に戻る）
export function printTestPage(win = window) {
  testMode = !testMode;
  if (lastDoc) render(lastDoc);
  if (testMode) printNow(win);
}

export function openPrintPreview(doc) {
  lastDoc = doc;
  if (!bound) {
    bound = true;
    const inp = $('printMeasured');
    inp.min = CALIB_MIN; inp.max = CALIB_MAX;
    const lr = $('printMarginLR'), tb = $('printMarginTB'), sl = $('printSlack');
    for (const el of [lr, tb]) { el.min = SAFE_MIN; el.max = SAFE_MAX; }
    sl.min = SLACK_MIN; sl.max = SLACK_MAX;
    // 実測・余白・予備: 入力のたびに（範囲内なら）反映し、change / Enter で範囲に丸めて確定する
    for (const el of [inp, lr, tb, sl]) {
      el.addEventListener('input', () => { if (applyInputs(false) && lastDoc) render(lastDoc); });
      el.addEventListener('change', () => { applyInputs(true); if (lastDoc) render(lastDoc); });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
    }
    for (const id of ['printCenter', ...Object.keys(OFF_IDS)]) {
      const el = $(id);
      if (!el) continue;
      el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => { if (applyInputs(false) && lastDoc) render(lastDoc); });
      if (el.type !== 'checkbox') el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
    }
    // 100mm バーを「測った」操作（確定）だけを、100 のままでも保存済みにする（初期値の 100 と区別するため）
    inp.addEventListener('change', () => {
      const v = parseFloat(inp.value);
      if (isFinite(v) && !hasMeasured()) { setMeasured(v); if (lastDoc) render(lastDoc); }
    });
    // 広く印刷する: 端末の印刷余白を 5mm に。iPhone/iPad は上下にヘッダー/フッターが入るので上下は 12mm、下端の予備は残す
    $('printMarginWide').addEventListener('click', () => {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      const cur = getSafe();
      setSafe({ lr: 5, tb: isIOS() ? 12 : 5, slack: cur.slack });
    });
    $('printMarginReset').addEventListener('click', () => {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // 入力中の欄も値を戻せるように
      resetSafe();   // 通知で再描画され、欄の値も戻る
    });
    $('printGo').addEventListener('click', () => printNow());
    $('printTest').addEventListener('click', () => printTestPage());
    onSafeChange(() => { if (lastDoc) { render(lastDoc); lastDoc.notify('change'); } });
  }
  testMode = false;
  const res = render(doc);
  applyI18n($('printOverlay'));
  document.body.classList.add('preview-open');
  $('printScroll').scrollTop = 0;
  return res;
}

export function closePrintPreview() {
  document.body.classList.remove('preview-open');
  testMode = false;
}
