// fillet.js — 角の丸め（フィレット）の幾何計算（DOM非依存）
//
// 角のアンカー P で出会う 2 つのセグメント（P に向かう inSeg と P から出る outSeg、どちらも
// 3次ベジェ [p0,c1,c2,p1]）に、半径 r の円を内側から接する形で当て、
//   ・円の中心 C
//   ・各セグメント上の接点（パラメータ t と座標）
//   ・接点間の円弧（90° 以下ずつの3次ベジェ。ハンドル長 k = 4/3·tan(θ/4)·r）
// を求める。
//
// 直線どうし: 角の内角を α として、角から接点までの距離 = r / tan(α/2)（閉じた式）。
// 曲線を含む: 各セグメントを細かく標本化して内側へ r だけオフセットした折れ線を作り、
//   その交点（角に最も近いもの）を中心の初期値にして、「中心から両セグメントまでの最短距離が
//   ともに r」になるようニュートン法で詰める。接点は中心からの最近点（= 接線に垂直な点）。
// 半径が大きすぎて接点がセグメントの外に出る場合は、二分法で求めた最大半径に丸める。
//
// 実際のパスへの適用（アンカーの差し替え）は applyFillet。UI は editor/tools/fillet.js。

import { cubicPoint, cubicDeriv, splitCubic, nearestOnCubic, cubicLength, dist } from './bezier.js';

const SAMPLES = 48;               // オフセット折れ線の分割数（セグメントごと）
const MAX_ANGLE = 179;            // これより浅い（ほぼ一直線の）角は丸めない（度）
const MIN_ANGLE = 1;              // これより鋭い（尖点）角も丸めない
const SHRINK = 1 - 1e-5;          // 最大半径ちょうどは数値的に不安定なので、わずかに手前に取る
const norm = (v) => { const l = Math.hypot(v[0], v[1]); return l > 1e-12 ? [v[0] / l, v[1] / l] : null; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const perp = (v) => [-v[1], v[0]];

// 直線セグメントか（制御点が弦の上にある）
export function isStraightSeg(seg, tol = 1e-6) {
  const [p0, c1, c2, p1] = seg;
  const d = norm([p1[0] - p0[0], p1[1] - p0[1]]);
  if (!d) return true;
  const off = (c) => Math.abs((c[0] - p0[0]) * d[1] - (c[1] - p0[1]) * d[0]);
  return off(c1) <= tol && off(c2) <= tol;
}

// 角 P から離れていく向きの単位接線（atEnd=true: P がセグメントの終点）
function outwardDir(seg, atEnd) {
  const [p0, c1, c2, p1] = seg;
  const cands = atEnd ? [[c2, p1], [c1, p1], [p0, p1]] : [[p0, c1], [p0, c2], [p0, p1]];
  for (const [a, b] of cands) {
    // atEnd: 終点 p1 から内側の点 a へ向かう向き / 始点: p0 から b へ向かう向き
    const v = atEnd ? [a[0] - b[0], a[1] - b[1]] : [b[0] - a[0], b[1] - a[1]];
    const n = norm(v);
    if (n) return n;
  }
  return null;
}

// P から外へ向かう順に並べたオフセット折れ線（sign: 接線の左(+)/右(-)側へ r）
function offsetPolyline(seg, atEnd, r, sign) {
  const [p0, c1, c2, p1] = seg;
  const out = [];
  let lastTau = outwardDir(seg, atEnd);
  for (let i = 0; i <= SAMPLES; i++) {
    const t = atEnd ? 1 - i / SAMPLES : i / SAMPLES;
    const q = cubicPoint(p0, c1, c2, p1, t);
    const d = cubicDeriv(p0, c1, c2, p1, t);
    let tau = norm(atEnd ? [-d[0], -d[1]] : d);
    if (!tau) tau = lastTau;
    lastTau = tau;
    const n = perp(tau);
    out.push([q[0] + n[0] * sign * r, q[1] + n[1] * sign * r]);
  }
  return out;
}

// 折れ線 a と b の交点のうち、基準点 P に最も近いもの（なければ null）
function nearestIntersection(a, b, P) {
  let best = null, bd = Infinity;
  for (let i = 0; i < a.length - 1; i++) {
    const p = a[i], q = a[i + 1];
    const rx = q[0] - p[0], ry = q[1] - p[1];
    for (let j = 0; j < b.length - 1; j++) {
      const s = b[j], u = b[j + 1];
      const sx = u[0] - s[0], sy = u[1] - s[1];
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-14) continue;
      const t = ((s[0] - p[0]) * sy - (s[1] - p[1]) * sx) / den;
      const w = ((s[0] - p[0]) * ry - (s[1] - p[1]) * rx) / den;
      if (t < -1e-9 || t > 1 + 1e-9 || w < -1e-9 || w > 1 + 1e-9) continue;
      const x = [p[0] + rx * t, p[1] + ry * t];
      const d = dist(x, P);
      if (d < bd) { bd = d; best = x; }
    }
  }
  return best;
}

// 半径 r の円の中心と接点を求める。無理（接点がセグメントの外）なら null
function solveCenter(inSeg, outSeg, g, r) {
  const Oin = offsetPolyline(inSeg, true, r, g.signIn);
  const Oout = offsetPolyline(outSeg, false, r, g.signOut);
  let C = nearestIntersection(Oin, Oout, g.P);
  if (!C) return null;
  let ni, no;
  for (let it = 0; it < 10; it++) {
    ni = nearestOnCubic(...inSeg, C);
    no = nearestOnCubic(...outSeg, C);
    const ei = ni.d - r, eo = no.d - r;
    if (Math.abs(ei) < 1e-8 && Math.abs(eo) < 1e-8) break;
    if (ni.d < 1e-9 || no.d < 1e-9) break;
    const gi = [(C[0] - ni.pt[0]) / ni.d, (C[1] - ni.pt[1]) / ni.d];
    const go = [(C[0] - no.pt[0]) / no.d, (C[1] - no.pt[1]) / no.d];
    const det = gi[0] * go[1] - gi[1] * go[0];
    if (Math.abs(det) < 1e-6) break;
    C = [C[0] + (-ei * go[1] + eo * gi[1]) / det, C[1] + (-gi[0] * eo + go[0] * ei) / det];
  }
  ni = nearestOnCubic(...inSeg, C);
  no = nearestOnCubic(...outSeg, C);
  const tol = 1e-3 + r * 1e-3;
  if (Math.abs(ni.d - r) > tol || Math.abs(no.d - r) > tol) return null;
  // 接点で円がセグメントに接している（半径方向が接線に垂直）こと
  const perpErr = (seg, x) => {
    const d = norm(cubicDeriv(...seg, x.t));
    const rad = norm([C[0] - x.pt[0], C[1] - x.pt[1]]);
    return d && rad ? Math.abs(dot(d, rad)) : 0;
  };
  if (perpErr(inSeg, ni) > 0.02 || perpErr(outSeg, no) > 0.02) return null;
  return { C, tIn: ni.t, tOut: no.t, pIn: ni.pt, pOut: no.pt };
}

// 点 a→b を中心 C のまわりに結ぶ円弧（短いほう）を、90° 以下ずつの3次ベジェにする
export function arcToBeziers(C, r, a, b) {
  let a0 = Math.atan2(a[1] - C[1], a[0] - C[0]);
  let a1 = Math.atan2(b[1] - C[1], b[0] - C[0]);
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-4));   // 90° ちょうどが数値誤差で2本にならないよう少し甘く見る
  const th = sweep / n;
  const k = (4 / 3) * Math.tan(th / 4) * r;   // 符号付き（sweep の向きに応じて接線の向きが決まる）
  const pt = (ang) => [C[0] + r * Math.cos(ang), C[1] + r * Math.sin(ang)];
  const tan = (ang) => [-Math.sin(ang), Math.cos(ang)];
  const segs = [];
  for (let i = 0; i < n; i++) {
    const s = a0 + th * i, e = a0 + th * (i + 1);
    const ps = i === 0 ? a : pt(s), pe = i === n - 1 ? b : pt(e);
    const ts = tan(s), te = tan(e);
    segs.push([ps, [ps[0] + ts[0] * k, ps[1] + ts[1] * k], [pe[0] - te[0] * k, pe[1] - te[1] * k], pe]);
  }
  return { segs, sweep };
}

// 角の幾何情報（内角・内側の向き）。丸められない角なら { ok:false, reason }
//   reason: 'degenerate'（長さ0・尖点）| 'straight'（ほぼ一直線）
export function cornerGeometry(inSeg, outSeg) {
  const P = inSeg[3];
  const u = outwardDir(inSeg, true), v = outwardDir(outSeg, false);
  if (!u || !v) return { ok: false, reason: 'degenerate' };
  const cosA = Math.max(-1, Math.min(1, dot(u, v)));
  const alpha = Math.acos(cosA);
  const deg = alpha * 180 / Math.PI;
  if (deg > MAX_ANGLE) return { ok: false, reason: 'straight' };
  if (deg < MIN_ANGLE) return { ok: false, reason: 'degenerate' };
  const b = norm([u[0] + v[0], u[1] + v[1]]);
  const signIn = dot(perp(u), b) >= 0 ? 1 : -1;
  const signOut = dot(perp(v), b) >= 0 ? 1 : -1;
  return { ok: true, P, u, v, alpha, bisector: b, signIn, signOut };
}

// 丸められる最大の半径
export function maxRadius(inSeg, outSeg, g = cornerGeometry(inSeg, outSeg)) {
  if (!g.ok) return 0;
  const Lin = cubicLength(...inSeg), Lout = cubicLength(...outSeg);
  const half = Math.tan(g.alpha / 2);
  if (isStraightSeg(inSeg) && isStraightSeg(outSeg)) return Math.min(Lin, Lout) * half;   // 接点距離 r/tan(α/2) ≤ 短いほうの長さ
  let lo = 0, hi = Math.max(Lin, Lout) * Math.max(1, half) + Math.max(Lin, Lout);
  if (solveCenter(inSeg, outSeg, g, hi)) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (solveCenter(inSeg, outSeg, g, mid)) lo = mid; else hi = mid;
  }
  return lo;
}

// 接点を角から d だけ離した（直線どうしの角）ときの半径。r = d·tan(α/2)（α は内角 rad）
export const radiusFromTangentDist = (alpha, d) => Math.max(0, d) * Math.tan(alpha / 2);

// 接点のハンドルをポインター pt までドラッグしたときの半径（0 ～ 最大半径に丸める）。
//   which = 'in'（inSeg 側の接点）| 'out'（outSeg 側の接点）
//   直線どうし: 角からポインターを辺へ射影した距離 d から r = d·tan(α/2)
//   曲線を含む: ポインターをそのセグメントへ射影した位置(パラメータ t*)を目標に、
//     接点のパラメータがそれに一致する半径を二分法で探す（接点は半径とともに角から遠ざかる）
// 丸められない角なら null
export function radiusFromTangentPoint(inSeg, outSeg, which, pt) {
  const g = cornerGeometry(inSeg, outSeg);
  if (!g.ok) return null;
  const rMax = maxRadius(inSeg, outSeg, g);
  if (isStraightSeg(inSeg) && isStraightSeg(outSeg)) {
    const dir = which === 'in' ? g.u : g.v;
    const d = dot([pt[0] - g.P[0], pt[1] - g.P[1]], dir);
    return Math.min(rMax, radiusFromTangentDist(g.alpha, d));
  }
  const seg = which === 'in' ? inSeg : outSeg;
  const tStar = nearestOnCubic(...seg, pt).t;
  const target = which === 'in' ? 1 - tStar : tStar;   // 角からの進み具合（0=角, 1=反対側の端）
  let lo = 0, hi = rMax;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const sol = solveCenter(inSeg, outSeg, g, mid);
    const prog = sol ? (which === 'in' ? 1 - sol.tIn : sol.tOut) : Infinity;
    if (prog < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// 半径 r で丸める計画。
//   失敗: { ok:false, reason }
//   成功: { ok:true, r（実際の半径）, req（要求値）, rMax, clamped, center, alpha, tIn, tOut, pIn, pOut, arc:[3次ベジェ…], sweep }
//   tIn は inSeg 上、tOut は outSeg 上のパラメータ（接点）
export function planFillet(inSeg, outSeg, r) {
  if (!(r > 0)) return { ok: false, reason: 'degenerate' };
  const g = cornerGeometry(inSeg, outSeg);
  if (!g.ok) return g;
  const rMax = maxRadius(inSeg, outSeg, g);
  if (!(rMax > 1e-6)) return { ok: false, reason: 'degenerate' };
  const clamped = r > rMax * SHRINK;
  const rr = clamped ? rMax * SHRINK : r;
  const sol = solveCenter(inSeg, outSeg, g, rr);
  if (!sol) return { ok: false, reason: 'degenerate' };
  const { segs, sweep } = arcToBeziers(sol.C, rr, sol.pIn, sol.pOut);
  return {
    ok: true, r: rr, req: r, rMax, clamped, center: sol.C, alpha: g.alpha,
    tIn: sol.tIn, tOut: sol.tOut, pIn: sol.pIn, pOut: sol.pOut, arc: segs, sweep,
  };
}

// パスの idx 番目のアンカーに接するセグメントの組。角でなければ null
//   open パスの両端・アンカー3個未満は null。返り値: { inSeg, outSeg, ip, inx }
export function cornerSegs(path, idx) {
  const A = path.anchors, n = A.length;
  if (n < 3 || idx < 0 || idx >= n) return null;
  if (!path.closed && (idx === 0 || idx === n - 1)) return null;
  const ip = (idx - 1 + n) % n, inx = (idx + 1) % n;
  const a = A[ip], c = A[idx], b = A[inx];
  return {
    ip, inx,
    inSeg: [a.p, a.out || a.p, c.in || c.p, c.p],
    outSeg: [c.p, c.out || c.p, b.in || b.p, b.p],
  };
}

const nz = (h, p) => (h && dist(h, p) > 1e-6 ? h : null);
const NEAR = 0.01;   // 接点が隣のアンカーとこの距離(mm)以内なら、新しいアンカーを作らず隣のアンカーを使う

// 計画 plan（planFillet の成功結果）をパスに適用する（破壊的）。idx のアンカーを、
// 接点アンカー + 円弧の途中アンカー + 接点アンカー に置き換える。残る隣接セグメントは
// ド・カステリョ分割で正確に保つ。返り値: 角のあった位置から増減したアンカー数
export function applyFillet(path, idx, plan) {
  const seg = cornerSegs(path, idx);
  if (!seg || !plan || !plan.ok) return 0;
  const A = path.anchors;
  const { ip, inx, inSeg, outSeg } = seg;
  const before = A.length;
  const left = splitCubic(...inSeg, plan.tIn).left;        // A[ip] → 接点1
  const right = splitCubic(...outSeg, plan.tOut).right;    // 接点2 → A[inx]
  const arc = plan.arc;
  const T1 = plan.pIn, T2 = plan.pOut;
  const mergeIn = dist(T1, A[ip].p) < NEAR, mergeOut = dist(T2, A[inx].p) < NEAR;

  const mids = [];
  for (let j = 0; j < arc.length - 1; j++) {
    const m = arc[j][3];
    mids.push({ p: m, in: nz(arc[j][2], m), out: nz(arc[j + 1][1], m) });
  }
  // 直線セグメントは分割後も直線のまま（ハンドルなし）にする
  const lineIn = isStraightSeg(inSeg), lineOut = isStraightSeg(outSeg);
  const first = { p: T1, in: lineIn ? null : nz(left[2], T1), out: nz(arc[0][1], T1) };
  const last = { p: T2, in: nz(arc[arc.length - 1][2], T2), out: lineOut ? null : nz(right[1], T2) };

  // 隣のアンカーの外側ハンドルはそのまま。向かい側のハンドルだけ分割後の値に更新する
  if (mergeIn) A[ip].out = nz(arc[0][1], A[ip].p); else A[ip].out = lineIn ? null : nz(left[1], A[ip].p);
  if (mergeOut) A[inx].in = nz(arc[arc.length - 1][2], A[inx].p); else A[inx].in = lineOut ? null : nz(right[2], A[inx].p);

  const repl = [];
  if (!mergeIn) repl.push(first);
  repl.push(...mids);
  if (!mergeOut) repl.push(last);
  // 円弧が1本で両端とも隣のアンカーに一致する場合、間に置くアンカーが無くなる（弧のみで直結）
  A.splice(idx, 1, ...repl);
  return A.length - before;
}
