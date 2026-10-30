// cases_trace.js — 写真 → パス変換（warp.js / threshold.js / centerline.js / pipeline.js）のテスト
// 合成画像（紙に太さ 3〜4px のペン線）を作って、四隅検出・パース補正・照明ムラ補正・交差・一筆書きを確かめる。
// 使い方: runTraceTests(report)（report(name, ok, detail) は cases.js と同じ）

import { detectPaperQuad, homography, applyH, warpQuad, rectify } from '../js/trace/warp.js';
import { binarizeEx, otsu } from '../js/trace/threshold.js';
import { thinZS, skeletonPolylines } from '../js/trace/centerline.js';
import { traceImage } from '../js/trace/pipeline.js';
import {
  quadAspect, choosePaperOrient, aspectDiff, isConvexQuad, isFullQuad, fullQuad, sanitizeSettings, DEFAULT_SETTINGS,
} from '../js/trace/photoplan.js';

// ── 合成画像の道具 ──
// strokes: [{ pts:[[x,y],...], w, v }]（線の太さ w、灰色の値 v）。paper(x,y) は紙の明るさ（既定 240）
function distSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}
function render(W, H, strokes, paper = () => 240) {
  const data = new Uint8ClampedArray(W * H * 4);
  const lineMask = new Uint8Array(W * H); // 線が描かれた画素（期待値の数え上げ用）
  const segs = [];
  for (const s of strokes) for (let i = 1; i < s.pts.length; i++) segs.push({ a: s.pts[i - 1], b: s.pts[i], r: s.w / 2, v: s.v, rel: s.rel });
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = paper(x, y);
      let v = p;
      for (const sg of segs) {
        if (x < Math.min(sg.a[0], sg.b[0]) - sg.r - 1 || x > Math.max(sg.a[0], sg.b[0]) + sg.r + 1) continue;
        if (y < Math.min(sg.a[1], sg.b[1]) - sg.r - 1 || y > Math.max(sg.a[1], sg.b[1]) + sg.r + 1) continue;
        if (distSeg(x + 0.5, y + 0.5, sg.a, sg.b) <= sg.r) { v = sg.rel ? p * sg.v : sg.v; lineMask[y * W + x] = 1; break; }
      }
      const o = (y * W + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
    }
  }
  return { img: { data, width: W, height: H }, lineMask };
}
const polyLen = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };
// 中心線モードの標準設定（新しい二値化 + 交差のまとめ）
const CL = { mode: 'centerline', flatten: true, autoThr: true, minLenPx: 10, smooth: 3 };

export async function runTraceTests(report) {
  const check = (name, ok, detail = '') => report(name, !!ok, detail);
  const safe = async (name, fn) => {
    try { await fn(); } catch (e) { report(name + ' (例外)', false, (e && e.stack) || e); }
  };

  await safe('warp: ホモグラフィ', () => {
    const src = [[10, 20], [300, 35], [280, 240], [5, 200]];
    const dst = [[0, 0], [210, 0], [210, 297], [0, 297]];
    const H = homography(src, dst);
    let err = 0;
    for (let i = 0; i < 4; i++) { const p = applyH(H, src[i][0], src[i][1]); err = Math.max(err, Math.hypot(p[0] - dst[i][0], p[1] - dst[i][1])); }
    check('4点が正しく写る(誤差 < 1e-6)', err < 1e-6, err);
    const Hi = homography(dst, src);
    const q = applyH(Hi, ...applyH(H, 123.4, 56.7));
    check('往復で元に戻る(誤差 < 1e-6)', Math.hypot(q[0] - 123.4, q[1] - 56.7) < 1e-6, q);
    check('一直線上の4点は解けず null', homography([[0, 0], [1, 1], [2, 2], [3, 3]], dst) === null);
    const Id = homography(dst, dst);
    check('同じ4点なら恒等変換', Math.abs(applyH(Id, 50, 60)[0] - 50) < 1e-9 && Math.abs(applyH(Id, 50, 60)[1] - 60) < 1e-9);
  });

  await safe('warp: 紙の検出と補正', () => {
    const W = 300, H = 240;
    const paperQuad = [[60, 40], [240, 50], [270, 210], [30, 200]];
    const inQuad = (x, y) => {
      for (let i = 0; i < 4; i++) {
        const a = paperQuad[i], b = paperQuad[(i + 1) % 4];
        if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false;
      }
      return true;
    };
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = inQuad(x + 0.5, y + 0.5) ? 235 : 35, o = (y * W + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
    }
    const img = { data, width: W, height: H };
    const q = detectPaperQuad(img);
    check('台形の紙が見つかる', !!q);
    let maxErr = 0;
    if (q) for (let i = 0; i < 4; i++) maxErr = Math.max(maxErr, Math.hypot(q[i][0] - paperQuad[i][0], q[i][1] - paperQuad[i][1]));
    check('四隅が画像サイズの 2% 以内(TL,TR,BR,BL の順)', q && maxErr < 0.02 * Math.max(W, H), maxErr.toFixed(2));
    const w = warpQuad(img, q || paperQuad, 210, 150);
    let white = 0;
    for (let i = 0; i < w.width * w.height; i++) if (w.data[i * 4] > 200) white++;
    check('補正後は大部分が白(紙)', white / (w.width * w.height) > 0.97, (white / (w.width * w.height)).toFixed(3));
    check('補正後の大きさが指定どおり', w.width === 210 && w.height === 150);
    const r = rectify(img, q, 210, 297, 800);
    check('rectify: 長辺が maxPx 以下で pxPerMm が返る', Math.max(r.img.width, r.img.height) <= 800 && r.pxPerMm > 0 && Math.abs(r.img.width / r.pxPerMm - 210) < 1.5, `${r.img.width}x${r.img.height} ${r.pxPerMm}`);
    // 紙が画像いっぱいなら全面の四隅（またはほぼ全面）
    const full = new Uint8ClampedArray(W * H * 4).fill(235);
    const qf = detectPaperQuad({ data: full, width: W, height: H });
    check('画像いっぱいの紙は四隅が画像の四隅', qf && Math.hypot(qf[0][0], qf[0][1]) < 6 && Math.hypot(qf[2][0] - W, qf[2][1] - H) < 6);
    // 暗い画像（紙が小さい）は null
    const dark = new Uint8ClampedArray(W * H * 4).fill(30);
    for (let y = 100; y < 120; y++) for (let x = 100; x < 120; x++) { const o = (y * W + x) * 4; dark[o] = dark[o + 1] = dark[o + 2] = 240; }
    check('紙が小さすぎるときは null', detectPaperQuad({ data: dark, width: W, height: H }) === null);
  });

  await safe('threshold: 大津の方法', () => {
    const h = new Float64Array(256);
    h[50] = 100; h[220] = 900;
    const t = otsu(h);
    check('二峰の間(51..220)にしきい値が入る', t > 50 && t <= 220, t);
  });

  await safe('threshold: 照明ムラの補正', () => {
    const W = 320, H = 200;
    const paper = (x) => 255 - (115 * x) / (W - 1); // 左 255 → 右 140
    const strokes = [
      { pts: [[20, 40], [300, 40]], w: 3, v: 0.4, rel: true },
      { pts: [[20, 100], [300, 100]], w: 3, v: 0.6, rel: true },
      { pts: [[160, 20], [160, 180]], w: 3, v: 0.5, rel: true },
    ];
    const { img, lineMask } = render(W, H, strokes, (x) => paper(x));
    let expected = 0;
    for (let i = 0; i < lineMask.length; i++) expected += lineMask[i];
    const r = binarizeEx(img, { light: true, flatten: true, auto: true });
    let fg = 0, far = 0;
    // 線から 4px より遠い前景 = 余計な灰色領域
    const near = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (lineMask[y * W + x]) {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const yy = y + dy, xx = x + dx;
        if (yy >= 0 && yy < H && xx >= 0 && xx < W) near[yy * W + xx] = 1;
      }
    }
    for (let i = 0; i < r.bin.length; i++) if (r.bin[i]) { fg++; if (!near[i]) far++; }
    check('前景の画素数が線の画素数に近い(0.7〜1.6 倍)', fg > 0.7 * expected && fg < 1.6 * expected, `fg=${fg} expected=${expected}`);
    check('線から離れた前景(灰色領域の誤検出)がほぼない', far < 0.01 * expected, `far=${far}`);
    const plain = binarizeEx(img, { light: true, threshold: 170 });
    let pf = 0;
    for (let i = 0; i < plain.bin.length; i++) if (plain.bin[i]) pf++;
    check('(参考)補正なしの固定しきい値では右側の紙が前景になる', pf > 5 * expected, `pf=${pf}`);
    check('自動しきい値は妥当な範囲', r.threshold > 100 && r.threshold <= 235, r.threshold);
    // 何も描かれていない紙は前景なし
    const blank = render(W, H, [], (x) => paper(x)).img;
    const rb = binarizeEx(blank, { light: true, flatten: true, auto: true });
    let bf = 0;
    for (let i = 0; i < rb.bin.length; i++) if (rb.bin[i]) bf++;
    check('無地の紙(グラデーション)は前景ゼロ', bf === 0, bf);
    // 縁の無視
    const edge = render(W, H, [{ pts: [[0, 100], [W, 100]], w: 3, v: 60 }, { pts: [[2, 0], [2, H]], w: 3, v: 60 }]).img;
    const re = binarizeEx(edge, { light: true, flatten: true, auto: true, ignoreBorderPx: 6 });
    let ef = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (re.bin[y * W + x] && (x < 6 || x >= W - 6 || y < 6 || y >= H - 6)) ef++;
    check('ignoreBorderPx: 縁の帯は線なし', ef === 0, ef);
  });

  await safe('pipeline: 交差', () => {
    const W = 300, H = 240;
    const { img } = render(W, H, [
      { pts: [[40, 40], [260, 200]], w: 4, v: 50 },
      { pts: [[40, 200], [260, 40]], w: 4, v: 50 },
    ]);
    const full = Math.hypot(220, 160);
    for (const euler of [false, true]) {
      const r = traceImage(img, { ...CL, euler });
      const lens = r.paths.map((p) => p.length).sort((a, b) => b - a);
      check(`X 字(euler=${euler}): 2 本`, r.paths.length === 2, `n=${r.paths.length}`);
      check(`X 字(euler=${euler}): 各線がほぼ全長(≥ 90%)`, lens.length === 2 && lens[1] > 0.9 * full, lens.map((l) => l.toFixed(0)).join(','));
      check(`X 字(euler=${euler}): info.count が本数`, r.info.count === r.paths.length && r.info.strokeWidth > 2);
    }
    // 浅い角度の交差（約 30°）でも通り抜ける
    const sh = render(W, H, [
      { pts: [[30, 96], [270, 164]], w: 4, v: 50 },
      { pts: [[30, 164], [270, 96]], w: 4, v: 50 },
    ]).img;
    const rs = traceImage(sh, { ...CL, euler: true });
    check('浅い角度(約 32°)の X 字: 2 本', rs.paths.length === 2, `n=${rs.paths.length}`);
  });

  await safe('pipeline: 一筆書き', () => {
    const W = 320, H = 260;
    // 8の字（レムニスケート）
    const pts8 = [];
    for (let i = 0; i <= 160; i++) {
      const t = (i / 160) * 2 * Math.PI, d = 1 + Math.sin(t) * Math.sin(t);
      pts8.push([160 + 110 * Math.cos(t) / d, 130 + 110 * Math.sin(t) * Math.cos(t) / d]);
    }
    const f8 = render(W, H, [{ pts: pts8, w: 4, v: 50 }]).img;
    const r8 = traceImage(f8, { ...CL, euler: true });
    check('8の字(euler): 1 本', r8.paths.length === 1, `n=${r8.paths.length}`);
    check('8の字(euler): 閉じたパス', r8.paths[0] && r8.paths[0].closed);
    check('8の字(euler): 長さが元の曲線に近い(±10%)', r8.paths[0] && Math.abs(r8.paths[0].length / polyLen(pts8) - 1) < 0.1, r8.paths[0] && `${r8.paths[0].length.toFixed(0)} vs ${polyLen(pts8).toFixed(0)}`);

    // T 字
    const T = render(W, H, [
      { pts: [[40, 60], [280, 60]], w: 4, v: 50 },
      { pts: [[160, 60], [160, 220]], w: 4, v: 50 },
    ]).img;
    const rt = traceImage(T, { ...CL, euler: true });
    check('T 字(euler): 2 本', rt.paths.length === 2, `n=${rt.paths.length}`);
    const lensT = rt.paths.map((p) => p.length).sort((a, b) => b - a);
    check('T 字(euler): 横棒がまっすぐ1本で残る(≥ 220px)', lensT[0] > 220, lensT.map((l) => l.toFixed(0)).join(','));

    // 五芒星（5本の直線がつくる自己交差の星）
    const R = 105, cx = 160, cy = 135;
    const v = [];
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5; v.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]); }
    const star = [v[0], v[2], v[4], v[1], v[3], v[0]];
    const rstar = traceImage(render(W, H, [{ pts: star, w: 4, v: 50 }]).img, { ...CL, euler: true });
    check('五芒星(euler): 閉じた 1 本', rstar.paths.length === 1 && rstar.paths[0].closed, `n=${rstar.paths.length}`);
    const rstar2 = traceImage(render(W, H, [{ pts: star, w: 4, v: 50 }]).img, { ...CL, euler: false });
    check('五芒星(euler なしでも通り抜けで): 1 本', rstar2.paths.length === 1, `n=${rstar2.paths.length}`);

    // 尾のついた輪（最少 1 本で描ける）
    const circ = [];
    for (let i = 0; i <= 80; i++) { const t = (i / 80) * 2 * Math.PI; circ.push([160 + 60 * Math.cos(t), 100 + 60 * Math.sin(t)]); }
    const tail = render(W, H, [{ pts: circ, w: 4, v: 50 }, { pts: [[160, 160], [160, 240]], w: 4, v: 50 }]).img;
    const rtail = traceImage(tail, { ...CL, euler: true });
    check('尾のついた輪(euler): 1 本', rtail.paths.length === 1, `n=${rtail.paths.length}`);
    const rtail2 = traceImage(tail, { ...CL, euler: false });
    check('(参考)尾のついた輪(euler なし): 1 本以上', rtail2.paths.length >= 1);

    // 離れた 2 つの図形は 2 本のまま
    const sep = render(W, H, [{ pts: [[30, 40], [150, 40]], w: 4, v: 50 }, { pts: [[30, 200], [150, 200]], w: 4, v: 50 }]).img;
    check('離れた 2 本の線は 2 本', traceImage(sep, { ...CL, euler: true }).paths.length === 2);
  });

  await safe('pipeline: かすれ・すき間', () => {
    const W = 320, H = 120;
    // 太い部分 + 1px の薄い部分 + 1px のすき間(白) + 太い部分
    const strokes = [
      { pts: [[20, 60], [100, 60]], w: 4, v: 50 },
      { pts: [[100, 60], [170, 60]], w: 1, v: 150 },   // 細く薄い
      { pts: [[171, 60], [300, 60]], w: 4, v: 50 },
    ];
    const { img } = render(W, H, strokes);
    // すき間: x=171 の1列を紙の色に戻す
    for (let y = 0; y < H; y++) { const o = (y * W + 171) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = 240; }
    const rFix = traceImage(img, { mode: 'centerline', threshold: 128, minLenPx: 10, smooth: 3 });
    check('(参考)従来設定では途切れて 2 本以上になりうる', rFix.paths.length >= 1);
    const r = traceImage(img, { ...CL, hyst: true, gapPx: 8 });
    check('hyst + close + gapPx: 1 本につながる', r.paths.length === 1 && !r.paths[0].closed, `n=${r.paths.length}`);
    check('その長さが全体(約 280px)に近い', r.paths[0] && r.paths[0].length > 255, r.paths[0] && r.paths[0].length.toFixed(0));
    // すき間だけを gapPx でつなぐ（close なし・hyst なし）
    const g = render(W, H, [{ pts: [[20, 60], [150, 60]], w: 4, v: 50 }, { pts: [[160, 60], [300, 60]], w: 4, v: 50 }]).img;
    const g0 = traceImage(g, { mode: 'centerline', flatten: true, autoThr: true, close: false, minLenPx: 10, gapPx: 0 });
    const g1 = traceImage(g, { mode: 'centerline', flatten: true, autoThr: true, close: false, minLenPx: 10, gapPx: 14 });
    check('gapPx=0 では 2 本、gapPx=14 では 1 本', g0.paths.length === 2 && g1.paths.length === 1, `${g0.paths.length}, ${g1.paths.length}`);
    // 向きが合わない端点はつながない（平行にずれた線）
    const off = render(W, H, [{ pts: [[20, 40], [150, 40]], w: 4, v: 50 }, { pts: [[155, 80], [300, 80]], w: 4, v: 50 }]).img;
    check('向きの合わない近い端点はつながない', traceImage(off, { ...CL, gapPx: 14 }).paths.length === 2);
  });

  await safe('centerline: 低レベルの互換', () => {
    const W = 120, H = 80;
    const cross = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((Math.abs(x - 60) <= 2 && y >= 10 && y < 70) || (Math.abs(y - 40) <= 2 && x >= 20 && x < 100)) cross[y * W + x] = 255;
    const sk = thinZS(cross, W, H);
    check('既定の skeletonPolylines: 十字は 2 本', skeletonPolylines(sk, W, H, {}).length === 2);
    check('clusterPx + euler 指定でも十字は 2 本', skeletonPolylines(sk, W, H, { clusterPx: 6, dirPx: 12, euler: true }).length === 2);
  });

  await safe('photoplan: 出力サイズの向き・四隅の検査・設定', () => {
    const tall = [[10, 10], [310, 14], [316, 440], [6, 436]];     // 縦長（約 0.7）の台形
    const wide = [[10, 10], [440, 14], [436, 310], [6, 306]];     // 横長
    check('quadAspect: 縦長は 1 未満・横長は 1 より大', quadAspect(tall) < 1 && quadAspect(wide) > 1);
    const pt = choosePaperOrient(quadAspect(tall), 210, 297), pl = choosePaperOrient(quadAspect(wide), 297, 210);
    check('choosePaperOrient: 縦長 → 縦 210x297', pt.orient === 'portrait' && pt.w === 210 && pt.h === 297, JSON.stringify(pt));
    check('choosePaperOrient: 横長 → 横 297x210（渡し方によらない）', pl.orient === 'landscape' && pl.w === 297 && pl.h === 210, JSON.stringify(pl));
    check('aspectDiff', Math.abs(aspectDiff(1.1, 1) - 0.1) < 1e-9 && aspectDiff(1, 1) === 0);
    check('isConvexQuad: 台形は true', isConvexQuad(tall, 100));
    check('isConvexQuad: 2隅を入れ替えた砂時計は false', !isConvexQuad([tall[0], tall[2], tall[1], tall[3]], 100));
    check('isConvexQuad: 一直線は false', !isConvexQuad([[0, 0], [10, 10], [20, 20], [30, 30]], 1));
    check('isConvexQuad: 面積が小さすぎれば false', !isConvexQuad([[0, 0], [2, 0], [2, 2], [0, 2]], 100));
    check('fullQuad / isFullQuad', isFullQuad(fullQuad(640, 480), 640, 480) && !isFullQuad(fullQuad(640, 480, 0.02), 640, 480));
    check('sanitizeSettings: 壊れた入力は既定値', JSON.stringify(sanitizeSettings('{oops')) === JSON.stringify(DEFAULT_SETTINGS) && sanitizeSettings(null).mode === 'centerline');
    const st = sanitizeSettings({ mode: 'outline', off: 999, gapMm: -3, borderMm: 'x', outSel: 'custom', euler: false });
    check('sanitizeSettings: 範囲に収め、型の違うものは既定値', st.mode === 'outline' && st.off === 60 && st.gapMm === 0 && st.borderMm === 3 && st.outSel === 'custom' && st.euler === false, JSON.stringify(st));
  });
}
