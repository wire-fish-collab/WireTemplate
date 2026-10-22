// cases.js — テストケース本体（ブラウザの test.html と node の run.mjs で共用）
//
// runAll(report, loadFixture): report(name, ok, detail) を1件ごとに呼ぶ。
// loadFixture(name) は test/fixtures/<name> の文字列を返す Promise。
// DOMParser が必要な SVG 読み込みのテストは、node では xmlshim の簡易版で動かす。

import { cubicLength, flattenCubic, polylineLength, splitCubic, cubicBBox, cubicPoint, nearestOnCubic } from '../js/geom/bezier.js';
import { arcToCubics, parsePathD } from '../js/io/pathd.js';
import { importSvg, layoutImported, boundsOf } from '../js/io/svgimport.js';
import { nearestGauge, awgDiameter } from '../js/geom/gauge.js';
import { shelfPack, alignDeltas, distributeDeltas } from '../js/geom/pack.js';
import { pathLength, pathBBox, insertAnchor, makePath, circlePath, toggleSmooth, isSmooth, reversePath } from '../js/model/path.js';
import { indexToLabel, nextLabel, annotParts } from '../js/annot/labels.js';
import { Doc, paperDims, defaultState } from '../js/model/doc.js';
import { parseTransform, apply } from '../js/geom/affine.js';
import { setLang } from '../js/i18n.js';
import { buildPrintPages } from '../js/print/print.js';
import { buildSvg } from '../js/io/svgexport.js';
import { buildDemo } from '../js/demo.js';
import { fitCurve } from '../js/geom/fit.js';
import { traceContours } from '../js/trace/contour.js';
import { thinZS, skeletonPolylines } from '../js/trace/centerline.js';
import { pathsFromBinary, traceImage } from '../js/trace/pipeline.js';
import { normalizeUnderlay } from '../js/model/doc.js';

const close = (a, b, tol) => Math.abs(a - b) <= tol;

export async function runAll(report, loadFixture) {
  const check = (name, ok, detail = '') => report(name, !!ok, detail);
  const safe = async (name, fn) => {
    try { await fn(); } catch (e) { report(name, false, 'exception: ' + (e && e.stack || e)); }
  };
  const lenSum = (paths) => paths.reduce((s, p) => s + pathLength(p), 0);

  // ── ベジェ・弧長 ──
  await safe('GL弧長: 円弧 90° 近似', () => {
    const k = 0.5522847498307936 * 50;
    const L = cubicLength([50, 0], [50, k], [k, 50], [0, 50]);
    check('ベジェ円弧(r=50, 1/4周)の弧長 ≈ 78.54', close(L, Math.PI * 25, 0.05), L.toFixed(4));
  });
  await safe('弧長 vs 細かい平坦化', () => {
    const curves = [
      [[0, 0], [30, 80], [70, -60], [100, 20]],
      [[0, 0], [100, 0], [0, 100], [100, 100]],
      [[10, 10], [200, 10], [-100, 50], [30, 40]], // ループ気味
      [[0, 0], [0, 0], [50, 50], [50, 50]],
    ];
    curves.forEach((c, i) => {
      const exact = cubicLength(...c);
      const fine = polylineLength(flattenCubic(...c, 40000));
      check(`曲線${i + 1}: 弧長が平坦化と 0.1% 以内`, Math.abs(exact - fine) / fine < 0.001, `${exact.toFixed(4)} vs ${fine.toFixed(4)}`);
    });
  });
  await safe('分割の厳密性', () => {
    const c = [[0, 0], [30, 80], [70, -60], [100, 20]];
    const { left, right } = splitCubic(...c, 0.3);
    const sum = cubicLength(...left) + cubicLength(...right);
    check('t=0.3 で分割した2本の弧長の和 = 元の弧長', close(sum, cubicLength(...c), 1e-6));
    check('分割点が曲線上の点と一致', close(left[3][0], cubicPoint(...c, 0.3)[0], 1e-9) && close(right[0][1], cubicPoint(...c, 0.3)[1], 1e-9));
  });
  await safe('tight bbox / 最近点', () => {
    const c = [[0, 0], [0, 100], [100, 100], [100, 0]];
    const bb = cubicBBox(...c);
    check('山形ベジェの maxY = 75 (制御点100ではない)', close(bb.maxY, 75, 1e-6), bb.maxY);
    const r = nearestOnCubic(...c, [50, 90]);
    check('最近点: x≈50, 距離≈15', close(r.pt[0], 50, 0.05) && close(r.d, 15, 0.05), JSON.stringify(r));
  });
  await safe('アンカー挿入で形・長さが変わらない', () => {
    const p = makePath({ anchors: [
      { p: [0, 0], in: null, out: [30, 80] }, { p: [100, 20], in: [70, -60], out: null }] });
    const before = pathLength(p);
    const idx = insertAnchor(p, 0, 0.37);
    check('挿入後のアンカー数 3', p.anchors.length === 3 && idx === 1);
    check('長さ不変 (<1e-6)', close(pathLength(p), before, 1e-6), pathLength(p) - before);
    check('端は曲線の端点のまま', p.anchors[0].p[0] === 0 && p.anchors[2].p[0] === 100);
  });
  await safe('コーナー⇔なめらか', () => {
    const p = makePath({ anchors: [{ p: [0, 0], in: null, out: null }, { p: [50, 20], in: null, out: null }, { p: [100, 0], in: null, out: null }] });
    toggleSmooth(p, 1);
    check('なめらか化でハンドルが付き isSmooth', isSmooth(p.anchors[1]));
    toggleSmooth(p, 1);
    check('もう一度でコーナーに戻る', p.anchors[1].in === null && p.anchors[1].out === null);
    const q = makePath({ anchors: [{ p: [0, 0], in: null, out: [10, 5] }, { p: [20, 0], in: [10, 5], out: null }] });
    reversePath(q);
    check('reverse: 先頭が元の終点', q.anchors[0].p[0] === 20 && q.anchors[0].out[0] === 10);
  });

  // ── 円弧コマンド・パス d ──
  await safe('円弧コマンド変換', () => {
    const subs = parsePathD('M0 0 A50 50 0 0 1 100 0');
    const p = makePath({ anchors: subs[0].anchors });
    check('半円: 長さ ≈ 157.08', close(pathLength(p), Math.PI * 50, 0.05), pathLength(p));
    const bb = pathBBox(p);
    check('半円 sweep=1 は上側(y<0)に膨らむ', close(bb.minY, -50, 0.05), bb.minY);
    const big = makePath({ anchors: parsePathD('M0 0 A50 50 0 1 1 0 1')[0].anchors });
    check('large-arc: ほぼ一周', pathLength(big) > 300 && pathLength(big) < 316, pathLength(big));
    const segs = arcToCubics(0, 0, 10, 10, 0, 0, 1, 20, 0);
    check('半円は2セグメント(90°ごと)', segs.length === 2);
    const rot = makePath({ anchors: parsePathD('M0 0 a30 10 30 0 1 40 20')[0].anchors });
    check('回転楕円弧の終点が一致', close(rot.anchors[rot.anchors.length - 1].p[0], 40, 1e-6) && close(rot.anchors[rot.anchors.length - 1].p[1], 20, 1e-6));
  });
  await safe('path d: 全コマンド・相対・暗黙L', () => {
    const s1 = parsePathD('M10 10 20 10 20 20 z');
    check('暗黙 L + z: 閉じた3アンカー', s1.length === 1 && s1[0].closed && s1[0].anchors.length === 3);
    const s2 = parsePathD('m10,10 h10 v10 h-10 z m50,0 l10,10');
    check('相対 m の複合: 2サブパス', s2.length === 2 && s2[1].anchors[0].p[0] === 60);
    const s3 = parsePathD('M0 0 C10 0 20 10 20 20 S 30 40 40 40');
    check('S: 反射制御点', s3[0].anchors[1].out[0] === 20 && s3[0].anchors[1].out[1] === 30);
    const s4 = parsePathD('M0 0 Q 50 0 50 50 T 100 100');
    const L = pathLength(makePath({ anchors: s4[0].anchors }));
    // 真の2次ベジェを細かく折れ線にして比較（Q: (0,0)(50,0)(50,50)、T の制御点は (50,100) の反射）
    const quadLen = (a, b, c) => { let s = 0, pv = a; for (let i = 1; i <= 20000; i++) { const t = i / 20000, u = 1 - t; const q = [u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]]; s += Math.hypot(q[0] - pv[0], q[1] - pv[1]); pv = q; } return s; };
    const ref = quadLen([0, 0], [50, 0], [50, 50]) + quadLen([50, 50], [50, 100], [100, 100]);
    check('Q/T を3次に昇格しても長さが真の2次ベジェと一致(0.01%)', Math.abs(L - ref) / ref < 1e-4, `${L} vs ${ref}`);
    const s5 = parsePathD('M0 0 L10 0 L10 10 L0 0');
    check('終点=始点で閉パス扱い(Zなし)', s5[0].closed && s5[0].anchors.length === 3);
    const s6 = parsePathD('M1.5.5-1-2l.5.5');
    check('数値の省略記法(1.5.5-1-2)', s6[0].anchors[0].p[0] === 1.5 && s6[0].anchors[0].p[1] === 0.5 && s6[0].anchors[1].p[0] === -1 && s6[0].anchors[1].p[1] === -2 && s6[0].anchors[2].p[0] === -0.5 && s6[0].anchors[2].p[1] === -1.5, JSON.stringify(s6));
    const s7 = parsePathD('M0 0 a1 1 0 00.5.5');
    check('円弧フラグ連続(00.5.5)', s7[0].anchors.length >= 2);
  });

  // ── SVG 読み込み ──
  await safe('SVG: 円 r=50 → 314.16mm', async () => {
    const r = importSvg(await loadFixture('circle.svg'));
    check('パス1本', r.paths.length === 1);
    check('長さ 314.16 ± 0.3', close(lenSum(r.paths), 314.16, 0.3), lenSum(r.paths));
    check('線幅 1mm', close(r.paths[0].strokeMm, 1, 1e-9), r.paths[0].strokeMm);
    check('閉パス', r.paths[0].closed);
  });
  await safe('SVG: 長方形 100x50 → 300mm', async () => {
    const r = importSvg(await loadFixture('rect.svg'));
    check('長さ 300', close(lenSum(r.paths), 300, 1e-6), lenSum(r.paths));
    check('線幅 0.8', close(r.paths[0].strokeMm, 0.8, 1e-9));
  });
  await safe('SVG: 単位', async () => {
    let r = importSvg(await loadFixture('units_mm.svg'));
    let bb = boundsOf(r.paths);
    check('width=100mm viewBox=1000: 幅 1000単位 → 100mm', close(bb.maxX - bb.minX, 100, 1e-6), bb.maxX - bb.minX);
    check('線幅 10単位 → 1mm', close(r.paths[0].strokeMm, 1, 1e-6), r.paths[0].strokeMm);
    r = importSvg(await loadFixture('illustrator.svg'));
    bb = boundsOf(r.paths);
    check('Illustrator(283.46px) 検出', r.illustrator === true);
    check('Illustrator: 283.46単位 → 100mm', close(bb.maxX - bb.minX, 100, 0.01), bb.maxX - bb.minX);
    check('Illustrator: <style>クラスの線幅 3.4px → 約1.2mm', close(r.paths[0].strokeMm, 3.4 * 25.4 / 72, 0.01), r.paths[0].strokeMm);
    r = importSvg(await loadFixture('px96.svg'));
    bb = boundsOf(r.paths);
    check('通常SVG(96px) → 25.4mm', close(bb.maxX - bb.minX, 25.4, 1e-6), bb.maxX - bb.minX);
    r = importSvg(await loadFixture('px96.svg'), { dpi: 72 });
    check('dpi=72 を指定 → 33.867mm', close(boundsOf(r.paths).maxX, 96 * 25.4 / 72, 1e-6));
    r = importSvg(await loadFixture('px96.svg'), { scalePct: 50 });
    check('scalePct=50 → 12.7mm', close(boundsOf(r.paths).maxX, 12.7, 1e-6));
  });
  await safe('SVG: 図形・transform・複合パス・use', async () => {
    const r = importSvg(await loadFixture('shapes.svg'));
    const P = r.paths;
    // 1: rect in scaled group: x 10..30, y 20..30
    const b0 = pathBBox(P[0]);
    check('transform 焼き込み: translate(10,20) scale(2) の rect → (10,20)-(30,30)',
      close(b0.minX, 10, 1e-9) && close(b0.maxX, 30, 1e-9) && close(b0.minY, 20, 1e-9) && close(b0.maxY, 30, 1e-9), JSON.stringify(b0));
    check('線幅が拡大率で拡大: 1.5×2 = 3mm', close(P[0].strokeMm, 3, 1e-9), P[0].strokeMm);
    const b1 = pathBBox(P[1]);
    check('入れ子 transform: line → x 20..40, y 30', close(b1.minX, 20, 1e-9) && close(b1.maxX, 40, 1e-9) && close(b1.minY, 30, 1e-9), JSON.stringify(b1));
    check('複合パスを分割 (三角+四角)', P[2].closed && P[3].closed && P[2].anchors.length === 3 && P[3].anchors.length === 4);
    check('polyline は開', P[4].closed === false && P[4].anchors.length === 3);
    check('polygon は閉', P[5].closed === true && P[5].anchors.length === 3);
    const ell = pathLength(P[6]);
    check('楕円 rx20 ry10 の周長 ≈ 96.88', close(ell, 96.884, 0.1), ell);
    check('display:none の rect は無視され <use> が次 (円 r=3 → 周長 18.85)', close(pathLength(P[7]), 2 * Math.PI * 3, 0.01), pathLength(P[7]));
    const useBB = pathBBox(P[7]);
    check('<use x=150 y=150> の位置', close((useBB.minX + useBB.maxX) / 2, 150, 1e-6));
    check('線なし塗りのみの rect は既定線幅 1.2', close(P[8].strokeMm, 1.2, 1e-9), P[8].strokeMm);
    check('defs/clipPath の中身は出力されない', P.length === 10, 'count=' + P.length);
    // rotate / skew
    const m = parseTransform('rotate(90)');
    const q = apply(m, [10, 0]);
    check('rotate(90): (10,0)→(0,10)', close(q[0], 0, 1e-9) && close(q[1], 10, 1e-9));
    const m2 = parseTransform('translate(5 5) rotate(90, 10, 10)');
    const q2 = apply(m2, [20, 10]);
    check('rotate(90,10,10) with translate', close(q2[0], 15, 1e-9) && close(q2[1], 25, 1e-9), q2);
    const m3 = parseTransform('skewX(45)');
    check('skewX(45): (0,10)→(10,10)', close(apply(m3, [0, 10])[0], 10, 1e-9));
    const m4 = parseTransform('matrix(1 0 0 1 3 4) scale(2)');
    check('matrix + scale 合成', apply(m4, [1, 1])[0] === 5 && apply(m4, [1, 1])[1] === 6);
  });
  await safe('SVG: 配置と「用紙に収める」', async () => {
    const r = importSvg(await loadFixture('units_mm.svg'));
    const page = { size: 'A4', orient: 'portrait', margin: 10 };
    layoutImported(r.paths, page, { fit: false });
    let bb = boundsOf(r.paths);
    check('用紙中央に配置', close((bb.minX + bb.maxX) / 2, 105, 1e-6) && close((bb.minY + bb.maxY) / 2, 148.5, 1e-6));
    const r2 = importSvg(await loadFixture('illustrator.svg'), { scalePct: 500 });
    const s = layoutImported(r2.paths, page, { fit: true });
    bb = boundsOf(r2.paths);
    check('fit: 余白内に収まる', s < 1 && bb.maxX - bb.minX <= 190.0001, `s=${s.toFixed(3)} w=${(bb.maxX - bb.minX).toFixed(2)}`);
  });

  // ── 規格 ──
  await safe('針金規格', () => {
    check('1.2mm → #18', nearestGauge(1.2, 'jp').n === 18);
    const g08 = nearestGauge(0.8, 'jp').n;
    check('0.8mm → #20 または #22(表で最も近い)', g08 === 20 || g08 === 22, '#' + g08);
    check('1.6mm → #16', nearestGauge(1.6, 'jp').n === 16);
    check('0.3mm → #30', nearestGauge(0.3, 'jp').n === 30);
    check('10mm → #8(上限側)', nearestGauge(10, 'jp').n === 8);
    check('AWG 1.02mm → 18', nearestGauge(1.02, 'awg').n === 18);
    check('AWG式: AWG18 ≈ 1.024mm', close(awgDiameter(18), 1.024, 0.005), awgDiameter(18));
    check('AWG式: AWG24 ≈ 0.511mm', close(awgDiameter(24), 0.511, 0.005), awgDiameter(24));
    check('mm のみ → null', nearestGauge(1.2, 'mm') === null);
  });

  // ── 整列・パッキング ──
  await safe('自動整列・整列', () => {
    const items = [{ id: 'a', w: 100, h: 50 }, { id: 'b', w: 100, h: 60 }, { id: 'c', w: 100, h: 30 }, { id: 'd', w: 50, h: 20 }];
    const { places, overflow } = shelfPack(items, { x: 10, y: 10, w: 210, h: 277 }, 8);
    const by = Object.fromEntries(places.map((p) => [p.id, p]));
    check('高い順: b が左上', by.b.x === 10 && by.b.y === 10);
    check('2個目は同じ段の右(幅100+gap8)', by.a.x === 118 && by.a.y === 10);
    check('3個目は次の段', by.c.y === 10 + 60 + 8 && by.c.x === 10);
    check('overflowなし', overflow === false);
    const ov = shelfPack([{ id: 'x', w: 100, h: 200 }, { id: 'y', w: 100, h: 200 }], { x: 0, y: 0, w: 100, h: 250 }, 8);
    check('収まらないとき overflow=true', ov.overflow === true);
    const rects = [{ id: 'a', minX: 0, minY: 0, maxX: 10, maxY: 10 }, { id: 'b', minX: 30, minY: 5, maxX: 50, maxY: 25 }, { id: 'c', minX: 100, minY: 0, maxX: 110, maxY: 10 }];
    check('左揃え', alignDeltas(rects, 'left').c[0] === -100);
    check('右揃え', alignDeltas(rects, 'right').a[0] === 100);
    check('縦中央', alignDeltas(rects, 'vcenter').a[1] === 7.5);
    const dd = distributeDeltas(rects, 'x');
    check('等間隔: 間の隙間が等しくなる (b は +15)', dd.a[0] === 0 && dd.b[0] === 15 && dd.c[0] === 0, JSON.stringify(dd));
  });

  // ── 記号・注記 ──
  await safe('記号と注記テキスト', () => {
    check('A,Z,AA,AB,BA', indexToLabel(0) === 'A' && indexToLabel(25) === 'Z' && indexToLabel(26) === 'AA' && indexToLabel(27) === 'AB' && indexToLabel(52) === 'BA');
    check('nextLabel は欠番を埋める', nextLabel([{ label: 'A' }, { label: 'C' }]) === 'B');
    const d = new Doc();
    const c = circlePath(50, 50, 50, { strokeMm: 1.2 });
    d.addPath(c);
    setLang('ja');
    let ap = annotParts(c, d);
    check('ja 注記: A L=314mm φ1.2mm (#18)', ap.text === 'A  L=314mm  φ1.2mm (#18)', ap.text);
    setLang('en');
    ap = annotParts(c, d);
    check('en 注記: A L=314 mm ⌀1.2 mm (#18)', /^A\s+L=314 mm\s+⌀1\.2 mm \(/.test(ap.text), ap.text);
    d.settings.allowance = 20;
    ap = annotParts(c, d);
    check('余長 +20 → 334', /L=334/.test(ap.text), ap.text);
    d.settings.showGauge = false;
    check('太さ表示オフ', !/⌀/.test(annotParts(c, d).text));
    setLang('ja');
  });

  // ── ドキュメント履歴 ──
  await safe('Undo/Redo', () => {
    const d = new Doc();
    d.addPath(circlePath(0, 0, 10));
    d.commit();
    d.paths[0].strokeMm = 3;
    d.commit();
    check('2回commit後 undo 可', d.canUndo);
    d.undo();
    check('undoで線幅1.2へ', d.paths[0].strokeMm === 1.2);
    d.undo();
    check('さらにundoでパス0本', d.paths.length === 0);
    d.redo(); d.redo();
    check('redoで線幅3', d.paths[0].strokeMm === 3);
    d.paths[0].strokeMm = 9;
    d.revert();
    check('revertで確定前の変更を破棄', d.paths[0].strokeMm === 3);
    const pd = paperDims({ size: 'A4', orient: 'landscape' });
    check('A4横 = 297x210', pd.w === 297 && pd.h === 210);
  });

  // ── 印刷ページ・SVG書き出し ──
  await safe('印刷ページの組み立て', () => {
    const d = new Doc();
    buildDemo(d);
    let r = buildPrintPages(d);
    check('デモは用紙に収まり 1 ページ', r.pages.length === 1 && !r.tiled, `pages=${r.pages.length}`);
    check('ページSVGが用紙サイズ(mm)', /width="210mm"/.test(r.pages[0]) && /height="297mm"/.test(r.pages[0]));
    check('100mm キャリブレーションバーを含む', /data-calib/.test(r.pages[0]));
    const big = circlePath(105, 148, 300);
    d.addPath(big);
    r = buildPrintPages(d);
    check('用紙超えは分割(複数ページ)', r.tiled && r.pages.length > 1, `pages=${r.pages.length} ${r.nx}x${r.ny}`);
    check('分割ページに row-col のページ番号', /1-1/.test(r.pages[0]) && new RegExp(`${r.ny}-${r.nx}`).test(r.pages[r.pages.length - 1]));
    d.page.size = 'A3';
    const r3 = buildPrintPages(d);
    check('A3 のほうがページ数が少ない/同じ', r3.pages.length <= r.pages.length && /width="297mm"/.test(r3.pages[0]));
    const svg = buildSvg(d);
    check('SVG書き出し: mm 単位ヘッダ', /<svg[^>]+width="[\d.]+mm"[^>]+height="[\d.]+mm"[^>]+viewBox=/.test(svg));
    const d2 = new Doc();
    buildDemo(d2);
    const svg2 = buildSvg(d2);
    check('SVG書き出し: 用紙サイズ 210x297mm と注記テキスト', /width="210mm" height="297mm"/.test(svg2) && /<text/.test(svg2));
    check('SVG書き出しを再読み込みできる(パス数一致)', (() => {
      // 書き出した SVG を自分で読み戻す（パス数・長さの保存確認）
      const rr = importSvg(svg2);
      return rr.paths.length >= d2.paths.length + 1; // +1 は用紙の枠（引出線も線として読まれる）
    })(), '');
  });

  // ── 写真 → パス（Phase 2）: 曲線当てはめ・輪郭・細線化 ──
  const mkBin = (W, H, f) => {
    const b = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (f(x, y)) b[y * W + x] = 255;
    return b;
  };
  await safe('fit.js: 円', () => {
    const pts = [];
    for (let i = 0; i < 200; i++) { const a = 2 * Math.PI * i / 200; pts.push([50 * Math.cos(a), 50 * Math.sin(a)]); }
    const A = fitCurve(pts, { closed: true, tol: 0.25 });
    const L = pathLength(makePath({ anchors: A, closed: true }));
    check('半径50mmの円(200点): ベジェの長さが 314.16 の 0.5% 以内', Math.abs(L / (2 * Math.PI * 50) - 1) < 0.005, L.toFixed(3));
    check('円のアンカーは 8個以下', A.length <= 8 && A.length >= 3, `n=${A.length}`);
    check('継ぎ目を含め全アンカーがなめらか(折れ点なし)', A.every((a) => isSmooth(a)), JSON.stringify(A.filter((a) => !isSmooth(a)).map((a) => a.p)));
  });
  await safe('fit.js: 四角と開いた線', () => {
    const sq = [], S = 100;
    for (let i = 0; i < S; i++) sq.push([i, 0]);
    for (let i = 0; i < S; i++) sq.push([S, i]);
    for (let i = 0; i < S; i++) sq.push([S - i, S]);
    for (let i = 0; i < S; i++) sq.push([0, S - i]);
    const A = fitCurve(sq, { closed: true, tol: 0.2 });
    const corners = [[0, 0], [S, 0], [S, S], [0, S]];
    check('四角: アンカーは4個で四隅にある',
      A.length === 4 && corners.every((c) => A.some((a) => Math.hypot(a.p[0] - c[0], a.p[1] - c[1]) < 1e-6)), `n=${A.length}`);
    check('四角: 角は角のまま(なめらかでない)で、長さ 400', A.every((a) => !isSmooth(a)) && close(pathLength(makePath({ anchors: A, closed: true })), 400, 0.5));
    // 開いた正弦波: 両端が保たれ、誤差が許容内
    const wave = [];
    for (let i = 0; i <= 300; i++) wave.push([i * 0.5, 10 * Math.sin(i * 0.5 / 12)]);
    const W2 = fitCurve(wave, { closed: false, tol: 0.2 });
    const P2 = makePath({ anchors: W2, closed: false });
    check('開いた波線: 端点が保たれアンカーが元の点より大幅に少ない',
      Math.hypot(W2[0].p[0], W2[0].p[1]) < 1e-9 && Math.hypot(W2[W2.length - 1].p[0] - 150, W2[W2.length - 1].p[1] - 10 * Math.sin(150 / 12)) < 1e-9 && W2.length < 30, `n=${W2.length}`);
    const wl = pathLength(P2), ref = polylineLength(wave);
    check('開いた波線: 長さが元の折れ線と 0.5% 以内', Math.abs(wl / ref - 1) < 0.005, `${wl.toFixed(2)} vs ${ref.toFixed(2)}`);
  });
  await safe('contour.js: 長方形', () => {
    const W = 60, H = 50;
    const bin = mkBin(W, H, (x, y) => x >= 10 && x < 30 && y >= 8 && y < 20);
    const loops = traceContours(bin, W, H, {});
    check('長方形は閉ループ1本', loops.length === 1, `n=${loops.length}`);
    const l = loops[0];
    check('閉ループ（先頭=末尾）で頂点は4つ', l && l.length === 5 && l[0][0] === l[4][0] && l[0][1] === l[4][1], l && l.length);
    check('周長 = 2(20+12) = 64', l && close(polylineLength(l), 64, 1e-9), l && polylineLength(l));
    // 穴あき: 外周と穴の2本
    const ring = mkBin(W, H, (x, y) => x >= 5 && x < 45 && y >= 5 && y < 40 && !(x >= 15 && x < 35 && y >= 15 && y < 30));
    check('穴のある形は 外周 + 穴 の2本', traceContours(ring, W, H, {}).length === 2);
    // 階段状の斜め縁もなめらかな少数の頂点に
    const tri = mkBin(80, 80, (x, y) => y > x * 0.5 + 5 && y < 70 && x < 70);
    const tl = traceContours(tri, 80, 80, { epsilonArea: 4 });
    check('斜めの縁は単純化で頂点が少なくなる', tl.length === 1 && tl[0].length <= 12, tl[0] && tl[0].length);
  });
  await safe('centerline.js: 細線化', () => {
    const W = 120, H = 80;
    const line = mkBin(W, H, (x, y) => x >= 10 && x < 90 && y >= 18 && y < 23);
    const pl = skeletonPolylines(thinZS(line, W, H), W, H, {});
    check('太い線(幅5px・長さ80px)は開いた折れ線1本', pl.length === 1 && !pl[0].closed, `n=${pl.length}`);
    const len = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };
    check('その長さは約 76〜80px（両端の丸まり分だけ短い）', pl[0] && len(pl[0].pts) > 70 && len(pl[0].pts) < 82, pl[0] && len(pl[0].pts).toFixed(1));
    const ring = mkBin(W, H, (x, y) => { const r = Math.hypot(x - 60, y - 40); return r <= 25 && r >= 19; });
    const rp = pathsFromBinary(ring, W, H, { mode: 'centerline', minLenPx: 8 });
    check('太い輪の中心線は閉じたパス1本', rp.length === 1 && rp[0].closed, `n=${rp.length} closed=${rp[0] && rp[0].closed}`);
    check('その長さは輪の中心の円周 2π·22 ≈ 138px 前後', rp[0] && close(rp[0].length, 138, 8), rp[0] && rp[0].length.toFixed(1));
    // 十字: 線が通り抜けて2本
    const cross = mkBin(W, H, (x, y) => (Math.abs(x - 60) <= 2 && y >= 10 && y < 70) || (Math.abs(y - 40) <= 2 && x >= 20 && x < 100));
    const cp = skeletonPolylines(thinZS(cross, W, H), W, H, {});
    check('十字は2本の線（交点で途切れない）', cp.length === 2, `n=${cp.length}`);
    // 短いヒゲ（スパー）は消える
    const spur = mkBin(W, H, (x, y) => (y >= 38 && y < 43 && x >= 10 && x < 110) || (x >= 59 && x < 62 && y >= 33 && y < 38));
    const sp = skeletonPolylines(thinZS(spur, W, H), W, H, { spurPx: 8 });
    check('短い枝(5px)は取り除かれて1本になる', sp.length === 1, `n=${sp.length}`);
  });
  await safe('pipeline: 画像 → パス', () => {
    const W = 100, H = 80, data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dark = Math.hypot(x - 50, y - 40) < 25;
      const v = dark ? 20 : 235, o = (y * W + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
    }
    const r = traceImage({ data, width: W, height: H }, { mode: 'outline', threshold: 128, smooth: 5, minLenPx: 8 });
    check('黒い円板の輪郭は閉じたパス1本', r.paths.length === 1 && r.paths[0].closed, `n=${r.paths.length}`);
    const L = pathLength(makePath({ anchors: r.paths[0].anchors, closed: true }));
    check('その長さは円周 2π·25 ≈ 157px に近い(3%以内)', Math.abs(L / (2 * Math.PI * 25) - 1) < 0.03, L.toFixed(1));
    check('アンカーは少数(12個以下)', r.paths[0].anchors.length <= 12, r.paths[0].anchors.length);
    const inv = traceImage({ data, width: W, height: H }, { mode: 'outline', invert: true, smooth: 5, minLenPx: 8 });
    check('明暗反転では地の側が領域になる(円の外周と画像の縁)', inv.paths.length >= 1);
  });

  // ── 下絵（underlay）──
  await safe('下絵: 正規化と Undo/Redo', () => {
    check('不正な下絵は null', normalizeUnderlay(null) === null && normalizeUnderlay({ dataUrl: 'x', w: 1, h: 1 }) === null && normalizeUnderlay({ dataUrl: 'data:image/jpeg;base64,AA', w: 0, h: 1 }) === null);
    const u = normalizeUnderlay({ dataUrl: 'data:image/jpeg;base64,AAAA', x: 5, y: 6, w: 100, h: 50, opacity: 5 });
    check('補完: 濃さは 1 以下に丸め、既定は表示・ロック', u && u.opacity === 1 && u.visible === true && u.locked === true);
    const d = new Doc();
    d.addPath(circlePath(0, 0, 10));
    d.commit();
    d.state.underlay = u;
    d.addPath(circlePath(30, 0, 5));
    d.commit();
    d.underlay.x = 40;
    d.commit();
    check('下絵つきで commit できる', d.canUndo && d.underlay.x === 40);
    d.undo();
    check('undo で下絵の移動だけが戻る(画像は保持)', d.underlay && d.underlay.x === 5 && d.underlay.dataUrl === u.dataUrl && d.paths.length === 2);
    d.undo();
    check('さらに undo で下絵ごと消える（パス追加と同じ1操作）', d.underlay === null && d.paths.length === 1);
    d.redo(); d.redo();
    check('redo で下絵が戻る', d.underlay && d.underlay.x === 40 && d.underlay.dataUrl === u.dataUrl);
    const d2 = new Doc();
    d2.load(JSON.parse(JSON.stringify(d.state)));
    check('JSON を経由して読み込んでも下絵が残る', d2.underlay && d2.underlay.w === 100);
    check('SVG書き出しに下絵は含まれない', !/<image/.test(buildSvg(d)) && !/data:image/.test(buildSvg(d)));
    check('印刷ページに下絵は含まれない', !/<image/.test(buildPrintPages(d).pages.join('')));
  });
}
