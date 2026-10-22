// fit.js — 点列 → 3次ベジェ（Schneider 法）の当てはめ（DOM非依存）
//
// Philip J. Schneider, "An Algorithm for Automatically Fitting Digitized Curves"
// (Graphics Gems, 1990) を元に、WireTemplate のアンカー形式 {p, in, out} へ出力する。
//   ・弦長パラメータ化 → 最小二乗でハンドル長を決める → 最大誤差が許容を超えたら
//     Newton 法で再パラメータ化 → それでも駄目なら最大誤差の点で分割して再帰
//   ・角（折れ点）検出: 前後 win の弦がなす角が cornerDeg を超える点は「角」として残し、
//     角と角の間を別々に当てはめる（四角の頂点がなまらない）
//   ・角のない閉じた形は、始点で前後の接線を共有して継ぎ目の折れを防ぐ
//   ・ほぼ直線のセグメントはハンドルを持たない直線にする（pathToD が L で出力できる）
// 長さの単位は問わない（px でも mm でも、tol と cornerWin を同じ単位で渡す）。

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, s) => [a[0] * s, a[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
function unit(v) {
  const l = Math.hypot(v[0], v[1]);
  return l < 1e-12 ? [0, 0] : [v[0] / l, v[1] / l];
}

// 連続する重複点を除く。閉じた形では末尾が先頭と同じ点なら捨てる
function dedupe(pts, closed) {
  const out = [];
  for (const p of pts) {
    if (!out.length || dist(out[out.length - 1], p) > 1e-9) out.push([p[0], p[1]]);
  }
  if (closed && out.length > 1 && dist(out[0], out[out.length - 1]) <= 1e-9) out.pop();
  return out;
}

// 隣り合う点の間隔が step 以下になるよう線分を等分して点を足す
function densify(pts, closed, step) {
  const n = pts.length;
  const out = [];
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const d = dist(a, b);
    const k = Math.max(1, Math.ceil(d / step));
    for (let j = 0; j < k; j++) out.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
  }
  if (!closed) out.push([pts[n - 1][0], pts[n - 1][1]]);
  return out;
}

// ── 角の検出: 点 i の前後 k 点の弦がなす折れ角（度）の極大で、しきい値を超えるもの ──
function detectCorners(D, closed, k, cornerDeg) {
  const n = D.length;
  if (n < 2 * k + 1 && !closed) return [];
  const ang = new Float64Array(n);
  const lo = closed ? 0 : k, hi = closed ? n : n - k;
  for (let i = lo; i < hi; i++) {
    const a = D[((i - k) % n + n) % n], b = D[i], c = D[(i + k) % n];
    const v1 = sub(b, a), v2 = sub(c, b);
    const l1 = Math.hypot(v1[0], v1[1]), l2 = Math.hypot(v2[0], v2[1]);
    if (l1 < 1e-9 || l2 < 1e-9) continue;
    const cs = Math.max(-1, Math.min(1, dot(v1, v2) / (l1 * l2)));
    ang[i] = Math.acos(cs) * 180 / Math.PI;
  }
  const cand = [];
  for (let i = lo; i < hi; i++) if (ang[i] > cornerDeg) cand.push(i);
  cand.sort((a, b) => ang[b] - ang[a] || a - b);
  const taken = [];
  for (const i of cand) {
    let ok = true;
    for (const j of taken) {
      let d = Math.abs(i - j);
      if (closed) d = Math.min(d, n - d);
      if (d <= k) { ok = false; break; }
    }
    if (ok) taken.push(i);
  }
  return taken.sort((a, b) => a - b);
}

// ── Schneider 法の本体 ──
const B0 = (u) => { const t = 1 - u; return t * t * t; };
const B1 = (u) => { const t = 1 - u; return 3 * u * t * t; };
const B2 = (u) => { const t = 1 - u; return 3 * u * u * t; };
const B3 = (u) => u * u * u;

function bezAt(b, t) {
  return [
    B0(t) * b[0][0] + B1(t) * b[1][0] + B2(t) * b[2][0] + B3(t) * b[3][0],
    B0(t) * b[0][1] + B1(t) * b[1][1] + B2(t) * b[2][1] + B3(t) * b[3][1],
  ];
}
function bezD1(b, t) {
  const u = 1 - t;
  return [
    3 * u * u * (b[1][0] - b[0][0]) + 6 * u * t * (b[2][0] - b[1][0]) + 3 * t * t * (b[3][0] - b[2][0]),
    3 * u * u * (b[1][1] - b[0][1]) + 6 * u * t * (b[2][1] - b[1][1]) + 3 * t * t * (b[3][1] - b[2][1]),
  ];
}
function bezD2(b, t) {
  const u = 1 - t;
  return [
    6 * u * (b[2][0] - 2 * b[1][0] + b[0][0]) + 6 * t * (b[3][0] - 2 * b[2][0] + b[1][0]),
    6 * u * (b[2][1] - 2 * b[1][1] + b[0][1]) + 6 * t * (b[3][1] - 2 * b[2][1] + b[1][1]),
  ];
}

function chordParams(d) {
  const u = [0];
  for (let i = 1; i < d.length; i++) u.push(u[i - 1] + dist(d[i], d[i - 1]));
  const L = u[u.length - 1] || 1;
  for (let i = 1; i < u.length; i++) u[i] /= L;
  u[u.length - 1] = 1;
  return u;
}

// t1 = 始点での前向き単位接線、t2 = 終点での「内向き」（始点側へ向かう）単位接線
function generateBezier(d, u, t1, t2) {
  const n = d.length;
  const first = d[0], last = d[n - 1];
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let i = 0; i < n; i++) {
    const a0 = mul(t1, B1(u[i])), a1 = mul(t2, B2(u[i]));
    c00 += dot(a0, a0); c01 += dot(a0, a1); c11 += dot(a1, a1);
    const tmp = sub(d[i], add(mul(first, B0(u[i]) + B1(u[i])), mul(last, B2(u[i]) + B3(u[i]))));
    x0 += dot(a0, tmp); x1 += dot(a1, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  let al = 0, ar = 0;
  if (Math.abs(det) > 1e-12) {
    al = (x0 * c11 - x1 * c01) / det;
    ar = (c00 * x1 - c01 * x0) / det;
  }
  const seg = dist(first, last);
  const eps = 1e-6 * seg;
  if (al < eps || ar < eps || al > seg * 3 || ar > seg * 3) { al = ar = seg / 3; }
  return [first, add(first, mul(t1, al)), add(last, mul(t2, ar)), last];
}

function reparam(bez, d, u) {
  return d.map((p, i) => {
    const t = u[i];
    const q = bezAt(bez, t), q1 = bezD1(bez, t), q2 = bezD2(bez, t);
    const diff = sub(q, p);
    const num = dot(diff, q1);
    const den = dot(q1, q1) + dot(diff, q2);
    if (Math.abs(den) < 1e-12) return t;
    return Math.max(0, Math.min(1, t - num / den));
  });
}

function maxError(d, bez, u) {
  let maxD = 0, idx = Math.floor(d.length / 2);
  for (let i = 1; i < d.length - 1; i++) {
    const q = bezAt(bez, u[i]);
    const e = (q[0] - d[i][0]) ** 2 + (q[1] - d[i][1]) ** 2;
    if (e >= maxD) { maxD = e; idx = i; }
  }
  return { err: maxD, idx };
}

// 範囲内で、距離 w 以上離れた最初の点への方向（単位ベクトル）
function tangentFrom(d, w, fromEnd) {
  const n = d.length;
  const base = fromEnd ? d[n - 1] : d[0];
  let v = [0, 0];
  for (let j = 1; j < n; j++) {
    const p = fromEnd ? d[n - 1 - j] : d[j];
    v = sub(p, base);
    if (Math.hypot(v[0], v[1]) >= w) break;
  }
  return unit(v);
}

function fitCubic(d, t1, t2, tolSq, k, out, depth = 0) {
  const n = d.length;
  if (n === 2) {
    const l = dist(d[0], d[1]) / 3;
    out.push([d[0], add(d[0], mul(t1, l)), add(d[1], mul(t2, l)), d[1]]);
    return;
  }
  let u = chordParams(d);
  let bez = generateBezier(d, u, t1, t2);
  let { err, idx } = maxError(d, bez, u);
  if (err < tolSq) { out.push(bez); return; }
  if (err < tolSq * 16) {
    for (let it = 0; it < 6; it++) {
      u = reparam(bez, d, u);
      bez = generateBezier(d, u, t1, t2);
      ({ err, idx } = maxError(d, bez, u));
      if (err < tolSq) { out.push(bez); return; }
    }
  }
  if (depth > 40 || n < 4) { out.push(bez); return; }
  idx = Math.max(1, Math.min(n - 2, idx));
  const a = d[Math.max(0, idx - k)], b = d[Math.min(n - 1, idx + k)];
  const tc = unit(sub(a, b)); // 分割点での接線（始点→終点の逆向き = 内向き）
  const tcFwd = mul(tc, -1);
  fitCubic(d.slice(0, idx + 1), t1, tc, tolSq, k, out, depth + 1);
  fitCubic(d.slice(idx), tcFwd, t2, tolSq, k, out, depth + 1);
}

// セグメント列 → アンカー列。ほぼ直線のセグメントはハンドルを外す
function segsToAnchors(segs, closed, straightTol) {
  const A = [{ p: segs[0][0], in: null, out: segs[0][1] }];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    A.push({ p: s[3], in: s[2], out: i + 1 < segs.length ? segs[i + 1][1] : null });
  }
  if (closed) {
    A[0].in = A[A.length - 1].in;
    A.pop();
  }
  const n = A.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = A[i], b = A[(i + 1) % n];
    const p0 = a.p, p1 = b.p;
    const c1 = a.out || p0, c2 = b.in || p1;
    const L = dist(p0, p1);
    if (L < 1e-9) continue;
    const dx = (p1[0] - p0[0]) / L, dy = (p1[1] - p0[1]) / L;
    const off = (c) => Math.abs((c[0] - p0[0]) * dy - (c[1] - p0[1]) * dx);
    const along = (c) => ((c[0] - p0[0]) * dx + (c[1] - p0[1]) * dy) / L;
    if (off(c1) <= straightTol && off(c2) <= straightTol && along(c1) > -0.05 && along(c2) < 1.05) {
      a.out = null; b.in = null;
    }
  }
  for (const a of A) {
    if (a.in && dist(a.in, a.p) < 1e-9) a.in = null;
    if (a.out && dist(a.out, a.p) < 1e-9) a.out = null;
  }
  return A;
}

/**
 * 点列をベジェのアンカー列に当てはめる。
 * @param {Array<[number,number]>} points
 * @param {{ closed?: boolean, tol?: number, cornerDeg?: number, cornerWin?: number }} opts
 *   tol        許容誤差（点列と同じ単位）
 *   cornerDeg  この角度（度）を超える折れを「角」として残す（既定 50）
 *   cornerWin  折れ角を測る前後の距離（既定 tol*3）
 * @returns {Array<{p:[number,number], in:[number,number]|null, out:[number,number]|null}>}
 */
export function fitCurve(points, opts = {}) {
  let closed = !!opts.closed;
  const tol = Math.max(opts.tol ?? 1, 1e-6);
  const cornerDeg = opts.cornerDeg ?? 50;
  const win = Math.max(opts.cornerWin ?? tol * 3, 1e-6);

  const P = dedupe(points, closed);
  if (P.length === 0) return [];
  if (P.length === 1) return [{ p: P[0], in: null, out: null }];
  if (closed && P.length < 3) closed = false;
  if (P.length === 2) return [{ p: P[0], in: null, out: null }, { p: P[1], in: null, out: null }];

  // 点が多すぎる場合は間隔を広げる（上限 ~20000 点）
  let total = 0;
  for (let i = 1; i < P.length; i++) total += dist(P[i - 1], P[i]);
  if (closed) total += dist(P[P.length - 1], P[0]);
  const step = Math.max(tol, total / 20000);
  const D = densify(P, closed, step);
  const nD = D.length;
  const avg = total / Math.max(1, closed ? nD : nD - 1);
  const k = Math.max(1, Math.min(Math.floor(nD / 4), Math.round(win / Math.max(avg, 1e-9))));
  const tolSq = tol * tol;

  const corners = detectCorners(D, closed, k, cornerDeg);
  const runs = [];
  if (!closed) {
    const cuts = [0, ...corners, nD - 1];
    for (let i = 0; i + 1 < cuts.length; i++) if (cuts[i + 1] > cuts[i]) runs.push(D.slice(cuts[i], cuts[i + 1] + 1));
  } else if (corners.length === 0) {
    runs.push([...D, D[0]]);
  } else {
    const c0 = corners[0];
    const R = [...D.slice(c0), ...D.slice(0, c0)];
    const cuts = [0, ...corners.slice(1).map((c) => c - c0), nD];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const seg = R.slice(cuts[i], cuts[i + 1] + 1);
      if (cuts[i + 1] === nD) seg.push(R[0]);
      runs.push(seg);
    }
  }

  const segs = [];
  const tw = Math.max(win, tol * 2);
  for (const run of runs) {
    if (run.length < 2) continue;
    let t1, t2;
    if (closed && corners.length === 0) {
      // 継ぎ目の接線を共有（前向き t と、終点側の内向き -t）
      // （細かい凹凸に左右されないよう、前後 k 点離れた点どうしの向きを使う）
      const v = unit(sub(D[k % nD], D[((-k) % nD + nD) % nD]));
      t1 = v; t2 = mul(v, -1);
    } else {
      t1 = tangentFrom(run, tw, false);
      t2 = tangentFrom(run, tw, true);
    }
    fitCubic(run, t1, t2, tolSq, k, segs);
  }
  if (!segs.length) return P.map((p) => ({ p, in: null, out: null }));
  return segsToAnchors(segs, closed, tol * 0.15);
}

// アンカー列に一様な拡大・移動を掛けた新しい配列（px → mm 変換用）
export function scaleAnchors(anchors, s, ox = 0, oy = 0) {
  const f = (q) => (q ? [q[0] * s + ox, q[1] * s + oy] : null);
  return anchors.map((a) => ({ p: f(a.p), in: f(a.in), out: f(a.out) }));
}
