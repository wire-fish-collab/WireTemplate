// contour.js — 二値マップの領域輪郭を「閉じたループ」として抽出・単純化する（DOM非依存）
//
// Photo2wire/js/contour.js から移植（clipBand は使わないので省略、単純化は優先度付きキューで高速化）。
//   1. クラック追跡: 暗画素と明画素の間の格子辺を、暗領域を左手に見ながら一周たどり、
//      各ブロック（穴も含む）の輪郭を閉じた多角形として得る。座標は画素の「角」（0..W, 0..H）
//   2. Visvalingam–Whyatt 法で単純化: 面積寄与が最小の頂点から順に取り除く。
//      凸凹は徐々に減るが、ループは閉じたまま決して途切れない
//   3. 周長が短すぎるループだけを丸ごと除去（部分的な欠けは起きない）

// 方向: 0=右(+x) 1=下(+y) 2=左(-x) 3=上(-y)
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/**
 * @param {Uint8Array} bin - W*H の 0|255 マップ（255=領域）
 * @param {number} W
 * @param {number} H
 * @param {{ epsilonArea?: number, minPerimeter?: number }} opts
 * @returns {Array<Array<[number,number]>>} 閉ループの配列（先頭点 = 末尾点）
 */
export function traceContours(bin, W, H, opts = {}) {
  const epsilonArea = opts.epsilonArea ?? 4;
  const minPerimeter = opts.minPerimeter ?? 20;
  const out = [];
  for (const ring of traceRawLoops(bin, W, H)) {
    const simp = simplifyClosed(ring, epsilonArea);
    if (simp.length < 3 || pathLen(simp) < minPerimeter) continue;
    simp.push([simp[0][0], simp[0][1]]);
    out.push(simp);
  }
  return out;
}

// クラック追跡で全ループを取り出す（各ループは閉じているが末尾に始点は重複させない）
function traceRawLoops(bin, W, H) {
  const CW = W + 1;
  const out1 = new Int8Array(CW * (H + 1)).fill(-1);
  const out2 = new Int8Array(CW * (H + 1)).fill(-1);

  const addEdge = (cx, cy, dir) => {
    const c = cy * CW + cx;
    if (out1[c] < 0) out1[c] = dir;
    else out2[c] = dir;
  };

  // 暗画素の各辺のうち、隣が暗でないものを「暗を左手に見る向き」で登録
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!bin[i]) continue;
      if (y === 0 || !bin[i - W]) addEdge(x + 1, y, 2);         // 上辺: 左向き
      if (y === H - 1 || !bin[i + W]) addEdge(x, y + 1, 0);     // 下辺: 右向き
      if (x === 0 || !bin[i - 1]) addEdge(x, y, 1);             // 左辺: 下向き
      if (x === W - 1 || !bin[i + 1]) addEdge(x + 1, y + 1, 3); // 右辺: 上向き
    }
  }

  const takeEdge = (c, prevDir) => {
    // 同じ領域に沿い続けるため 左折 > 直進 > 右折 の順で選ぶ
    const prefs = prevDir < 0
      ? [0, 1, 2, 3]
      : [(prevDir + 3) % 4, prevDir, (prevDir + 1) % 4];
    for (const d of prefs) {
      if (out1[c] === d) { out1[c] = -1; return d; }
      if (out2[c] === d) { out2[c] = -1; return d; }
    }
    return -1;
  };

  const loops = [];
  for (let cy = 0; cy <= H; cy++) {
    for (let cx = 0; cx <= W; cx++) {
      if (out1[cy * CW + cx] < 0 && out2[cy * CW + cx] < 0) continue;
      const pts = [[cx, cy]];
      let x = cx, y = cy, dir = -1;
      for (;;) {
        dir = takeEdge(y * CW + x, dir);
        if (dir < 0) break; // 出発点に戻り閉じた
        x += DX[dir];
        y += DY[dir];
        // 直進の連続は中間点を作らない
        const n = pts.length;
        if (n >= 2 &&
            ((pts[n - 1][0] === pts[n - 2][0] && pts[n - 1][0] === x) ||
             (pts[n - 1][1] === pts[n - 2][1] && pts[n - 1][1] === y))) {
          pts[n - 1][0] = x;
          pts[n - 1][1] = y;
        } else {
          pts.push([x, y]);
        }
      }
      if (pts.length >= 4 &&
          pts[pts.length - 1][0] === pts[0][0] && pts[pts.length - 1][1] === pts[0][1]) {
        pts.pop();
      }
      if (pts.length >= 3) loops.push(pts);
    }
  }
  return loops;
}

// Visvalingam–Whyatt 法（閉ループ版）:
// 「前後の頂点と作る三角形の面積」が最小の頂点を取り除く（＝隣り合う2辺を1辺にまとめる）。
// 面積が epsilonArea に達するか、4点になるまで繰り返す。最小ヒープ + 遅延削除で O(n log n)
function simplifyClosed(pts, epsilonArea) {
  const n = pts.length;
  if (n <= 4) return pts.map((p) => [p[0], p[1]]);

  const prev = new Int32Array(n);
  const next = new Int32Array(n);
  const area = new Float64Array(n);
  const alive = new Uint8Array(n).fill(1);
  let count = n;
  for (let i = 0; i < n; i++) { prev[i] = (i - 1 + n) % n; next[i] = (i + 1) % n; }
  const triArea = (i) => {
    const a = pts[prev[i]], b = pts[i], c = pts[next[i]];
    return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  };

  // 最小ヒープ（要素 = [面積, 頂点, 世代]）
  const heap = [];
  const ver = new Int32Array(n);
  const push = (a, i) => {
    heap.push([a, i, ver[i]]);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p][0] <= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = 2 * c + 1, r = l + 1;
        let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        c = m;
      }
    }
    return top;
  };

  for (let i = 0; i < n; i++) { area[i] = triArea(i); push(area[i], i); }
  while (count > 4 && heap.length) {
    const [a, i, v] = pop();
    if (!alive[i] || v !== ver[i]) continue;
    if (a >= epsilonArea) break;
    alive[i] = 0;
    count--;
    const p = prev[i], q = next[i];
    next[p] = q;
    prev[q] = p;
    ver[p]++; ver[q]++;
    area[p] = triArea(p); push(area[p], p);
    area[q] = triArea(q); push(area[q], q);
  }

  const out = [];
  let start = 0;
  while (!alive[start]) start++;
  let cur = start;
  do {
    out.push([pts[cur][0], pts[cur][1]]);
    cur = next[cur];
  } while (cur !== start);
  return out;
}

function pathLen(pts) {
  let len = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    len += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return len;
}
