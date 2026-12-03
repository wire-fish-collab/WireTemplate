// cases.js — テストケース本体（ブラウザの test.html と node の run.mjs で共用）
//
// runAll(report, loadFixture): report(name, ok, detail) を1件ごとに呼ぶ。
// loadFixture(name) は test/fixtures/<name> の文字列を返す Promise。
// DOMParser が必要な SVG 読み込みのテストは、node では xmlshim の簡易版で動かす。

import { cubicLength, flattenCubic, polylineLength, splitCubic, cubicBBox, cubicPoint, nearestOnCubic } from '../js/geom/bezier.js';
import { arcToCubics, parsePathD } from '../js/io/pathd.js';
import { importSvg, layoutImported, boundsOf, parseSvgText, finalizeImport, applyWireTemplateImport } from '../js/io/svgimport.js';
import { saveFile, isTouchDevice } from '../js/io/savefile.js';
import { nearestGauge, awgDiameter, wrapTurnLength } from '../js/geom/gauge.js';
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
import { normalizeUnderlay, normalizeState, underlayCornerScale, fitUnderlay } from '../js/model/doc.js';
import { cubicPoint as cpt } from '../js/geom/bezier.js';
import { planFillet, applyFillet, cornerSegs, isStraightSeg, arcToBeziers, radiusFromTangentPoint, radiusFromTangentDist, cornerGeometry } from '../js/geom/fillet.js';
import { extendEnd, joinEnds, endTangent } from '../js/geom/ends.js';
import { polylinePath, nearestOnPath } from '../js/model/path.js';
import {
  safeArea, pageMargins, contentBox, designArea, correctionFactor, clampMeasured, planSinglePage,
  getSafe, defaultSafe, isIOSDevice, clampSafe, SAFE_DEFAULT, SAFE_MIN, SAFE_MAX, PAGE_SLACK, MIN_MARGIN, DEFAULT_MARGIN,
  pageBox, clampSlack, slackOf, SLACK_MAX, SLACK_DEFAULT_IOS, offsetShift,
} from '../js/print/safe.js';
import { planPages, TILE, correctionPercent, buildTestPage } from '../js/print/print.js';
import { contentBounds, renderContent } from '../js/render/render.js';
import { estimateTextWidth } from '../js/util.js';

const close = (a, b, tol) => Math.abs(a - b) <= tol;
const S0 = { left: 15, right: 15, top: 20, bottom: 20 };   // 標準の安全余白（端末の保存値に左右されないよう、テストでは明示的に渡す）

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

  // ── SVG の文字（<text>）読み込み ──
  await safe('SVG読込: 文字（Illustrator 形式: <style> のクラスと matrix）', async () => {
    const r = importSvg(await loadFixture('text_illustrator.svg'));
    check('パス1本・文字2個', r.paths.length === 1 && r.texts.length === 2, `p=${r.paths.length} t=${r.texts.length}`);
    const a = r.texts[0], k = 25.4 / 72;
    check('2つの tspan（y が違う）は改行つきの 1 つのテキスト', a && a.text === 'Hello\nWorld', JSON.stringify(a));
    check('位置は matrix(…20 30) を 72dpi で mm 換算', a && close(a.x, 20 * k, 1e-3) && close(a.y, 30 * k, 1e-3), `${a.x},${a.y}`);
    check('font-size:12px（クラス .st2）→ 12 × 25.4/72 = 4.23mm', a && close(a.size, 12 * k, 0.01), a.size);
    const b = r.texts[1];
    check('入れ子の g transform: translate(50 100) scale(2) + matrix(.. 10 20)', b && b.text === 'Big' && close(b.x, (50 + 2 * 10) * k, 1e-3) && close(b.y, (100 + 2 * 20) * k, 1e-3), JSON.stringify(b));
    check('拡大率が font-size にも掛かる（17 × 2 × 25.4/72）と塗りの色', b && close(b.size, 34 * k, 0.01) && b.color === '#ff0000', JSON.stringify(b));
    const r0 = importSvg(await loadFixture('text_illustrator.svg'), { texts: false });
    check('texts:false なら文字は読まない（件数は textCount に残る）', r0.texts.length === 0 && r0.textCount === 2 && r0.paths.length === 1);
    // 配置: 文字も含めて用紙の中央へ。同じ変換が掛かる
    const pg = { size: 'A4', orient: 'portrait', margin: 20 };
    const bbBefore = boundsOf(r.paths, r.texts);
    layoutImported(r.paths, pg, { fit: false }, r.texts);
    const bbAfter = boundsOf(r.paths, r.texts);
    check('layoutImported: 文字ごと用紙の中央（大きさは変わらない）', close((bbAfter.minX + bbAfter.maxX) / 2, 105, 1e-6) && close(bbAfter.maxX - bbAfter.minX, bbBefore.maxX - bbBefore.minX, 1e-6));
  });
  await safe('SVG読込: 文字（Inkscape 形式: tspan・text-anchor・dy）', async () => {
    const r = importSvg(await loadFixture('text_inkscape.svg'));
    check('パス1本・文字3個', r.paths.length === 1 && r.texts.length === 3, `p=${r.paths.length} t=${r.texts.length}`);
    const a = r.texts[0];
    check('sodipodi:role=line の tspan は 1 つの 2 行テキスト', a && a.text === 'Line one\nLine two', JSON.stringify(a));
    check('位置は translate(10,20) + (10,20) = (20,40)mm、大きさ 5.29mm、色 #ff0000', a && close(a.x, 20, 1e-3) && close(a.y, 40, 1e-3) && close(a.size, 5.29, 0.01) && a.color === '#ff0000', JSON.stringify(a));
    const c = r.texts[1];
    check('text-anchor:middle → 文字幅の半分だけ左へ（x は 110 より小さく、中心が 110）', c && c.text === 'Center' && close(c.x, 110 - estimateTextWidth('Center', 8) / 2, 1e-6) && close(c.y, 70, 1e-6) && c.color === '#0000ff', JSON.stringify(c));
    const d = r.texts[2];
    check('dy のある tspan は次の行（font-size 属性 4）', d && d.text === 'A\nB' && close(d.size, 4, 1e-6) && close(d.x, 40, 1e-3) && close(d.y, 100, 1e-3), JSON.stringify(d));
  });

  // ── SVG 書き出し → 読み込みの往復 ──
  await safe('SVG往復: メタデータ付きの書き出しを復元', async () => {
    setLang('ja');
    const d = new Doc();
    buildDemo(d);
    d.addText({ text: 'memo\nline2', x: 30, y: 250, size: 5, color: '#aa3300' });
    d.settings.showSummary = true;
    d.paths[1].annot = { dx: 5.5, dy: -12 };
    const svg = buildSvg(d);
    for (const id of ['wt_paths', 'wt_annotations', 'wt_title', 'wt_summary', 'wt_texts', 'wt_frame']) check(`書き出し: <g id="${id}"> がある`, svg.includes(`<g id="${id}">`));
    check('書き出し: path に id / data-wt-label / data-wt-stroke', /<path id="wt_p_A" data-wt-label="A" data-wt-stroke="1\.6" d=/.test(svg));
    check('書き出し: <metadata id="wiretemplate"> に CDATA の JSON（format/version）', /<metadata id="wiretemplate"><!\[CDATA\[\{"format":"wiretemplate-svg","version":1,"project":/.test(svg) && !/data:image/.test(svg));
    const parsed = parseSvgText(svg);
    check('素読みでも注記・枠・一覧表はパスにならない（針金4本だけ）', parsed.paths.length === 4 && parsed.paths.map((p) => p.label).join('') === 'ABCD', parsed.paths.map((p) => p.label).join());
    check('メタデータが見つかる', parsed.wt && parsed.wt.project.paths.length === 4 && parsed.wt.project.texts.length === 1);
    const d2 = new Doc();
    const res = applyWireTemplateImport(d2, parsed.wt.project);
    check('復元: 針金4本・文字1個・振り直しなし', d2.paths.length === 4 && d2.texts.length === 1 && res.relabeled === 0 && res.paths === 4 && res.texts === 1);
    check('復元: 記号が同じ', d2.paths.map((p) => p.label).join('') === 'ABCD');
    check('復元: 長さが元と 0.01mm 以内', d.paths.every((p, i) => close(pathLength(p), pathLength(d2.paths[i]), 0.01)));
    check('復元: 線幅・色・閉じ・注記の位置', d.paths.every((p, i) => { const q = d2.paths[i]; return p.strokeMm === q.strokeMm && p.color === q.color && p.closed === q.closed && p.annot.dx === q.annot.dx && p.annot.dy === q.annot.dy; }));
    check('復元: 文字の内容・位置・大きさ・色', (() => { const a = d.texts[0], b = d2.texts[0]; return a.text === b.text && a.x === b.x && a.y === b.y && a.size === b.size && a.color === b.color; })());
    check('復元: 空の文書なら用紙・設定・タイトルも戻る', d2.page.size === d.page.size && d2.settings.showSummary === true && d2.title.title === d.title.title && d2.title.author === d.title.author && d2.title.url === d.title.url && d2.title.desc === d.title.desc);
    check('復元: id は新しく振り直す（衝突しない）', new Set([...d2.paths, ...d2.texts].map((x) => x.id)).size === 5);
    check('復元: 注記の文字は同じ（長さ表示が一致）', annotParts(d.paths[0], d).text === annotParts(d2.paths[0], d2).text);
    // 記号の衝突: 既存の A〜D があれば E〜H に付け直し、タイトルは既存を優先
    const d3 = new Doc();
    buildDemo(d3);
    d3.title.title = '';
    d3.title.author = 'someone';
    const r3 = applyWireTemplateImport(d3, parsed.wt.project);
    check('記号が重なる: 4本とも次の空き記号 E〜H に', r3.relabeled === 4 && d3.paths.slice(4).map((p) => p.label).join('') === 'EFGH', d3.paths.map((p) => p.label).join(''));
    check('タイトル: 空の欄だけ埋める（作者は既存のまま）', d3.title.title === d.title.title && d3.title.author === 'someone' && d3.title.url === d.title.url);
    check('既存の文書があるときは用紙・設定は変えない', d3.settings.showSummary === false);
    // タイトルに ]]> や < を含んでも壊れない
    const dx = new Doc();
    dx.addPath(circlePath(50, 50, 10));
    dx.title.title = 'a ]]> b <c> & "d"';
    const px = parseSvgText(buildSvg(dx));
    check('タイトルに ]]> を含んでも往復できる', px.wt && px.wt.project.title.title === dx.title.title);
  });
  await safe('SVG往復: メタデータが無い（Illustrator が id を _x5F_ に直した）SVG', async () => {
    const svg = await loadFixture('wt_illustrator.svg');
    const parsed = parseSvgText(svg);
    check('メタデータなし', parsed.wt === null);
    const r = finalizeImport(parsed, {});
    check('針金は2本だけ（枠・引出線・注記・タイトル・一覧表は読まない）', r.paths.length === 2, `n=${r.paths.length}`);
    check('記号が戻る（wt_x5F_p_x5F_A → A、wt_x5F_p_x5F_B_1_ → B）', r.paths.map((p) => p.label).join('') === 'AB', r.paths.map((p) => p.label).join());
    check('wt_texts の文字は文字として読む', r.texts.length === 1 && r.texts[0].text === 'Note', JSON.stringify(r.texts));
    check('文字の位置と大きさ（72dpi）', close(r.texts[0].x, 56.69 * 25.4 / 72, 1e-3) && close(r.texts[0].size, 11.3386 * 25.4 / 72, 1e-3), JSON.stringify(r.texts[0]));
    check('線幅は 4.5354 × 25.4/72 ≈ 1.6mm、色は #2b6cb0', close(r.paths[0].strokeMm, 1.6, 0.01) && r.paths[0].color === '#2b6cb0');
    // 素のアンダースコア版・小文字は別: wt_p_ が無い普通のパスは記号なし
    const plain = finalizeImport(parseSvgText(await loadFixture('rect.svg')), {});
    check('wt_ の id が無いパスは記号なし（従来どおり自動で振る）', plain.paths.every((p) => p.label === ''));
    // 文書へ取り込むと記号が衝突しない限り保たれる
    const doc2 = new Doc();
    for (const p of r.paths) doc2.addPath(p);
    check('addPath で記号 A, B のまま', doc2.paths.map((p) => p.label).join('') === 'AB');
  });

  // ── 保存ヘルパー（保存先を選ぶ） ──
  await safe('保存ヘルパー: picker → share → download の順で選ぶ', async () => {
    const blob = new Blob(['{"a":1}'], { type: 'application/json' });
    const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1', maxTouchPoints: 5 };
    const MACSAFARI = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', maxTouchPoints: 0 };
    check('タッチ端末の判定: iPhone / Android は true、Mac は false', isTouchDevice(IPHONE) && isTouchDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile', maxTouchPoints: 5 }) && !isTouchDevice(MACSAFARI) && !isTouchDevice(null));
    const log = [];
    const mkPicker = (err) => async (o) => {
      log.push(['picker', o.suggestedName, JSON.stringify(o.types)]);
      if (err) throw err;
      return { createWritable: async () => ({ write: async (b) => log.push(['write', b.size]), close: async () => log.push(['close']) }) };
    };
    const dl = (b, n) => log.push(['download', n]);
    let how = await saveFile(blob, 'x.wiretemplate.json', { mime: 'application/json', ext: '.json', env: { showSaveFilePicker: mkPicker(), navigator: IPHONE, download: dl } });
    check('showSaveFilePicker があれば優先（名前と種類を渡して書き込む）', how === 'picker' && log[0][0] === 'picker' && log[0][1] === 'x.wiretemplate.json' && /application\/json/.test(log[0][2]) && log.some((l) => l[0] === 'write') && log.some((l) => l[0] === 'close') && !log.some((l) => l[0] === 'download'));
    log.length = 0;
    how = await saveFile(blob, 'x.json', { mime: 'application/json', ext: '.json', env: { showSaveFilePicker: mkPicker(Object.assign(new Error('x'), { name: 'AbortError' })), navigator: null, download: dl } });
    check('picker のキャンセル（AbortError）は静かに終わり、ダウンロードしない', how === 'cancelled' && !log.some((l) => l[0] === 'download'));
    log.length = 0;
    how = await saveFile(blob, 'x.json', { mime: 'application/json', ext: '.json', env: { showSaveFilePicker: mkPicker(new Error('boom')), navigator: null, download: dl } });
    check('picker が他のエラーならダウンロードへ', how === 'downloaded' && log.some((l) => l[0] === 'download'));
    log.length = 0;
    const shared = [];
    const navOk = { ...IPHONE, canShare: (d) => d.files && d.files.length > 0 && d.files[0].type === 'image/svg+xml', share: async (d) => { shared.push(d); } };
    how = await saveFile(new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'a.svg', { mime: 'image/svg+xml', title: 'T', env: { showSaveFilePicker: null, navigator: navOk, download: dl } });
    check('iPhone: canShare が true なら navigator.share({files,title})', how === 'shared' && shared.length === 1 && shared[0].files[0].name === 'a.svg' && shared[0].title === 'T' && !log.some((l) => l[0] === 'download'));
    shared.length = 0;
    const navTextOnly = { ...IPHONE, canShare: (d) => d.files[0].type === 'text/plain', share: async (d) => { shared.push(d); } };
    how = await saveFile(blob, 'p.wiretemplate.json', { mime: 'application/json', ext: '.json', env: { showSaveFilePicker: null, navigator: navTextOnly, download: dl } });
    check('application/json が共有できない端末では text/plain として共有（ファイル名はそのまま）', how === 'shared' && shared[0].files[0].name === 'p.wiretemplate.json' && shared[0].files[0].type === 'text/plain');
    const navAbort = { ...IPHONE, canShare: () => true, share: async () => { throw Object.assign(new Error('c'), { name: 'AbortError' }); } };
    log.length = 0;
    how = await saveFile(blob, 'p.json', { mime: 'application/json', env: { showSaveFilePicker: null, navigator: navAbort, download: dl } });
    check('共有シートのキャンセルは静かに終わる', how === 'cancelled' && !log.some((l) => l[0] === 'download'));
    const navFail = { ...IPHONE, canShare: () => true, share: async () => { throw new Error('boom'); } };
    how = await saveFile(blob, 'p.json', { mime: 'application/json', env: { showSaveFilePicker: null, navigator: navFail, download: dl } });
    check('共有が他のエラーならダウンロードへ', how === 'downloaded' && log.some((l) => l[0] === 'download'));
    log.length = 0;
    const navMac = { ...MACSAFARI, canShare: () => true, share: async () => { shared.push('mac'); } };
    how = await saveFile(blob, 'p.json', { mime: 'application/json', env: { showSaveFilePicker: null, navigator: navMac, download: dl } });
    check('デスクトップ（タッチでない）は share せずダウンロード', how === 'downloaded' && !shared.includes('mac'));
    log.length = 0;
    how = await saveFile(blob, 'p.json', { mime: 'application/json', env: { showSaveFilePicker: null, navigator: { ...IPHONE, canShare: () => false, share: async () => { throw new Error('no'); } }, download: dl } });
    check('canShare が false ならダウンロード', how === 'downloaded' && log.some((l) => l[0] === 'download'));
    log.length = 0;
    how = await saveFile(blob, 'p.json', { mime: 'application/json', env: { showSaveFilePicker: null, navigator: null, download: dl } });
    check('どちらも無ければ従来のダウンロード', how === 'downloaded' && log[0][1] === 'p.json');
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
    let r = buildPrintPages(d, { safe: S0 });
    check('デモは用紙に収まり 1 ページ', r.pages.length === 1 && !r.tiled, `pages=${r.pages.length}`);
    check('ページSVGが安全域サイズ(A4: 180x257mm)', /width="180mm"/.test(r.pages[0]) && /height="257mm"/.test(r.pages[0]));
    check('100mm キャリブレーションバーを含む', /data-calib/.test(r.pages[0]));
    const big = circlePath(105, 148, 300);
    d.addPath(big);
    r = buildPrintPages(d, { safe: S0 });
    check('用紙超えは分割(複数ページ)', r.tiled && r.pages.length > 1, `pages=${r.pages.length} ${r.nx}x${r.ny}`);
    check('分割ページに row-col のページ番号', /1-1/.test(r.pages[0]) && new RegExp(`${r.ny}-${r.nx}`).test(r.pages[r.pages.length - 1]));
    d.page.size = 'A3';
    const r3 = buildPrintPages(d, { safe: S0 });
    check('A3 のほうがページ数が少ない/同じ', r3.pages.length <= r.pages.length && /width="267mm"/.test(r3.pages[0]));
    const svg = buildSvg(d);
    check('SVG書き出し: mm 単位ヘッダ', /<svg[^>]+width="[\d.]+mm"[^>]+height="[\d.]+mm"[^>]+viewBox=/.test(svg));
    const d2 = new Doc();
    buildDemo(d2);
    const svg2 = buildSvg(d2);
    check('SVG書き出し: 用紙サイズ 210x297mm と注記テキスト', /width="210mm" height="297mm"/.test(svg2) && /<text/.test(svg2));
    check('SVG書き出しを（メタデータ無視の素読みでも）読み込める(パス数一致)', (() => {
      // 書き出した SVG を自分で読み戻す（パス数・長さの保存確認）
      const rr = importSvg(svg2);
      return rr.paths.length === d2.paths.length; // 枠・引出線・一覧表は読まれない（wt_ の id を飛ばす）
    })(), '');
  });


  // ── 角の丸め（フィレット） ──
  const distToPt = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const arcPoints = (arc, n = 12) => {
    const pts = [];
    for (const sg of arc) for (let i = 0; i <= n; i++) pts.push(cpt(sg[0], sg[1], sg[2], sg[3], i / n));
    return pts;
  };
  await safe('fillet: 直線2本の直角（r=10）', () => {
    const p = polylinePath([[0, 0], [100, 0], [100, 100]]);
    const L0 = pathLength(p);
    const cs = cornerSegs(p, 1);
    const pl = planFillet(cs.inSeg, cs.outSeg, 10);
    check('計画が成功し半径10', pl.ok && close(pl.r, 10, 1e-9) && !pl.clamped);
    check('接点が角から 10mm（r/tan45°）', close(distToPt(pl.pIn, [100, 0]), 10, 0.01) && close(distToPt(pl.pOut, [100, 0]), 10, 0.01),
      `${distToPt(pl.pIn, [100, 0])} ${distToPt(pl.pOut, [100, 0])}`);
    check('中心は (90,10)', distToPt(pl.center, [90, 10]) < 0.01, JSON.stringify(pl.center));
    check('円弧上の点は中心から 10±0.02', arcPoints(pl.arc).every((q) => Math.abs(distToPt(q, pl.center) - 10) < 0.02));
    check('90°の円弧は1本のベジェ', pl.arc.length === 1);
    applyFillet(p, 1, pl);
    check('アンカー数は 3 → 4', p.anchors.length === 4);
    check('長さが 20 - 5π ≈ 4.292 だけ短くなる', close(L0 - pathLength(p), 20 - Math.PI * 5, 0.05), (L0 - pathLength(p)).toFixed(4));
    check('隣の直線はそのまま直線（ハンドルなし）で端点が保たれる', p.anchors[0].out === null && p.anchors[3].in === null
      && distToPt(p.anchors[0].p, [0, 0]) === 0 && distToPt(p.anchors[3].p, [100, 100]) === 0);
  });
  await safe('fillet: 60°の角', () => {
    const p = polylinePath([[0, 0], [100, 0], [50, 50 * Math.sqrt(3)]]);
    const cs = cornerSegs(p, 1);
    const pl = planFillet(cs.inSeg, cs.outSeg, 10);
    const dTan = 10 / Math.tan(Math.PI / 6);
    check('接点距離 = r/tan(30°) ≈ 17.32', pl.ok && close(distToPt(pl.pIn, [100, 0]), dTan, 0.01) && close(distToPt(pl.pOut, [100, 0]), dTan, 0.01));
    check('中心は角から r/sin(30°) = 20', close(distToPt(pl.center, [100, 0]), 20, 0.01));
    check('円弧は 120° で 2 本のベジェ', pl.arc.length === 2 && close(Math.abs(pl.sweep) * 180 / Math.PI, 120, 0.01));
    check('円弧上の点は中心から 10±0.02', arcPoints(pl.arc).every((q) => Math.abs(distToPt(q, pl.center) - 10) < 0.02));
    const L0 = pathLength(p);
    applyFillet(p, 1, pl);
    // 失う長さ = 2·d − r·(π − α) （α=60°）
    check('長さの変化が理論値と一致', close(L0 - pathLength(p), 2 * dTan - 10 * (Math.PI - Math.PI / 3), 0.05), (L0 - pathLength(p)).toFixed(4));
  });
  await safe('fillet: 直線と1/4円の角（曲線）', () => {
    const k = 0.5522847498307936 * 50;
    const p = makePath({ anchors: [
      { p: [0, 0], in: null, out: null },
      { p: [100, 0], in: null, out: [100, k] },
      { p: [50, 50], in: [50 + k, 50], out: null },
    ] });
    const cs = cornerSegs(p, 1);
    const pl = planFillet(cs.inSeg, cs.outSeg, 10);
    check('計画が成功', pl.ok, pl.reason);
    const nIn = nearestOnCubic(...cs.inSeg, pl.pIn), nOut = nearestOnCubic(...cs.outSeg, pl.pOut);
    check('接点が両方の元セグメント上にある', nIn.d < 1e-6 && nOut.d < 1e-6, `${nIn.d} ${nOut.d}`);
    check('中心から両接点まで r=10', close(distToPt(pl.center, pl.pIn), 10, 0.01) && close(distToPt(pl.center, pl.pOut), 10, 0.01));
    check('円弧上の点は中心から 10±0.02', arcPoints(pl.arc).every((q) => Math.abs(distToPt(q, pl.center) - 10) < 0.02));
    check('中心は y=10（直線から10）で、1/4円の中心(50,0)から R-r=40（ベジェ円の近似誤差内）',
      close(pl.center[1], 10, 0.01) && close(distToPt(pl.center, [50, 0]), 40, 0.05), JSON.stringify(pl.center));
    check('接点で直線に垂直・円弧に垂直（接線方向が円の接線）', close(pl.pIn[0], pl.center[0], 0.01) && close(pl.pIn[1], 0, 0.01));
    const L0 = pathLength(p);
    applyFillet(p, 1, pl);
    check('丸めたあと長さが短くなる', pathLength(p) < L0 && pathLength(p) > L0 - 10);
    // 残した曲線部分は元の曲線と同じ形（接点より先の点が新パス上にある）
    const keep = cpt(...cs.outSeg, (pl.tOut + 1) / 2);
    const np = nearestOnPath(p, keep);
    check('接点より先の曲線は元の形のまま', np.d < 1e-4, np.d);
    // 隣のアンカーの外側ハンドル（切らない側）は変わらない: 閉じた4点で確認
    const q = makePath({ closed: true, anchors: [
      { p: [0, 0], in: [-6, 4], out: null }, { p: [100, 0], in: null, out: null },
      { p: [100, 100], in: null, out: [95, 110] }, { p: [0, 100], in: null, out: null },
    ] });
    const cq = cornerSegs(q, 1);
    applyFillet(q, 1, planFillet(cq.inSeg, cq.outSeg, 10));
    check('隣のアンカーの外側ハンドルが保たれる', q.anchors[0].in[0] === -6 && q.anchors[0].in[1] === 4);
  });
  await safe('fillet: 半径が大きすぎるときは最大値に丸める', () => {
    const p = polylinePath([[0, 0], [100, 0], [100, 100]]);
    const cs = cornerSegs(p, 1);
    const pl = planFillet(cs.inSeg, cs.outSeg, 500);
    check('clamped で最大半径(=100)に', pl.ok && pl.clamped && close(pl.r, 100, 0.01) && close(pl.rMax, 100, 1e-6), `${pl.r} ${pl.rMax}`);
    check('要求値は保持', pl.req === 500);
    applyFillet(p, 1, pl);
    check('接点が隣のアンカーに一致し、新しいアンカーは作らない（角が消えて隣どうしを円弧でつなぐ）', p.anchors.length === 2 && distToPt(p.anchors[0].p, [0, 0]) === 0, `n=${p.anchors.length}`);
    check('そのときの長さは半径100の1/4円 (=50π≈157.08)', close(pathLength(p), 50 * Math.PI, 0.1), pathLength(p));
    const pl2 = planFillet([[0, 0], [0, 0], [100, 0], [100, 0]], [[100, 0], [100, 0], [100, 100], [100, 100]], 50);
    check('適用前の小さい半径は clamped にならない', pl2.ok && !pl2.clamped);
  });
  await safe('fillet: 丸められない角', () => {
    const flat = polylinePath([[0, 0], [100, 0], [200, 0.5]]);
    const cs = cornerSegs(flat, 1);
    const pl = planFillet(cs.inSeg, cs.outSeg, 5);
    check('ほぼ一直線(>179°)は straight で失敗', !pl.ok && pl.reason === 'straight', JSON.stringify(pl.reason));
    const p = polylinePath([[0, 0], [10, 0], [10, 10]]);
    check('開いたパスの端点は角ではない', cornerSegs(p, 0) === null && cornerSegs(p, 2) === null && cornerSegs(p, 1) !== null);
    const tri = polylinePath([[0, 0], [10, 0], [5, 8]], true);
    check('閉じたパスは全アンカーが角', [0, 1, 2].every((i) => cornerSegs(tri, i)));
    check('半径 0 以下は失敗', !planFillet(cs.inSeg, cs.outSeg, 0).ok);
    const cusp = planFillet([[0, 0], [0, 0], [50, 0], [50, 0]], [[50, 0], [50, 0], [0, 0.1], [0, 0.1]], 3);
    check('尖点(<1°)は失敗', !cusp.ok);
  });
  await safe('fillet: 閉じたパス・円弧の分割', () => {
    const sq2 = polylinePath([[0, 0], [100, 0], [100, 100], [0, 100]], true);
    const c0 = cornerSegs(sq2, 0);
    applyFillet(sq2, 0, planFillet(c0.inSeg, c0.outSeg, 20));
    check('閉じた四角の 0 番の角を丸めると長さが 40 - 10π ≈ 8.584 短くなる', close(400 - pathLength(sq2), 40 - 10 * Math.PI, 0.05), (400 - pathLength(sq2)).toFixed(4));
    check('閉じたままで 4 → 5 アンカー', sq2.closed && sq2.anchors.length === 5);
    const a = arcToBeziers([0, 0], 10, [10, 0], [0, 10]);
    check('arcToBeziers: 90° は1本、k=0.5523·r', a.segs.length === 1 && close(distToPt(a.segs[0][1], a.segs[0][0]), 0.5522847 * 10, 1e-4));
    const b = arcToBeziers([0, 0], 10, [10, 0], [-10, 0.0001]);
    check('arcToBeziers: ほぼ180°は2本に分割', b.segs.length === 2);
    check('isStraightSeg', isStraightSeg([[0, 0], [0, 0], [10, 0], [10, 0]]) && !isStraightSeg([[0, 0], [0, 5], [10, 5], [10, 0]]));
  });

  await safe('fillet: 接点ハンドルのドラッグ → 半径（直線）', () => {
    // 直角: 接点を角から 10mm の所へ → r = 10·tan45° = 10
    const p = polylinePath([[0, 0], [100, 0], [100, 100]]);
    const cs = cornerSegs(p, 1);
    check('直角: 接点を角から10mm（in 側）→ r=10', close(radiusFromTangentPoint(cs.inSeg, cs.outSeg, 'in', [90, 0]), 10, 1e-9));
    check('直角: 接点を角から10mm（out 側）→ r=10', close(radiusFromTangentPoint(cs.inSeg, cs.outSeg, 'out', [100, 10]), 10, 1e-9));
    check('直角: ポインターが辺から外れていても辺への射影で決まる', close(radiusFromTangentPoint(cs.inSeg, cs.outSeg, 'in', [85, 33]), 15, 1e-9));
    check('直角: 角より向こう側（負の距離）は 0', radiusFromTangentPoint(cs.inSeg, cs.outSeg, 'in', [110, 0]) === 0);
    check('直角: 最大半径（短いほうの辺 100）で頭打ち', close(radiusFromTangentPoint(cs.inSeg, cs.outSeg, 'in', [-50, 0]), 100, 1e-9));
    // 60° の角: d → r = d·tan30°
    const q = polylinePath([[0, 0], [100, 0], [50, 50 * Math.sqrt(3)]]);
    const cq = cornerSegs(q, 1);
    const d = 20, r = radiusFromTangentPoint(cq.inSeg, cq.outSeg, 'in', [100 - d, 0]);
    check('60°の角: 接点を20mmの所へ → r = 20·tan(30°)', close(r, d * Math.tan(Math.PI / 6), 1e-9), String(r));
    check('radiusFromTangentDist: 90°→d、60°→d·tan30°', close(radiusFromTangentDist(Math.PI / 2, 10), 10, 1e-9) && close(radiusFromTangentDist(Math.PI / 3, d), d * Math.tan(Math.PI / 6), 1e-12) && radiusFromTangentDist(1, -5) === 0);
    // 計画の接点をつかんだ位置から、元の半径に戻る（往復）
    const pl = planFillet(cq.inSeg, cq.outSeg, 8);
    check('60°の角: 計画の接点（in/out）から半径 8 に戻る',
      close(radiusFromTangentPoint(cq.inSeg, cq.outSeg, 'in', pl.pIn), 8, 1e-4) && close(radiusFromTangentPoint(cq.inSeg, cq.outSeg, 'out', pl.pOut), 8, 1e-4));
    const g = cornerGeometry(cq.inSeg, cq.outSeg);
    check('中心ハンドルの式: dist(中心, 角)·sin(α/2) = r', close(distToPt(pl.center, g.P) * Math.sin(g.alpha / 2), 8, 1e-6));
    // 角でない（一直線）は null
    const st = polylinePath([[0, 0], [50, 0], [100, 0]]);
    const cst = cornerSegs(st, 1);
    check('一直線の「角」は null', radiusFromTangentPoint(cst.inSeg, cst.outSeg, 'in', [40, 0]) === null);
  });
  await safe('fillet: 接点ハンドルのドラッグ → 半径（曲線を含む角）', () => {
    const k = 0.5522847498307936 * 50;
    const p = makePath({ anchors: [
      { p: [0, 0], in: null, out: null },
      { p: [100, 0], in: null, out: [100, k] },
      { p: [50, 50], in: [50 + k, 50], out: null },
    ] });
    const cs = cornerSegs(p, 1);
    for (const r0 of [5, 10, 20]) {
      const pl = planFillet(cs.inSeg, cs.outSeg, r0);
      const ri = radiusFromTangentPoint(cs.inSeg, cs.outSeg, 'in', pl.pIn);
      const ro = radiusFromTangentPoint(cs.inSeg, cs.outSeg, 'out', pl.pOut);
      check(`曲線の角: 接点（直線側・曲線側）から半径 ${r0} に戻る`, close(ri, r0, 0.02) && close(ro, r0, 0.02), `${ri} ${ro}`);
    }
    const rmax = planFillet(cs.inSeg, cs.outSeg, 1e6).rMax;
    const rfar = radiusFromTangentPoint(cs.inSeg, cs.outSeg, 'in', [-500, 0]);
    check('曲線の角: 遠くへ引っ張ると最大半径で頭打ち', rfar <= rmax + 1e-6 && rfar > rmax - 0.05, `${rfar} ${rmax}`);
  });

  // ── 印刷の安全域・印刷補正 ──
  await safe('印刷: 安全域と実効余白', () => {
    const A4 = { w: 210, h: 297 };
        const sa = safeArea(A4, S0);
    check('A4縦の安全域 = 180x257mm (x=15,y=20)', sa.w === 180 && sa.h === 257 && sa.x === 15 && sa.y === 20, JSON.stringify(sa));
    const sl = safeArea({ w: 297, h: 210 }, S0);
    check('A4横の安全域 = 267x170mm', sl.w === 267 && sl.h === 170);
    check('標準の安全余白 (左右15・上下20)', SAFE_DEFAULT.lr === 15 && SAFE_DEFAULT.tb === 20);
    const m10 = pageMargins({ margin: 10 }, S0);
    check('余白10 → 実効余白は安全余白 (15/20)', m10.left === 15 && m10.right === 15 && m10.top === 20 && m10.bottom === 20);
    const m30 = pageMargins({ margin: 30 }, S0);
    check('余白30 → 全辺30', m30.left === 30 && m30.top === 30 && m30.bottom === 30);
    const cb = contentBox(A4, { margin: 10 }, S0);
    check('contentBox は安全域と一致', cb.minX === 15 && cb.minY === 20 && cb.maxX === 195 && cb.maxY === 277);
    check('余白の下限は3mm。既定は下限以上。旧データ(10)はそのまま・3未満は3に', MIN_MARGIN === 3 && DEFAULT_MARGIN >= MIN_MARGIN && defaultState().page.margin === DEFAULT_MARGIN
      && normalizeState({ page: { margin: 10 } }).page.margin === 10 && normalizeState({ page: { margin: 1 } }).page.margin === MIN_MARGIN);
  });
  await safe('印刷: 端末ごとの印刷余白（既定・丸め・計算）', () => {
    const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
    const IPADOS = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    const MAC = IPADOS;
    const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';
    check('既定: iPhone / iPad は 左右15・上下25', JSON.stringify(defaultSafe(IPHONE, 5)) === '{"lr":15,"tb":25,"slack":12}' && defaultSafe(IPAD, 5).tb === 25);
    check('既定: iPadOS(Macintosh+タッチ) も iOS 扱い、Mac(タッチなし)・Windows は 15/20',
      isIOSDevice(IPADOS, 5) && !isIOSDevice(MAC, 0) && defaultSafe(MAC, 0).tb === 20 && defaultSafe(WIN, 0).lr === 15 && defaultSafe(WIN, 10).tb === 20 && defaultSafe('', 0).tb === 20);
    check('丸め: 3〜40mm に収める。数でなければ既定のまま', clampSafe(1, 20) === SAFE_MIN && clampSafe(99, 20) === SAFE_MAX && clampSafe('12.34', 20) === 12.3 && clampSafe('', 20) === 20 && clampSafe('abc', 25) === 25 && SAFE_MIN === 3 && SAFE_MAX === 40);
    const g = getSafe();
    check('getSafe: 左右・上下が対称で lr/tb と一致', g.left === g.right && g.top === g.bottom && g.left === g.lr && g.top === g.tb && g.lr >= SAFE_MIN && g.tb <= SAFE_MAX);
    const A4 = { w: 210, h: 297 };
    const C = { left: 10, right: 10, top: 12, bottom: 12 };
    const sa = safeArea(A4, C);
    check('A4縦・余白 10/12 の安全域 = 190x273 (x=10,y=12)', sa.w === 190 && sa.h === 273 && sa.x === 10 && sa.y === 12, JSON.stringify(sa));
    const I = { left: 15, right: 15, top: 25, bottom: 25 };
    const si = safeArea(A4, I);
    check('A4縦・iOS 既定の安全域 = 180x247 (y=25)', si.w === 180 && si.h === 247 && si.y === 25);
    check('A4横・余白 5/5 の安全域 = 287x200', (() => { const q = safeArea({ w: 297, h: 210 }, { left: 5, right: 5, top: 5, bottom: 5 }); return q.w === 287 && q.h === 200; })());
    // 実効余白 = 辺ごとに max(ドキュメント余白, 端末の余白)
    const m = pageMargins({ margin: 12 }, { left: 8, right: 8, top: 25, bottom: 25 });
    check('実効余白 = max(文書12, 端末): 左右12・上下25', m.left === 12 && m.right === 12 && m.top === 25 && m.bottom === 25);
    const m3 = pageMargins({ margin: 3 }, C);
    check('文書余白3でも端末の余白が効く (10/12)', m3.left === 10 && m3.top === 12);
    const cb = contentBox(A4, { margin: 3 }, C);
    check('contentBox は端末の余白から', cb.minX === 10 && cb.minY === 12 && cb.maxX === 200 && cb.maxY === 285);
    // 1ページに収まるかが余白で変わる（高さ 250mm の内容）
    const bb = { minX: 20, minY: 30, maxX: 120, maxY: 280 };
    check('高さ250の内容: 余白20/20(安全域257)なら1ページ', planSinglePage(bb, A4, 1, 0.3, { left: 15, right: 15, top: 20, bottom: 20 }).fits);
    check('高さ250の内容: iOS既定25(安全域247)だと分割', !planSinglePage(bb, A4, 1, 0.3, I).fits);
    check('高さ250の内容: 余白を10に狭めると1ページ', planSinglePage(bb, A4, 1, 0.3, { left: 10, right: 10, top: 10, bottom: 10 }).fits);
    const wide = { minX: 5, minY: 30, maxX: 205, maxY: 100 };
    check('幅200の内容: 左右3なら1ページ(204)、左右15なら分割', planSinglePage(wide, A4, 1, 0.3, { left: 3, right: 3, top: 20, bottom: 20 }).fits && !planSinglePage(wide, A4, 1, 0.3, { left: 15, right: 15, top: 20, bottom: 20 }).fits);
    const da = designArea(A4, 1, C);
    check('designArea も余白に追従', da.w === 190 && da.h === 273);
    const dd = new Doc();
    buildDemo(dd);
    check('buildPrintPages: opts.safe でページのサイズと@page相当が変わる', (() => {
      const r1 = buildPrintPages(dd, { safe: { left: 15, right: 15, top: 20, bottom: 20 } });
      const r2 = buildPrintPages(dd, { safe: { left: 10, right: 10, top: 12, bottom: 12 } });
      return /width="180mm" height="257mm"/.test(r1.pages[0]) && /width="190mm" height="273mm"/.test(r2.pages[0]) && r2.margins.top === 12;
    })());
    check('buildPrintPages: 上下を大きくするとデモが分割される（ページ数が変わる）', (() => {
      const r1 = buildPrintPages(dd, { safe: { left: 15, right: 15, top: 20, bottom: 20 } });
      const r2 = buildPrintPages(dd, { safe: { left: 15, right: 15, top: 45, bottom: 45 } });
      return r1.pages.length === 1 && r2.pages.length > 1;
    })());
    check('ページ枠の余裕は 2mm', PAGE_SLACK === 2);
  });
  await safe('印刷: 下端の予備（slack）', () => {
    const A4 = { w: 210, h: 297 };
    const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';
    check('既定の予備: iOS 12mm・それ以外 2mm', defaultSafe(IPHONE, 5).slack === 12 && defaultSafe(WIN, 0).slack === 2 && SLACK_DEFAULT_IOS === 12 && PAGE_SLACK === 2);
    check('予備の丸め: 0〜30、数でなければ現在値', clampSlack(-3, 2) === 0 && clampSlack(99, 2) === SLACK_MAX && clampSlack('abc', 7) === 7 && clampSlack('12.34', 2) === 12.3 && SLACK_MAX === 30);
    check('getSafe に slack がある', typeof getSafe().slack === 'number');
    const S12 = { ...S0, slack: 12 };
    const bx = pageBox(A4, S12);
    check('ページ箱 = 安全域の高さ - 予備 (180 x 245)', bx.w === 180 && bx.h === 245 && pageBox(A4, S0).h === 257 && slackOf(S0) === 0);
    const da = designArea(A4, 1, S12);
    check('設計範囲の高さも予備ぶん小さい', da.h === 245 && da.w === 180);
    check('実効余白の下は 安全余白+予備', pageMargins({ margin: 3 }, S12).bottom === 32 && contentBox(A4, { margin: 3 }, S12).maxY === 265 && pageMargins({ margin: 3 }, S12).top === 20);
    // 1ページ判定: 高さ 250 の内容は予備 0 なら収まり、予備 12 では収まらない
    const bb = { minX: 20, minY: 22, maxX: 120, maxY: 272 };
    check('高さ250の内容: 予備0なら1ページ、予備12なら分割', planSinglePage(bb, A4, 1, 0.3, S0).fits && !planSinglePage(bb, A4, 1, 0.3, S12).fits);
    const d = new Doc();
    buildDemo(d);
    const r = buildPrintPages(d, { safe: S12 });
    check('buildPrintPages: svg の高さと box は予備を引いた値', r.box.h === 245 && /width="180mm" height="245mm"/.test(r.pages[0]) && r.safe.h === 257);
    check('予備12でも viewBox の高さ = 245', /viewBox="[\d.\-]+ [\d.\-]+ 180 245"/.test(r.pages[0]) || r.tiled, r.pages[0].slice(0, 200));
    const vbm = /viewBox="([\d.\-]+) ([\d.\-]+) ([\d.\-]+) ([\d.\-]+)"/.exec(r.pages[0]);
    const cm = /data-calib="1" transform="translate\(([\d.\-]+) ([\d.\-]+)\)"/.exec(r.pages[0]);
    check('確認バーは予備の帯(ページ箱の外)に入らない', !r.tiled ? (+cm[2] + 7 <= +vbm[2] + 245) : true, cm && cm[2]);
    const rc = buildPrintPages(d, { safe: S12, measured: 87 });
    check('補正87 + 予備12: 設計範囲は 245 x 0.87', rc.tiled ? rc.pages.every((pg) => /viewBox="0 0 156\.6 213\.15"/.test(pg)) : /viewBox="[\d.\-]+ [\d.\-]+ 156\.6 213\.15"/.test(rc.pages[0]), rc.pages[0].slice(0, 200));
  });
  await safe('印刷: テストページ', () => {
    const A4 = { w: 210, h: 297 };
    const S12 = { ...S0, slack: 12, lr: 15, tb: 20 };
    setLang('ja');
    const r = buildTestPage({ paper: A4, safe: S12 });
    check('テストページ: 1ページ・test:true・箱は予備0で測る(180 x 257)', r.pages.length === 1 && r.test && !r.tiled && r.box.w === 180 && r.box.h === 257 && /width="180mm" height="257mm"/.test(r.pages[0]));
    check('テストページ: viewBox は 0 0 180 257（補正なし）', /viewBox="0 0 180 257"/.test(r.pages[0]));
    const bar = (kind) => { const m = new RegExp(`<g data-bar="${kind}" data-len="100"><line x1="([\\d.]+)" y1="([\\d.]+)" x2="([\\d.]+)" y2="([\\d.]+)"`).exec(r.pages[0]); return m && m.slice(1).map(Number); };
    const hb = bar('h'), vb = bar('v');
    check('横の 100mm バー（水平・長さ100）', hb && hb[1] === hb[3] && close(hb[2] - hb[0], 100, 1e-9), String(hb));
    check('縦の 100mm バー（垂直・長さ100）', vb && vb[0] === vb[2] && close(vb[3] - vb[1], 100, 1e-9), String(vb));
    const labels = (k) => [...r.pages[0].matchAll(new RegExp(`<text data-rl="${k}"[^>]*>(\\d+)</text>`, 'g'))].map((m) => +m[1]);
    const exp = [0, 5, 10, 15, 20, 25, 30, 35, 40];
    check('下端からの目盛りの数字 0〜40（5mm ごと）', JSON.stringify(labels('b')) === JSON.stringify(exp), String(labels('b')));
    check('上端からの目盛りの数字 0〜40（5mm ごと）', JSON.stringify(labels('t')) === JSON.stringify(exp), String(labels('t')));
    const ticks = (r.pages[0].match(/<line x1="[\d.]+" y1="[\d.]+" x2="17[0-9.]*" y2=/g) || []).length;
    check('目盛り線は 1mm ごと（上下で 2 x 41 本）', ticks >= 82, String(ticks));
    check('説明文と現在の予備の点線が入る', /印刷テストページ/.test(r.pages[0]) && /100mm バーの実測/.test(r.pages[0]) && /下端の予備/.test(r.pages[0]) && /stroke-dasharray/.test(r.pages[0]));
    const rc = buildTestPage({ paper: A4, safe: S12, measured: 87 });
    check('テストページも補正に従う: viewBox が 0.87 倍', /viewBox="0 0 156\.6 223\.59"/.test(rc.pages[0]) && /width="180mm" height="257mm"/.test(rc.pages[0]) && rc.measured === 87);
    const rl = buildTestPage({ paper: { w: 297, h: 210 }, safe: S0 });
    check('A4 横でも 1ページ・横 267 x 縦 170', /width="267mm" height="170mm"/.test(rl.pages[0]) && rl.pages.length === 1);
    setLang('en');
    const re = buildTestPage({ paper: A4, safe: S12 });
    check('英語: 説明文が英語', /Print test page/.test(re.pages[0]) && !/印刷/.test(re.pages[0]));
    setLang('ja');
  });
  await safe('印刷: 補正倍率とページ計画', () => {
    const A4 = { w: 210, h: 297 };
    check('補正倍率: 実測100 → 1, 87 → 100/87', correctionFactor(100) === 1 && close(correctionFactor(87), 100 / 87, 1e-12));
    check('実測値は 80〜120 に丸める', clampMeasured(50) === 80 && clampMeasured(150) === 120 && clampMeasured('abc') === 100 && clampMeasured(95.5) === 95.5);
    check('補正率の表示 87 → +14.9%', correctionPercent(87) === '+14.9%' && correctionPercent(100) === '+0.0%');
    const da = designArea(A4, correctionFactor(87), S0);
    check('補正87: 設計上の1ページ範囲 = 180×0.87 × 257×0.87', close(da.w, 180 * 0.87, 1e-9) && close(da.h, 257 * 0.87, 1e-9), JSON.stringify(da));
    const inside = { minX: 20, minY: 30, maxX: 190, maxY: 270 };
    let pl = planSinglePage(inside, A4, 1, 0.3, S0);
    check('安全域に収まる内容は1ページ・本来の位置(viewBox=安全域)', pl.fits && pl.viewBox.x === 15 && pl.viewBox.y === 20 && pl.viewBox.w === 180 && pl.viewBox.h === 257);
    check('安全域より大きい内容は分割', !planSinglePage({ minX: 5, minY: 5, maxX: 205, maxY: 100 }, A4, 1, 0.3, S0).fits);
    pl = planSinglePage(inside, A4, correctionFactor(87), 0.3, S0);
    check('補正87では同じ内容(170x240)が1ページに収まらない', !pl.fits);
    pl = planSinglePage({ minX: 30, minY: 40, maxX: 170, maxY: 230 }, A4, correctionFactor(87), 0.3, S0);
    check('補正87でも 140x190 は1ページに収まり、viewBox が内容を含む', pl.fits && pl.viewBox.x <= 30 && pl.viewBox.x + pl.viewBox.w >= 170 && pl.viewBox.y + pl.viewBox.h >= 230,
      JSON.stringify(pl.viewBox));
    const big = { minX: 0, minY: 0, maxX: 600, maxY: 400 };
    const p1 = planPages(big, A4, 1, S0), p87 = planPages(big, A4, correctionFactor(87), S0);
    check('補正なしの分割タイルは安全域-枠 (170 x 229mm)', p1.tiled && close(p1.tw, 180 - TILE.pad * 2, 1e-9) && close(p1.th, 257 - TILE.pad * 2 - TILE.footer, 1e-9));
    check('補正87の分割タイルは 安全域×0.87 から枠を引いた大きさ', close(p87.tw, 180 * 0.87 - TILE.pad * 2, 1e-9) && close(p87.th, 257 * 0.87 - TILE.pad * 2 - TILE.footer, 1e-9));
    check('補正するとページ数が増える', p87.tiles.length > p1.tiles.length, `${p1.tiles.length} -> ${p87.tiles.length}`);
    check('タイルは内容全体を覆う', (() => {
      for (const pp of [p1, p87]) {
        const xs = pp.tiles.map((t) => t.x), ys = pp.tiles.map((t) => t.y);
        if (Math.min(...xs) > big.minX || Math.min(...ys) > big.minY) return false;
        if (Math.max(...xs) + pp.tw < big.maxX || Math.max(...ys) + pp.th < big.maxY) return false;
      }
      return true;
    })());
  });
  await safe('印刷: デモは新しい安全域レイアウトで1ページ', () => {
    const d = new Doc();
    buildDemo(d);
    const cb = contentBounds(d);
    const sa = safeArea(paperDims(d.page), S0);
    check('デモの内容は安全域の内側', cb.minX >= sa.x && cb.minY >= sa.y && cb.maxX <= sa.x + sa.w && cb.maxY <= sa.y + sa.h, JSON.stringify(cb));
    const r = buildPrintPages(d, { safe: S0 });
    check('1ページ・viewBox が安全域 (15 20 180 257)', r.pages.length === 1 && !r.tiled && /viewBox="15 20 180 257"/.test(r.pages[0]), r.pages[0].slice(0, 220));
    // 確認バーが安全域の内側で、本物の 100mm（transform は x,y のみで拡大なし）
    const m = /data-calib="1" transform="translate\(([\d.\-]+) ([\d.\-]+)\)"/.exec(r.pages[0]);
    const bx = +m[1], by = +m[2];
    check('確認バーは安全域の内側', bx >= 15 && bx + 100 <= 195 && by >= 20 && by + 7 <= 277, `${bx},${by}`);
    const rc = buildPrintPages(d, { measured: 87, safe: S0 });
    check('補正87: 出力サイズは安全域のまま、viewBox は 0.87 倍に縮む',
      /width="180mm" height="257mm"/.test(rc.pages[0]) && close(rc.factor, 100 / 87, 1e-12));
    if (!rc.tiled) check('補正87で1ページなら viewBox 幅 = 156.6', /viewBox="[\d.\-]+ [\d.\-]+ 156\.6 223\.59"/.test(rc.pages[0]), rc.pages[0].slice(0, 220));
    else check('補正87で分割になっても全ページが viewBox 0 0 156.6 223.59', rc.pages.every((pg) => /viewBox="0 0 156\.6 223\.59"/.test(pg)), rc.pages[0].slice(0, 220));
    // 余白を大きくしても安全域は変わらない
    d.page.margin = 30;
    check('余白30なら実効余白も30', contentBox(paperDims(d.page), d.page, S0).minX === 30);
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
    check('印刷ページに下絵は含まれない', !/<image/.test(buildPrintPages(d, { safe: S0 }).pages.join('')));
  });

  // ── 印刷の中央寄せ・位置のずれ補正・広く印刷 ──
  await safe('印刷: 用紙の中央に寄せる', () => {
    const A4 = { w: 210, h: 297 };
    const bb = { minX: 20, minY: 30, maxX: 120, maxY: 80 };
    const da = designArea(A4, 1, S0);
    const c = planSinglePage(bb, A4, 1, 0.3, S0, { center: true });
    check('中央寄せ: 内容の中心がページが映す範囲の中心に来る',
      c.fits && close(c.viewBox.x + c.viewBox.w / 2, 70, 1e-9) && close(c.viewBox.y + c.viewBox.h / 2, 55, 1e-9)
      && c.viewBox.w === da.w && c.viewBox.h === da.h);
    const o = planSinglePage(bb, A4, 1, 0.3, S0);
    check('中央寄せなし(従来): 安全域の左上のまま', o.viewBox.x === 15 && o.viewBox.y === 20);
    const f87 = correctionFactor(87);
    const c2 = planSinglePage(bb, A4, f87, 0.3, S0, { center: true });
    const da2 = designArea(A4, f87, S0);
    check('補正ありでも中央寄せ(範囲は安全域/倍率)', close(c2.viewBox.w, da2.w, 1e-9) && close(c2.viewBox.x + c2.viewBox.w / 2, 70, 1e-9));
    check('収まらない内容は中央寄せでも分割', !planSinglePage({ minX: 0, minY: 0, maxX: 200, maxY: 50 }, A4, 1, 0.3, S0, { center: true }).fits);
    const none = planSinglePage(null, A4, 1, 0.3, S0, { center: true });
    check('内容なしは1ページ', none.fits);

    // buildPrintPages 経由: 実際の viewBox で確認
    const d = new Doc();
    buildDemo(d);
    const cb = contentBounds(d);
    const vbOf = (page) => page.match(/viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/).slice(1).map(Number);
    const r1 = buildPrintPages(d, { safe: S0, center: true });
    const v1 = vbOf(r1.pages[0]);
    check('buildPrintPages(center): 内容全体の中心がページの中心', !r1.tiled && close(v1[0] + v1[2] / 2, (cb.minX + cb.maxX) / 2, 0.01) && close(v1[1] + v1[3] / 2, (cb.minY + cb.maxY) / 2, 0.01));
    const r0 = buildPrintPages(d, { safe: S0 });
    const v0 = vbOf(r0.pages[0]);
    check('buildPrintPages(既定): 従来どおり(中央寄せしない)', v0[0] === planSinglePage(cb, paperDims(d.page), 1, 0.3, S0).viewBox.x);
    const r2 = buildPrintPages(d, { safe: S0, center: true, shift: { x: 3, y: -2 } });
    const v2 = vbOf(r2.pages[0]);
    check('ずれ補正: 右へ3mm・上へ2mm = 映す範囲が逆向きに動く', close(v2[0], v1[0] - 3, 0.01) && close(v2[1], v1[1] + 2, 0.01) && close(v2[2], v1[2], 0.01));
    check('ずれ補正なしの結果にも shift {0,0} が入る', r1.shift.x === 0 && r1.shift.y === 0 && r2.shift.x === 3);
    const t0 = buildTestPage({ safe: S0 });
    check('テストページには中央寄せ・ずれ補正を掛けない(viewBox 左上は 0 0)', /viewBox="0 0 /.test(t0.pages[0]));
  });
  await safe('印刷: 位置のずれ補正の計算', () => {
    check('左 10・右 14 → 右へ 2mm', offsetShift({ left: 10, right: 14 }).x === 2);
    check('上 18・下 12 → 上へ 3mm(負)', offsetShift({ top: 18, bottom: 12 }).y === -3);
    check('空欄は使わない', offsetShift({ left: '', right: 14, top: 5, bottom: '' }).x === 0 && offsetShift({ left: '', right: 14, top: 5, bottom: '' }).y === 0);
    check('片側だけでは使わない・未指定は 0', offsetShift({ left: 5 }).x === 0 && offsetShift().x === 0 && offsetShift().y === 0);
    check('文字列の数も受ける', offsetShift({ left: '10', right: '13' }).x === 1.5);
    check('ずらす量は ±20mm に丸める', offsetShift({ left: 0, right: 90 }).x === 20 && offsetShift({ left: 90, right: 0 }).x === -20);
    check('負の実測は無効', offsetShift({ left: -5, right: 10 }).x === 0);
  });
  await safe('印刷: 余白の既定は 5mm（端末の印刷余白だけで決まる）', () => {
    check('新規ドキュメントの既定余白は 5mm', DEFAULT_MARGIN === 5 && defaultState().page.margin === 5);
    check('既存ファイルの余白(20)はそのまま', normalizeState({ page: { margin: 20 } }).page.margin === 20);
    check('既定余白でも実効余白は端末の安全余白(S0)になる', pageMargins({ margin: DEFAULT_MARGIN }, S0).left === 15 && pageMargins({ margin: DEFAULT_MARGIN }, S0).top === 20);
    const wide = { left: 5, right: 5, top: 5, bottom: 5, lr: 5, tb: 5, slack: 0 };
    check('端末の余白を 5mm にすると A4 の印刷範囲が 200x287', safeArea({ w: 210, h: 297 }, wide).w === 200 && safeArea({ w: 210, h: 297 }, wide).h === 287
      && contentBox({ w: 210, h: 297 }, { margin: DEFAULT_MARGIN }, wide).minX === 5);
  });

  // ── 細い表示（編集画面専用）──
  await safe('細い表示: 編集画面だけ。印刷・SVG書き出しは実寸の太さのまま', () => {
    const d = new Doc();
    d.addPath(circlePath(50, 50, 20));
    d.paths[0].strokeMm = 3;
    const thin = renderContent(d, { gray: false, thin: true });
    const norm = renderContent(d, { gray: false });
    check('thin: 画面上 1.5px・non-scaling-stroke・半透明', /stroke-width="1\.5"/.test(thin) && /vector-effect="non-scaling-stroke"/.test(thin) && /stroke-opacity/.test(thin));
    check('通常: 実寸の太さ(3mm)で vector-effect なし', /stroke-width="3"/.test(norm) && !/vector-effect/.test(norm));
    check('印刷ページ・SVG書き出しに vector-effect は入らない', !/vector-effect/.test(buildPrintPages(d, { safe: S0 }).pages.join('')) && !/vector-effect/.test(buildSvg(d)));
  });

  // ── 下絵: 四隅の拡大縮小・用紙に合わせる ──
  await safe('下絵: 四隅ハンドルの拡大縮小(縦横比維持・対角固定)', () => {
    const o = { x: 10, y: 20, w: 100, h: 50 };
    const se = underlayCornerScale(o, 'se', [210, 120]);
    check('右下を倍の位置へ → 2倍・左上固定', se.x === 10 && se.y === 20 && close(se.w, 200, 1e-9) && close(se.h, 100, 1e-9));
    const nw = underlayCornerScale(o, 'nw', [-40, -5]);
    check('左上を引く → 右下固定で 1.5倍', close(nw.x, -40, 1e-9) && close(nw.y, -5, 1e-9) && close(nw.w, 150, 1e-9) && close(nw.h, 75, 1e-9));
    const ne = underlayCornerScale(o, 'ne', [60, 20]);
    check('右上を縮める → 左下固定・縦横比維持', close(ne.w / ne.h, 2, 1e-9) && close(ne.x, 10, 1e-9) && close(ne.y + ne.h, 70, 1e-9));
    const sw = underlayCornerScale(o, 'sw', [10, 70]);
    check('位置が変わらなければそのまま', close(sw.w, 100, 1e-9) && close(sw.h, 50, 1e-9) && close(sw.x, 10, 1e-9) && close(sw.y, 20, 1e-9));
    const tiny = underlayCornerScale(o, 'se', [10, 20]);
    check('小さくしすぎても幅 5mm 未満にはならない', close(tiny.w, 5, 1e-9) && close(tiny.h, 2.5, 1e-9));
    const diag = underlayCornerScale(o, 'se', [210, 20]);   // 斜め方向のずれは対角方向に射影される
    check('斜めの引き方でも縦横比は常に維持', close(diag.w / diag.h, 2, 1e-9));
  });
  await safe('下絵: 用紙に合わせる', () => {
    const A4 = { w: 210, h: 297 };
    const same = fitUnderlay({ w: 2100, h: 2970 }, A4);
    check('A4 と同じ比 → 用紙全面 210x297', same.x === 0 && same.y === 0 && same.w === 210 && same.h === 297);
    const near = fitUnderlay({ w: 1000, h: 1410 }, A4);
    check('ほぼ同じ比(差3%以内)も用紙全面', near.w === 210 && near.h === 297);
    const land = fitUnderlay({ w: 400, h: 300 }, A4);
    check('比が違う → 比を保って収め、中央に置く', close(land.w, 210, 1e-9) && close(land.h, 157.5, 1e-9) && close(land.x, 0, 1e-9) && close(land.y, (297 - 157.5) / 2, 1e-9));
    const tall = fitUnderlay({ w: 100, h: 400 }, A4);
    check('縦長は高さに合わせる', close(tall.h, 297, 1e-9) && close(tall.w, 74.25, 1e-9) && close(tall.x, (210 - 74.25) / 2, 1e-9));
  });


  await safe('端: 巻き付け長・のばす・つなぐ', () => {
    check('wrapTurnLength(1.2) ≈ 7.634', close(wrapTurnLength(1.2), Math.sqrt((Math.PI * 2.4) ** 2 + 1.44), 1e-9) && close(wrapTurnLength(1.2), 7.634, 0.001));
    check('wrapTurnLength: 芯径を指定できる', close(wrapTurnLength(1, 3), Math.sqrt((Math.PI * 4) ** 2 + 1), 1e-9));
    const mk = (id, pts) => polylinePath(pts, false, { id });
    for (const which of ['start', 'end']) {
      const p = mk('a', [[0, 0], [10, 0], [20, 0]]);
      const len0 = pathLength(p);
      const ok = extendEnd(p, which, 7.634);
      check(`extendEnd(${which}): 長さがちょうど L 増える`, ok && close(pathLength(p), len0 + 7.634, 1e-6) && p.anchors.length === 4);
      const ys = p.anchors.map((a) => a.p[1]);
      check(`extendEnd(${which}): 直線のまま`, ys.every((y) => Math.abs(y) < 1e-9));
      const xs = p.anchors.map((a) => a.p[0]);
      check(`extendEnd(${which}): 外向きにのびる`, which === 'end' ? close(xs[3], 27.634, 1e-6) : close(xs[0], -7.634, 1e-6));
    }
    // 端のハンドルの向きを使う（ハンドルが斜め上向き → 接線もその向き）
    const h = makePath({ id: 'h', anchors: [{ p: [0, 0], in: null, out: [3, 0] }, { p: [10, 0], in: [10, -4], out: null }] });
    const tg = endTangent(h, 'end');
    check('endTangent: in ハンドルから端へ向かう向き', close(tg[0], 0, 1e-9) && close(tg[1], 1, 1e-9));
    // ハンドル長 0 → 隣の点の向き
    const z = makePath({ id: 'z', anchors: [{ p: [0, 0], in: null, out: null }, { p: [0, 5], in: [0, 5], out: null }] });
    const tz = endTangent(z, 'end'), tzs = endTangent(z, 'start');
    check('endTangent: ハンドル長0は隣のアンカーの向き', close(tz[0], 0, 1e-9) && close(tz[1], 1, 1e-9) && close(tzs[1], -1, 1e-9));
    const z2 = mk('z2', [[0, 0], [5, 5]]);
    const zl = pathLength(z2);
    extendEnd(z2, 'end', 4);
    check('extendEnd: ハンドルなしでも隣の方向へ直線にのびる', close(pathLength(z2), zl + 4, 1e-6) && close(z2.anchors[2].p[0], 5 + 4 / Math.SQRT2, 1e-6));
    check('extendEnd: 点が1つのパスはのばせない', extendEnd(mk('s', [[0, 0]]), 'end', 5) === false);
    // 端が曲線のとき: 古い端の out は消え、手前の曲線の形は変わらない
    const cv = makePath({ id: 'c', anchors: [{ p: [0, 0], in: null, out: [0, 5] }, { p: [10, 10], in: [5, 10], out: [15, 10] }] });
    const before = pathLength(makePath({ anchors: [cv.anchors[0], { p: [10, 10], in: [5, 10], out: null }] }));
    extendEnd(cv, 'end', 6);
    check('extendEnd: 曲線の端 → 端の out は消えて直線で続く', cv.anchors[1].out === null && close(cv.anchors[2].p[0], 16, 1e-9) && close(pathLength(cv), before + 6, 1e-6));

    // つなぐ
    const A = mk('A', [[0, 0], [10, 0]]); A.label = 'A'; A.strokeMm = 1.5;
    const B = mk('B', [[20, 0], [30, 0], [30, 10]]);
    const la = pathLength(A), lb = pathLength(B);
    const r1 = joinEnds(A, 'end', B, 'start');
    check('joinEnds: 点の数 = a+b, 長さ = 和 + 隙間', r1.ok && !r1.merged && A.anchors.length === 5 && close(pathLength(A), la + lb + 10, 1e-6));
    check('joinEnds: A の id・太さを保つ', A.id === 'A' && A.strokeMm === 1.5);
    // 向きがばらばら（A の start と B の end）
    const A2 = mk('A2', [[0, 0], [10, 0]]);
    const B2 = mk('B2', [[30, 10], [30, 0], [20, 0]]);
    const r2 = joinEnds(A2, 'start', B2, 'end');
    check('joinEnds: 向きを合わせてつなぐ', r2.ok && A2.anchors.length === 5 && close(pathLength(A2), 10 + 20 + 10 + 10, 1e-6)
      && A2.anchors[0].p[0] === 10 && A2.anchors[1].p[0] === 0 && A2.anchors[2].p[0] === 20);
    check('joinEnds: B は変更されない', B2.anchors.length === 3 && B2.anchors[0].p[1] === 10);
    // 端が一致 → 1点に統合
    const C = mk('C', [[0, 0], [10, 0]]);
    const D = mk('D', [[10.1, 0], [20, 0], [20, 5]]);
    const r3 = joinEnds(C, 'end', D, 'start');
    check('joinEnds: 近い端は統合（点の数 = a+b-1）', r3.ok && r3.merged && C.anchors.length === 4 && close(C.anchors[1].p[0], 10.05, 1e-9));
    // 統合時は A の in と B の out を残す
    const E1 = makePath({ id: 'E1', anchors: [{ p: [0, 0], in: null, out: null }, { p: [10, 0], in: [8, 3], out: [12, 3] }] });
    const F1 = makePath({ id: 'F1', anchors: [{ p: [10, 0], in: [8, -3], out: [12, -3] }, { p: [20, 0], in: null, out: null }] });
    joinEnds(E1, 'end', F1, 'start');
    check('joinEnds: 統合で A の in と B の out を残す', close(E1.anchors[1].in[1], 3, 1e-9) && close(E1.anchors[1].out[1], -3, 1e-9) && E1.anchors.length === 3);
    // 同じパスの両端 → 閉じる
    const G = mk('G', [[0, 0], [10, 0], [10, 10], [0, 10]]);
    const r4 = joinEnds(G, 'start', G, 'end');
    check('joinEnds: 同じパスの両端は閉じる（点の数は同じ）', r4.ok && G.closed && G.anchors.length === 4 && close(pathLength(G), 40, 1e-9));
    const H = mk('H', [[0, 0], [10, 0], [10, 10], [0.1, 0]]);
    const r5 = joinEnds(H, 'end', H, 'start');
    check('joinEnds: 端が一致する輪は統合して閉じる', r5.ok && r5.merged && H.closed && H.anchors.length === 3);
    check('joinEnds: 2点のパスは閉じられない', joinEnds(mk('I', [[0, 0], [5, 0]]), 'start', mk('I', [[0, 0], [5, 0]]), 'end').ok === false);
  });

}
