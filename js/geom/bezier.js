// bezier.js — 2D 3次ベジェ曲線の数学（DOM非依存）
//
// wirecraft/js/core/bezier.js・geometry.js から 2D 版として移植し、WireTemplate 用に拡張した:
//   ・de Casteljau 分割（アンカー挿入を「正確に」行うため）
//   ・微分、ガウス-ルジャンドル積分による弧長（針金の必要長さ = 弧長）
//   ・導関数の根を使った「きつい」バウンディングボックス
//   ・曲線上の最近点（当たり判定・アンカー挿入位置）
// 点は常に [x, y]（単位 mm）。セグメントは [p0, c1, c2, p1] の4点組で表す。

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a, b, t) => a + (b - a) * t;
export const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// 3次ベジェ上の点（t: 0〜1）
export function cubicPoint(p0, c1, c2, p1, t) {
  const u = 1 - t;
  const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
  return [
    w0 * p0[0] + w1 * c1[0] + w2 * c2[0] + w3 * p1[0],
    w0 * p0[1] + w1 * c1[1] + w2 * c2[1] + w3 * p1[1],
  ];
}

// 1階微分 B'(t)
export function cubicDeriv(p0, c1, c2, p1, t) {
  const u = 1 - t;
  const a = 3 * u * u, b = 6 * u * t, c = 3 * t * t;
  return [
    a * (c1[0] - p0[0]) + b * (c2[0] - c1[0]) + c * (p1[0] - c2[0]),
    a * (c1[1] - p0[1]) + b * (c2[1] - c1[1]) + c * (p1[1] - c2[1]),
  ];
}

// t で2つの3次ベジェに厳密分割（de Casteljau）。left=[p0,..,m], right=[m,..,p1]
export function splitCubic(p0, c1, c2, p1, t) {
  const a = lerp2(p0, c1, t), b = lerp2(c1, c2, t), c = lerp2(c2, p1, t);
  const d = lerp2(a, b, t), e = lerp2(b, c, t);
  const m = lerp2(d, e, t);
  return { left: [p0, a, d, m], right: [m, e, c, p1] };
}

// 均等サンプリングでポリラインに平坦化（当たり判定・テスト用）
export function flattenCubic(p0, c1, c2, p1, segments = 24) {
  const pts = [];
  for (let i = 0; i <= segments; i++) pts.push(cubicPoint(p0, c1, c2, p1, i / segments));
  return pts;
}

// ── 弧長: 16点ガウス-ルジャンドル + 適応分割 ──
const GL_X = [0.0950125098376374, 0.2816035507792589, 0.4580167776572274, 0.6178762444026438,
  0.7554044083550030, 0.8656312023878318, 0.9445750230732326, 0.9894009349916499];
const GL_W = [0.1894506104550685, 0.1826034150449236, 0.1691565193950025, 0.1495959888165767,
  0.1246289712555339, 0.0951585116824928, 0.0622535239386479, 0.0271524594117541];

function glLength(p0, c1, c2, p1) {
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    for (const sgn of [-1, 1]) {
      const t = 0.5 + 0.5 * sgn * GL_X[i];
      const d = cubicDeriv(p0, c1, c2, p1, t);
      sum += GL_W[i] * Math.hypot(d[0], d[1]);
    }
  }
  return 0.5 * sum;
}

// 弧長。全体と左右半分の積分が一致するまで再帰（尖点付近だけ細かくなる）
export function cubicLength(p0, c1, c2, p1, depth = 0) {
  const whole = glLength(p0, c1, c2, p1);
  if (depth >= 10) return whole;
  const { left, right } = splitCubic(p0, c1, c2, p1, 0.5);
  const l = glLength(...left), r = glLength(...right);
  if (Math.abs(l + r - whole) <= 1e-9 * Math.max(1, whole)) return l + r;
  return cubicLength(...left, depth + 1) + cubicLength(...right, depth + 1);
}

// 1軸の極値の t を求める（B'(t)=0 の根）
function axisExtremaT(a, b, c, d) {
  // 導関数 ∝ A(1-t)^2 + 2B(1-t)t + C t^2,  A=b-a, B=c-b, C=d-c
  const A = b - a, B = c - b, C = d - c;
  const qa = A - 2 * B + C, qb = 2 * (B - A), qc = A;
  const ts = [];
  if (Math.abs(qa) < 1e-12) {
    if (Math.abs(qb) > 1e-12) ts.push(-qc / qb);
  } else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      ts.push((-qb + s) / (2 * qa), (-qb - s) / (2 * qa));
    }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

// 曲線そのものにぴったりのバウンディングボックス（制御点ではなく）
export function cubicBBox(p0, c1, c2, p1) {
  const ts = [0, 1, ...axisExtremaT(p0[0], c1[0], c2[0], p1[0]), ...axisExtremaT(p0[1], c1[1], c2[1], p1[1])];
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const t of ts) {
    const p = cubicPoint(p0, c1, c2, p1, t);
    if (p[0] < bb.minX) bb.minX = p[0];
    if (p[0] > bb.maxX) bb.maxX = p[0];
    if (p[1] < bb.minY) bb.minY = p[1];
    if (p[1] > bb.maxY) bb.maxY = p[1];
  }
  return bb;
}

// 曲線上の最近点。粗いサンプリング → 黄金分割探索で精密化
// 返り値: { t, d, pt }
export function nearestOnCubic(p0, c1, c2, p1, q) {
  const N = 24;
  let bestT = 0, bestD = Infinity;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const d = dist(cubicPoint(p0, c1, c2, p1, t), q);
    if (d < bestD) { bestD = d; bestT = t; }
  }
  let lo = Math.max(0, bestT - 1 / N), hi = Math.min(1, bestT + 1 / N);
  const g = 0.6180339887;
  for (let k = 0; k < 28; k++) {
    const m1 = hi - (hi - lo) * g, m2 = lo + (hi - lo) * g;
    const d1 = dist(cubicPoint(p0, c1, c2, p1, m1), q);
    const d2 = dist(cubicPoint(p0, c1, c2, p1, m2), q);
    if (d1 < d2) hi = m2; else lo = m1;
  }
  const t = (lo + hi) / 2;
  const pt = cubicPoint(p0, c1, c2, p1, t);
  return { t, d: dist(pt, q), pt };
}

// クリックだけで置いたアンカー用のなめらか初期ハンドル（Catmull-Rom 風）。
// セグメント a→b の制御点 [c1, c2] を返す（prevPt が無ければ弦方向）
export function autoHandles(prevPt, a, b) {
  const pv = prevPt || a;
  return [
    [a[0] + (b[0] - pv[0]) / 6, a[1] + (b[1] - pv[1]) / 6],
    [b[0] - (b[0] - a[0]) / 6, b[1] - (b[1] - a[1]) / 6],
  ];
}

// ── ポリライン系（geometry.js から） ──
export function polylineLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
}

export function pointSegDist(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1];
  const l2 = abx * abx + aby * aby;
  if (l2 < 1e-12) return { d: Math.hypot(p[0] - a[0], p[1] - a[1]), t: 0 };
  let t = ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / l2;
  t = Math.max(0, Math.min(1, t));
  return { d: Math.hypot(p[0] - (a[0] + abx * t), p[1] - (a[1] + aby * t)), t };
}

// Douglas-Peucker 間引き
export function simplifyPolyline(pts, tol) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop();
    let maxD = -1, maxI = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const { d } = pointSegDist(pts[i], pts[i0], pts[i1]);
      if (d > maxD) { maxD = d; maxI = i; }
    }
    if (maxD > tol) { keep[maxI] = true; stack.push([i0, maxI], [maxI, i1]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// 点列のバウンディングボックス
export function bbox(pts) {
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of pts) {
    if (p[0] < bb.minX) bb.minX = p[0];
    if (p[1] < bb.minY) bb.minY = p[1];
    if (p[0] > bb.maxX) bb.maxX = p[0];
    if (p[1] > bb.maxY) bb.maxY = p[1];
  }
  return bb;
}

// 線分 (a,b) が矩形と交わるか（Liang-Barsky）。マーキー選択用
export function segIntersectsRect(a, b, r) {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - r.minX, r.maxX - a[0], a[1] - r.minY, r.maxY - a[1]];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
