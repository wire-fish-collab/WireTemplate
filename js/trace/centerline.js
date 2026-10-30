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
// 交差・一筆書きのための拡張（オプションで有効にする。既定は従来どおり）:
//   ・clusterPx: 近い分岐点（辺の長さが clusterPx 以下。細長い X 字の形なら 2*clusterPx 以下）を1つの交差点にまとめ、間の辺を捨てる
//   ・dirPx: 分岐点での枝の向きを、節点から弧長 dirPx だけ離れた所で測る（細線化のゆがみを避ける）
//   ・throughDeg3 / throughDeg4: 通り抜けの許容角（180° からのずれ）。3叉 / 4叉以上
//   ・euler: 骨格全体を最少本数の一筆書き（オイラー路）に分ける。各点ではまっすぐな出口を優先
//   ・gapPx: 端点どうしをつなぐ距離（joinPx の別名）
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
const LEAF_DIR_PX = 10; // 端点どうしをつなぐときの向きを測る距離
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
 * 線の太さ（px）の見積もり = 線の面積 / 骨格の長さ。骨格の長さは斜めを √2 で数える。
 * @param {Uint8Array} bin - 0|255 の二値マップ
 * @param {Uint8Array} skel - thinZS の結果（0|1）
 * @returns {number} 見つからなければ 1
 */
export function estimateStrokeWidth(bin, skel, W, H) {
  let area = 0;
  for (let i = 0; i < bin.length; i++) if (bin[i]) area++;
  let L = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!skel[i]) continue;
      if (x < W - 1 && skel[i + 1]) L += 1;
      if (y < H - 1) {
        if (skel[i + W]) L += 1;
        else { // 4近傍がつながっていない斜めだけ数える（階段状の骨格で二重に数えない）
          if (x < W - 1 && skel[i + W + 1] && !skel[i + 1]) L += Math.SQRT2;
          if (x > 0 && skel[i + W - 1] && !skel[i - 1]) L += Math.SQRT2;
        }
      }
    }
  }
  if (L < 1) return 1;
  return Math.max(1, area / L);
}

/**
 * @param {Uint8Array} skel - thinZS の結果（0|1）
 * @param {number} W
 * @param {number} H
 * @param {{ spurPx?: number, joinPx?: number, gapPx?: number, smoothIters?: number, clusterPx?: number,
 *           dirPx?: number, throughDeg3?: number, throughDeg4?: number, euler?: boolean }} opts
 *   spurPx 既定 6 / joinPx 既定 8（gapPx があればそちら）/ smoothIters 既定 2 / clusterPx 既定 0（まとめない）/
 *   dirPx 既定 8 / throughDeg3・throughDeg4 既定 35（度）/ euler 既定 false
 * @returns {Array<{pts:Array<[number,number]>, closed:boolean}>} closed の pts は末尾に始点を重複させない
 */
export function skeletonPolylines(skel, W, H, opts = {}) {
  const spurPx = opts.spurPx ?? 6;
  const joinPx = opts.gapPx ?? opts.joinPx ?? 8;
  const smoothIters = opts.smoothIters ?? 2;
  const clusterPx = opts.clusterPx ?? 0; // 0 = 交差点をまとめない（従来どおり）
  const dirPx = opts.dirPx ?? 8;         // 枝の向きを測る、節点からの距離
  const euler = !!opts.euler;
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
  const orient = (en) => (en.side === 'a' ? en.e.pts : en.e.pts.slice().reverse()); // 節点側が先頭の折れ線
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

  // 3b) 交差点のまとめ: 近い分岐点どうしを1つの節点にし、間の短い辺を捨てる
  if (clusterPx > 0) {
    // 浅い角度の交差は分岐点が離れ、間の辺が長くなる。両端が3叉で、それぞれの外側の2本が
    // 間の辺と反対向きに開いている（細長い X 字の形）なら、長めの辺でもまとめる
    const elongated = (e) => {
      for (const side of ['a', 'b']) {
        const node = side === 'a' ? e.a : e.b;
        const ends = endsAt(node);
        if (ends.length !== 3) return false;
        const bridge = outDir(side === 'a' ? e.pts : e.pts.slice().reverse(), dirPx);
        for (const en of ends) {
          if (en.e === e) continue;
          const d = outDir(orient(en), dirPx);
          if (d[0] * bridge[0] + d[1] * bridge[1] > -0.77) return false; // 約 140° 以上開いていない
        }
      }
      return true;
    };
    const cand = [];
    for (const e of edges.values()) {
      if (e.a === e.b || degreeOf(e.a) < 3 || degreeOf(e.b) < 3) continue;
      const l = len(e.pts);
      if (l <= clusterPx || (l <= 2 * clusterPx && elongated(e))) cand.push([l, e]);
    }
    cand.sort((x, y) => x[0] - y[0]);
    const parent = nodes.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const members = new Map(); // 根 -> 節点の配列（2つ以上のときだけ）
    for (const [, e] of cand) {
      const ra = find(e.a), rb = find(e.b);
      if (ra === rb) continue;
      const all = (members.get(ra) || [ra]).concat(members.get(rb) || [rb]);
      if (all.length > 8) continue;
      let ok = true; // かたまりの直径が大きくなりすぎるなら（別々の交差点とみなして）まとめない
      for (let i = 0; i < all.length && ok; i++) {
        for (let j = i + 1; j < all.length; j++) {
          if (Math.hypot(nodes[all[i]].x - nodes[all[j]].x, nodes[all[i]].y - nodes[all[j]].y) > 2 * clusterPx) { ok = false; break; }
        }
      }
      if (!ok) continue;
      parent[rb] = ra; members.set(ra, all); members.delete(rb);
    }
    if (members.size) {
      const centroid = new Map();
      for (const [r, all] of members) {
        let sx = 0, sy = 0;
        for (const i of all) { sx += nodes[i].x; sy += nodes[i].y; }
        centroid.set(r, [sx / all.length, sy / all.length]);
        nodes[r] = { x: sx / all.length, y: sy / all.length };
      }
      for (const e of Array.from(edges.values())) {
        const ra = find(e.a), rb = find(e.b);
        if (!centroid.has(ra) && !centroid.has(rb)) continue;
        if (ra === rb && centroid.has(ra) && len(e.pts) <= 2 * clusterPx) { delEdge(e); continue; } // かたまりの内側の辺
        const pts = e.pts.slice();
        if (centroid.has(ra)) pts[0] = centroid.get(ra);
        if (centroid.has(rb)) pts[pts.length - 1] = centroid.get(rb);
        e.pts = pts;
        if (ra !== e.a) { inc[e.a].delete(e.id); e.a = ra; inc[ra].add(e.id); }
        if (rb !== e.b) { inc[e.b].delete(e.id); e.b = rb; inc[rb].add(e.id); }
      }
    }
  }

  // 一直線につなぐ2本をつないだとき、つなぎ直しで成分が「閉じた輪だけ」に分かれて一筆の本数が増えるか
  // （euler 用。分岐点 n から端 A・B を通り抜けにしたとき、n に残る側と通り抜けの側が切り離され、
  //   どちらかが奇数次の点を持たなくなる = 余分な輪が1本できる、なら true）
  const pairHarmful = (n, ends, ia, ib) => {
    const e1 = ends[ia].e, e2 = ends[ib].e;
    if (nodes.length > 4000) return false;
    const stubDeg = ends.length - 2;
    if (stubDeg === 0) return false;
    if (e1 === e2) return true;
    const o1 = ends[ia].side === 'a' ? e1.b : e1.a, o2 = ends[ib].side === 'a' ? e2.b : e2.a;
    if (o1 === n || o2 === n) return true;
    const seen = new Set([n]);
    const queue = [n];
    while (queue.length) {
      const u = queue.pop();
      for (const id of inc[u]) {
        if (id === e1.id || id === e2.id) continue;
        const e = edges.get(id);
        const v = e.a === u ? e.b : e.a;
        if (!seen.has(v)) { seen.add(v); queue.push(v); }
      }
      const via = u === o1 ? o2 : u === o2 ? o1 : -1; // 通り抜けにした辺が o1 と o2 をつなぐ
      if (via >= 0 && !seen.has(via)) { seen.add(via); queue.push(via); }
    }
    if (seen.has(o1)) return false; // 切り離されない
    // 切り離される。n の側と o1・o2 の側それぞれに奇数次の点があるか
    const comp = new Set([n]);
    const q2 = [n];
    while (q2.length) {
      const u = q2.pop();
      for (const id of inc[u]) {
        const e = edges.get(id);
        const v = e.a === u ? e.b : e.a;
        if (!comp.has(v)) { comp.add(v); q2.push(v); }
      }
    }
    let oddA = 0, oddB = 0;
    for (const u of comp) {
      const d = u === n ? stubDeg : degreeOf(u);
      if (d % 2 === 1) { if (seen.has(u)) oddA++; else oddB++; }
    }
    return oddA === 0 || oddB === 0;
  };

  // 4) 節点での連結（通り抜け）。euler のときは、本数を増やさない通り抜けだけを先に確定する
  const DEV3 = (opts.throughDeg3 ?? 35) * Math.PI / 180; // 一直線とみなす許容（180° からのずれ）: 3叉
  const DEV4 = (opts.throughDeg4 ?? 35) * Math.PI / 180; // 4叉以上
  for (let n = 0; n < nodes.length; n++) {
    let ends = endsAt(n);
    if (ends.length === 2) {
      merge(ends[0].e, ends[0].side, ends[1].e, ends[1].side, true);
    } else if (ends.length >= 3) {
      const lim = ends.length >= 4 ? DEV4 : DEV3;
      for (;;) {
        ends = endsAt(n);
        if (ends.length < 2) break;
        const dirs = ends.map((en) => outDir(orient(en), dirPx));
        const cands = [];
        for (let i = 0; i < ends.length; i++) {
          for (let j = i + 1; j < ends.length; j++) {
            const c = dirs[i][0] * dirs[j][0] + dirs[i][1] * dirs[j][1];
            const dev = Math.PI - Math.acos(Math.max(-1, Math.min(1, c)));
            if (dev <= lim) cands.push({ i, j, dev });
          }
        }
        cands.sort((x, y) => x.dev - y.dev);
        let done = false;
        for (const c of cands) {
          if (euler && pairHarmful(n, ends, c.i, c.j)) continue;
          merge(ends[c.i].e, ends[c.i].side, ends[c.j].e, ends[c.j].side, true);
          done = true;
          break;
        }
        if (!done) break;
      }
    }
  }

  // 5) 端点どうしが近く向きが逆の折れ線を連結（途切れた線をつなぐ）
  //    向きは「線の内側へ」測る。ギャップ方向は、片方の端から見て線の延長（外向き）におおむね一致すること
  {
    const leaves = [];
    for (let n = 0; n < nodes.length; n++) {
      if (inc[n].size !== 1) continue;
      const en = endsAt(n);
      if (en.length !== 1) continue;
      const pts = orient(en[0]);
      leaves.push({ n, pt: pts[0], dir: outDir(pts, LEAF_DIR_PX) });
    }
    if (leaves.length >= 2 && leaves.length <= 20000 && joinPx > 0) {
      const cell = Math.max(1, joinPx);
      const grid = new Map();
      leaves.forEach((l, i) => {
        const key = Math.floor(l.pt[0] / cell) + ',' + Math.floor(l.pt[1] / cell);
        const arr = grid.get(key);
        if (arr) arr.push(i); else grid.set(key, [i]);
      });
      const pairs = [];
      for (let i = 0; i < leaves.length; i++) {
        const li = leaves[i];
        const cx = Math.floor(li.pt[0] / cell), cy = Math.floor(li.pt[1] / cell);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const arr = grid.get((cx + dx) + ',' + (cy + dy));
            if (!arr) continue;
            for (const j of arr) {
              if (j <= i) continue;
              const lj = leaves[j];
              const d = Math.hypot(li.pt[0] - lj.pt[0], li.pt[1] - lj.pt[1]);
              if (d > joinPx) continue;
              const c = li.dir[0] * lj.dir[0] + li.dir[1] * lj.dir[1];
              if (c > -0.85) continue; // 向きが逆（約 30° 以内）でない
              const gx = (lj.pt[0] - li.pt[0]) / (d || 1), gy = (lj.pt[1] - li.pt[1]) / (d || 1);
              if (d > 1.5 && (-(gx * li.dir[0] + gy * li.dir[1]) < 0.6 || gx * lj.dir[0] + gy * lj.dir[1] < 0.6)) continue;
              pairs.push({ i, j, d });
            }
          }
        }
      }
      pairs.sort((x, y) => x.d - y.d);
      for (const p of pairs) {
        const ea = endsAt(leaves[p.i].n), eb = endsAt(leaves[p.j].n);
        if (ea.length !== 1 || eb.length !== 1) continue; // すでに連結された
        merge(ea[0].e, ea[0].side, eb[0].e, eb[0].side, false);
      }
    }
  }

  // 結果をまとめる（なめらか化つき）
  const result = [];
  if (euler) {
    for (const t of eulerTrails(Array.from(edges.values()), nodes, dirPx)) {
      if (t.pts.length >= (t.closed ? 3 : 2)) result.push({ pts: smooth(t.pts, t.closed, smoothIters), closed: t.closed });
    }
  } else {
    for (const e of edges.values()) {
      if (e.pts.length >= 2) result.push({ pts: smooth(e.pts, false, smoothIters), closed: false });
    }
  }
  for (const c of closedOut) {
    if (c.pts.length >= 3) result.push({ pts: smooth(c.pts, true, smoothIters), closed: true });
  }
  return result;
}

// ── 一筆書き（オイラー路）──
// 辺 list（{a,b,pts}。a,b は nodes の添字）を、連結成分ごとに最少本数の道（トレイル）に分ける。
//   1. 奇数次の点を最短距離で組にし、仮想辺でつなぐ（貪欲 + 2-opt。最少本数は組み方によらず 奇数点数/2）
//   2. Hierholzer 法でオイラー閉路を求める。各点では、来た向きから最もまっすぐな本物の辺を優先する
//      （仮想辺は本物の辺がなくなってから）。出発点は次数の小さい点
//   3. 仮想辺の所で閉路を切る。奇数点がない成分は閉じた1本になる
// @returns {Array<{pts:Array<[number,number]>, closed:boolean}>} 閉じたパスは末尾に始点を重複させない
function eulerTrails(list, nodes, dirPx) {
  const vid = new Map();
  const vpos = [];
  const vindex = (n) => {
    let k = vid.get(n);
    if (k === undefined) { k = vpos.length; vid.set(n, k); vpos.push([nodes[n].x, nodes[n].y]); }
    return k;
  };
  const E = list.map((e) => ({
    a: vindex(e.a), b: vindex(e.b), pts: e.pts, virt: false, used: false,
    da: outDir(e.pts, dirPx), db: outDir(e.pts.slice().reverse(), dirPx),
  }));
  const nV = vpos.length;
  const adj = Array.from({ length: nV }, () => []);
  const deg = new Int32Array(nV);
  const link = (ei) => {
    const e = E[ei];
    adj[e.a].push({ ei, side: 0 }); adj[e.b].push({ ei, side: 1 });
    deg[e.a]++; deg[e.b]++;
  };
  E.forEach((_, ei) => link(ei));

  // 連結成分
  const parent = Array.from({ length: nV }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const e of E) { const ra = find(e.a), rb = find(e.b); if (ra !== rb) parent[rb] = ra; }
  const comps = new Map();
  for (let v = 0; v < nV; v++) {
    const r = find(v);
    if (!comps.has(r)) comps.set(r, { vs: [], odd: [] });
    const c = comps.get(r);
    c.vs.push(v);
    if (deg[v] % 2 === 1) c.odd.push(v);
  }

  // 奇数点の組み合わせ（仮想辺）
  const dist = (p, q) => Math.hypot(vpos[p][0] - vpos[q][0], vpos[p][1] - vpos[q][1]);
  for (const c of comps.values()) {
    if (!c.odd.length) continue;
    for (const [p, q] of matchOdd(c.odd, dist, vpos)) {
      E.push({ a: p, b: q, pts: null, virt: true, used: false, da: null, db: null });
      link(E.length - 1);
    }
  }

  const trails = [];
  const buildPts = (steps) => {
    let pts = [];
    for (const s of steps) {
      const e = E[s.ei];
      const seg = s.from === 0 ? e.pts : e.pts.slice().reverse();
      for (let i = pts.length ? 1 : 0; i < seg.length; i++) pts.push(seg[i]);
    }
    return pts;
  };
  for (const c of comps.values()) {
    // 出発点: 次数が最小の点（端点があれば端点）
    let s = c.vs[0];
    for (const v of c.vs) if (deg[v] < deg[s]) s = v;
    const stack = [{ v: s, step: null, inDir: null }];
    const circuit = [];
    while (stack.length) {
      const top = stack[stack.length - 1];
      let best = null, bestScore = -Infinity;
      for (const h of adj[top.v]) {
        const e = E[h.ei];
        if (e.used) continue;
        let sc;
        if (e.virt) sc = -10;
        else {
          const d = h.side === 0 ? e.da : e.db;
          sc = top.inDir ? -(d[0] * top.inDir[0] + d[1] * top.inDir[1]) : 0;
        }
        if (sc > bestScore) { bestScore = sc; best = h; }
      }
      if (!best) { stack.pop(); if (top.step) circuit.push(top.step); continue; }
      const e = E[best.ei];
      e.used = true;
      stack.push({
        v: best.side === 0 ? e.b : e.a,
        step: { ei: best.ei, from: best.side },
        inDir: e.virt ? null : (best.side === 0 ? e.db : e.da),
      });
    }
    circuit.reverse();
    const m = circuit.length;
    if (!m) continue;
    const virtAt = [];
    for (let i = 0; i < m; i++) if (E[circuit[i].ei].virt) virtAt.push(i);
    if (!virtAt.length) {
      const pts = buildPts(circuit);
      if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6) pts.pop();
      trails.push({ pts, closed: true });
      continue;
    }
    let seg = [];
    for (let k = 1; k <= m; k++) {
      const st = circuit[(virtAt[0] + k) % m];
      if (E[st.ei].virt) {
        if (seg.length) trails.push({ pts: buildPts(seg), closed: false });
        seg = [];
      } else seg.push(st);
    }
    if (seg.length) trails.push({ pts: buildPts(seg), closed: false });
  }
  return trails;
}

// 奇数点 vs（添字の配列）を2つずつの組にする。貪欲（近い順）+ 2-opt で距離の合計を減らす。
// 数が多いとき（ノイズだらけ）は、格子をなぞる順に並べて隣どうしを組にする
function matchOdd(vs, dist, vpos) {
  const k = vs.length;
  if (k > 300) {
    const cell = 24;
    const order = vs.slice().sort((p, q) => {
      const rp = Math.floor(vpos[p][1] / cell), rq = Math.floor(vpos[q][1] / cell);
      if (rp !== rq) return rp - rq;
      return (rp % 2 ? -1 : 1) * (vpos[p][0] - vpos[q][0]);
    });
    const out = [];
    for (let i = 0; i + 1 < order.length; i += 2) out.push([order[i], order[i + 1]]);
    return out;
  }
  const all = [];
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) all.push([dist(vs[i], vs[j]), vs[i], vs[j]]);
  all.sort((x, y) => x[0] - y[0]);
  const used = new Set();
  const pairs = [];
  for (const [, p, q] of all) {
    if (used.has(p) || used.has(q)) continue;
    used.add(p); used.add(q);
    pairs.push([p, q]);
  }
  for (let pass = 0; pass < 8; pass++) {
    let improved = false;
    for (let i = 0; i < pairs.length; i++) {
      for (let j = i + 1; j < pairs.length; j++) {
        const [a, b] = pairs[i], [c, d] = pairs[j];
        const cur = dist(a, b) + dist(c, d);
        const alt1 = dist(a, c) + dist(b, d), alt2 = dist(a, d) + dist(b, c);
        if (alt1 < cur - 1e-9 && alt1 <= alt2) { pairs[i] = [a, c]; pairs[j] = [b, d]; improved = true; }
        else if (alt2 < cur - 1e-9) { pairs[i] = [a, d]; pairs[j] = [b, c]; improved = true; }
      }
    }
    if (!improved) break;
  }
  return pairs;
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
