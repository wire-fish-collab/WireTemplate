// centerline.js — 中心線の抽出（Zhang–Suen 細線化 + 骨格のたどり）（DOM非依存）
//
// Photo2wire/js/vectorize.js の Zhang–Suen 細線化を、型付き配列で高速化して移植した。
// たどり方は WireTemplate 用に作り直している:
//   1. 細線化した骨格（1画素幅）の各画素の近傍数から、端点（1）・分岐点（3以上）・線上の点（2）に分ける
//   2. 隣り合う分岐画素は1つの節点にまとめ（重心）、節点から節点まで（または端点まで）を折れ線にする
//   3. 短い枝（スパー: 端点から分岐点まで spurPx 未満）を削除
//   4. 次数2の節点は前後を連結、分岐点ではほぼ一直線につながる2本を連結（十字・T字で線が通り抜ける）
//   5. 端点どうしが近く（joinPx 以内）向きがほぼ逆の折れ線は連結（途切れた線をつなぐ）
//   6. 閉じた輪（骨格が分岐なしで一周）は閉じたパスにする
// 座標は画素の中心（x+0.5, y+0.5）で、contour.js（画素の角が座標）と同じ座標系になる。

// ── Zhang–Suen 細線化 ──
// bin: W*H の 0|255。返り値: W*H の 0|1（1 = 骨格）
export function thinZS(bin, W, H) {
  const PW = W + 2, PH = H + 2; // 外周1画素の余白をつけて、画像端の形も正しく細線化する
  const g = new Uint8Array(PW * PH);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (bin[y * W + x]) g[(y + 1) * PW + x + 1] = 1;

  // P2..P9 の並び（時計回り、P2=上）
  const o2 = -PW, o3 = -PW + 1, o4 = 1, o5 = PW + 1, o6 = PW, o7 = PW - 1, o8 = -1, o9 = -PW - 1;
  let list = [];
  for (let i = 0; i < g.length; i++) if (g[i]) list.push(i);

  let changed = true;
  while (changed) {
    changed = false;
    for (let sub = 0; sub < 2; sub++) {
      const del = [];
      for (let q = 0; q < list.length; q++) {
        const i = list[q];
        const p2 = g[i + o2], p3 = g[i + o3], p4 = g[i + o4], p5 = g[i + o5];
        const p6 = g[i + o6], p7 = g[i + o7], p8 = g[i + o8], p9 = g[i + o9];
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const A = (!p2 && p3 ? 1 : 0) + (!p3 && p4 ? 1 : 0) + (!p4 && p5 ? 1 : 0) + (!p5 && p6 ? 1 : 0)
          + (!p6 && p7 ? 1 : 0) + (!p7 && p8 ? 1 : 0) + (!p8 && p9 ? 1 : 0) + (!p9 && p2 ? 1 : 0);
        if (A !== 1) continue;
        if (sub === 0) {
          if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
        } else {
          if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
        }
        del.push(i);
      }
      if (del.length) {
        changed = true;
        for (const i of del) g[i] = 0;
        list = list.filter((i) => g[i]);
      }
    }
  }

  // 2x2 の塊が残る場合があるので、連結を保てる画素を1つ消す
  const simple = (i) => {
    const r = [g[i - PW], g[i - PW + 1], g[i + 1], g[i + PW + 1], g[i + PW], g[i + PW - 1], g[i - 1], g[i - PW - 1]];
    let a = 0;
    for (let k = 0; k < 8; k++) if (!r[k] && r[(k + 1) % 8]) a++;
    return a === 1;
  };
  for (let y = 1; y < PH - 2; y++) {
    for (let x = 1; x < PW - 2; x++) {
      const i = y * PW + x;
      if (g[i] && g[i + 1] && g[i + PW] && g[i + PW + 1]) {
        for (const c of [i, i + 1, i + PW, i + PW + 1]) { if (simple(c)) { g[c] = 0; break; } }
      }
    }
  }

  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = g[(y + 1) * PW + x + 1];
  return out;
}

// ── 骨格 → 折れ線 ──
const len = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };

// 節点 pts[0] から弧長 L だけ進んだ点への単位方向
function outDir(pts, L) {
  const p0 = pts[0];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc >= L || i === pts.length - 1) {
      const dx = pts[i][0] - p0[0], dy = pts[i][1] - p0[1];
      const l = Math.hypot(dx, dy) || 1;
      return [dx / l, dy / l];
    }
  }
  return [0, 0];
}

/**
 * @param {Uint8Array} skel - thinZS の結果（0|1）
 * @param {number} W
 * @param {number} H
 * @param {{ spurPx?: number, joinPx?: number, smoothIters?: number }} opts
 * @returns {Array<{pts:Array<[number,number]>, closed:boolean}>} closed の pts は末尾に始点を重複させない
 */
export function skeletonPolylines(skel, W, H, opts = {}) {
  const spurPx = opts.spurPx ?? 6;
  const joinPx = opts.joinPx ?? 8;
  const smoothIters = opts.smoothIters ?? 2;
  const N = W * H;

  // 4近傍を優先した近傍リスト（斜めは、間の4近傍がどちらも空のときだけ）
  const nbrs = (i) => {
    const x = i % W, y = (i / W) | 0;
    const r = [];
    const L = x > 0 && skel[i - 1], R = x < W - 1 && skel[i + 1];
    const U = y > 0 && skel[i - W], D = y < H - 1 && skel[i + W];
    if (L) r.push(i - 1);
    if (R) r.push(i + 1);
    if (U) r.push(i - W);
    if (D) r.push(i + W);
    if (!L && !U && x > 0 && y > 0 && skel[i - W - 1]) r.push(i - W - 1);
    if (!R && !U && x < W - 1 && y > 0 && skel[i - W + 1]) r.push(i - W + 1);
    if (!L && !D && x > 0 && y < H - 1 && skel[i + W - 1]) r.push(i + W - 1);
    if (!R && !D && x < W - 1 && y < H - 1 && skel[i + W + 1]) r.push(i + W + 1);
    return r;
  };

  const deg = new Uint8Array(N);
  const pixels = [];
  for (let i = 0; i < N; i++) if (skel[i]) { pixels.push(i); deg[i] = nbrs(i).length; }

  // 節点（端点 = 次数1 / 分岐画素のかたまり）
  const nodeOf = new Int32Array(N).fill(-1);
  const nodes = []; // {x, y, n}
  for (const i of pixels) {
    if (nodeOf[i] >= 0 || deg[i] === 2 || deg[i] === 0) continue;
    const id = nodes.length;
    const stack = [i];
    nodeOf[i] = id;
    let sx = 0, sy = 0, c = 0;
    while (stack.length) {
      const p = stack.pop();
      sx += (p % W) + 0.5; sy += ((p / W) | 0) + 0.5; c++;
      if (deg[p] < 3) continue;
      for (const q of nbrs(p)) {
        if (nodeOf[q] < 0 && deg[q] >= 3) { nodeOf[q] = id; stack.push(q); }
      }
    }
    nodes.push({ x: sx / c, y: sy / c });
  }

  // 辺（節点 → 節点の折れ線）
  let edgeSeq = 0;
  const edges = new Map(); // id -> {id, a, b, pts}
  const inc = nodes.map(() => new Set());
  const addEdge = (a, b, pts) => {
    const e = { id: edgeSeq++, a, b, pts };
    edges.set(e.id, e);
    inc[a].add(e.id); inc[b].add(e.id);
    return e;
  };
  const delEdge = (e) => { edges.delete(e.id); inc[e.a].delete(e.id); inc[e.b].delete(e.id); };

  const visited = new Uint8Array(N);
  const seenDirect = new Set();
  const closedOut = [];
  for (const p of pixels) {
    const na = nodeOf[p];
    if (na < 0) continue;
    for (const q of nbrs(p)) {
      if (nodeOf[q] === na) continue;
      if (nodeOf[q] >= 0) { // 節点どうしが直接隣り合う
        const key = p < q ? p * N + q : q * N + p;
        if (seenDirect.has(key)) continue;
        seenDirect.add(key);
        addEdge(na, nodeOf[q], [[nodes[na].x, nodes[na].y], [nodes[nodeOf[q]].x, nodes[nodeOf[q]].y]]);
        continue;
      }
      if (visited[q]) continue;
      const pts = [[nodes[na].x, nodes[na].y]];
      let prev = p, cur = q;
      while (nodeOf[cur] < 0) {
        visited[cur] = 1;
        pts.push([(cur % W) + 0.5, ((cur / W) | 0) + 0.5]);
        const nb = nbrs(cur);
        const nx = nb[0] === prev ? nb[1] : nb[0];
        prev = cur;
        cur = nx === undefined ? prev : nx;
        if (cur === prev) break;
      }
      const nbEnd = nodeOf[cur];
      if (nbEnd < 0) continue; // 行き止まり（通常は起きない）
      pts.push([nodes[nbEnd].x, nodes[nbEnd].y]);
      addEdge(na, nbEnd, pts);
    }
  }
  // 節点のない閉じた輪
  for (const s of pixels) {
    if (visited[s] || nodeOf[s] >= 0 || deg[s] !== 2) continue;
    const pts = [];
    let prev = -1, cur = s;
    while (!visited[cur]) {
      visited[cur] = 1;
      pts.push([(cur % W) + 0.5, ((cur / W) | 0) + 0.5]);
      const nb = nbrs(cur);
      const nx = nb[0] !== prev ? nb[0] : nb[1];
      prev = cur;
      cur = nx;
      if (nodeOf[cur] >= 0) break;
    }
    if (pts.length >= 3) closedOut.push({ pts, closed: true });
  }

  // ── グラフ操作 ──
  const degreeOf = (n) => { let d = 0; for (const id of inc[n]) { const e = edges.get(id); if (e.a === n) d++; if (e.b === n) d++; } return d; };
  const endsAt = (n) => {
    const r = [];
    for (const id of inc[n]) { const e = edges.get(id); if (e.a === n) r.push({ e, side: 'a' }); if (e.b === n) r.push({ e, side: 'b' }); }
    return r;
  };
  // e1 の side1 の端と e2 の side2 の端をつないで1本にする。dropDup: つなぎ目の重複点を捨てる
  const merge = (e1, side1, e2, side2, dropDup) => {
    if (e1 === e2) { // 自分自身につなぐ = 閉じた輪
      const pts = e1.pts.slice();
      if (dropDup) pts.pop();
      delEdge(e1);
      closedOut.push({ pts, closed: true });
      return null;
    }
    const p1 = side1 === 'b' ? e1.pts : e1.pts.slice().reverse();
    const o1 = side1 === 'b' ? e1.a : e1.b;
    const p2 = side2 === 'a' ? e2.pts : e2.pts.slice().reverse();
    const o2 = side2 === 'a' ? e2.b : e2.a;
    const pts = p1.concat(dropDup ? p2.slice(1) : p2);
    delEdge(e1); delEdge(e2);
    return addEdge(o1, o2, pts);
  };

  // 3) スパー削除
  const spurs = [];
  for (const e of edges.values()) {
    const da = degreeOf(e.a), db = degreeOf(e.b);
    if ((da === 1 && db >= 3) || (db === 1 && da >= 3)) {
      const l = len(e.pts);
      if (l < spurPx) spurs.push([l, e]);
    }
  }
  spurs.sort((x, y) => x[0] - y[0]);
  for (const [, e] of spurs) {
    if (!edges.has(e.id)) continue;
    const leaf = degreeOf(e.a) === 1 ? e.a : e.b;
    const other = leaf === e.a ? e.b : e.a;
    if (degreeOf(other) < 3) continue; // 他の枝の削除で分岐点でなくなった
    delEdge(e);
  }

  // 4) 節点での連結
  const DEV = 35 * Math.PI / 180; // 一直線とみなす許容（180° からのずれ）
  for (let n = 0; n < nodes.length; n++) {
    let ends = endsAt(n);
    if (ends.length === 2) {
      merge(ends[0].e, ends[0].side, ends[1].e, ends[1].side, true);
    } else if (ends.length >= 3) {
      for (;;) {
        ends = endsAt(n);
        if (ends.length < 2) break;
        const dirs = ends.map((en) => outDir(en.side === 'a' ? en.e.pts : en.e.pts.slice().reverse(), 8));
        let best = null;
        for (let i = 0; i < ends.length; i++) {
          for (let j = i + 1; j < ends.length; j++) {
            const c = dirs[i][0] * dirs[j][0] + dirs[i][1] * dirs[j][1];
            const dev = Math.PI - Math.acos(Math.max(-1, Math.min(1, c)));
            if (dev <= DEV && (!best || dev < best.dev)) best = { i, j, dev };
          }
        }
        if (!best) break;
        merge(ends[best.i].e, ends[best.i].side, ends[best.j].e, ends[best.j].side, true);
      }
    }
  }

  // 5) 端点どうしが近く向きが逆の折れ線を連結
  const leafEnds = () => {
    const r = [];
    for (let n = 0; n < nodes.length; n++) {
      const en = endsAt(n);
      if (en.length === 1) {
        const pts = en[0].side === 'a' ? en[0].e.pts : en[0].e.pts.slice().reverse();
        r.push({ e: en[0].e, side: en[0].side, pt: pts[0], dir: outDir(pts, 10) });
      }
    }
    return r;
  };
  for (let guard = 0; guard < 5000; guard++) {
    const L = leafEnds();
    if (L.length < 2 || L.length > 4000) break;
    let best = null;
    for (let i = 0; i < L.length; i++) {
      for (let j = i + 1; j < L.length; j++) {
        const d = Math.hypot(L[i].pt[0] - L[j].pt[0], L[i].pt[1] - L[j].pt[1]);
        if (d > joinPx || (best && d >= best.d)) continue;
        const c = L[i].dir[0] * L[j].dir[0] + L[i].dir[1] * L[j].dir[1];
        if (c > -0.85) continue; // 向きが逆（約 30° 以内）でない
        // つなぐ方向（i から j）が i の外向きの向きとおおむね一致
        const gx = (L[j].pt[0] - L[i].pt[0]) / (d || 1), gy = (L[j].pt[1] - L[i].pt[1]) / (d || 1);
        if (d > 1.5 && (gx * L[i].dir[0] + gy * L[i].dir[1] < 0.6 || -(gx * L[j].dir[0] + gy * L[j].dir[1]) < 0.6)) continue;
        best = { i, j, d };
      }
    }
    if (!best) break;
    merge(L[best.i].e, L[best.i].side, L[best.j].e, L[best.j].side, false);
  }

  // 結果をまとめる（なめらか化つき）
  const result = [];
  for (const e of edges.values()) {
    if (e.pts.length >= 2) result.push({ pts: smooth(e.pts, false, smoothIters), closed: false });
  }
  for (const c of closedOut) {
    if (c.pts.length >= 3) result.push({ pts: smooth(c.pts, true, smoothIters), closed: true });
  }
  return result;
}

// [1 2 1]/4 の平滑化。開いた線は両端固定、閉じた線は循環
function smooth(pts, closed, iters) {
  let cur = pts.map((p) => [p[0], p[1]]);
  const n = cur.length;
  for (let it = 0; it < iters && n >= 3; it++) {
    const nx = cur.map((p) => [p[0], p[1]]);
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const a = cur[(i - 1 + n) % n], b = cur[i], c = cur[(i + 1) % n];
      nx[i] = [(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4];
    }
    cur = nx;
  }
  return cur;
}
