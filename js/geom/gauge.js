// gauge.js — 針金の太さ規格（日本の番手 / AWG / mm のみ）と最近傍の判定
//
// 線幅（= 針金の直径 mm）に最も近い規格を返す。番手は鉄線の #番号 と線径の対応表。

// 日本の番手（#8 4.0mm … #30 0.3mm）
export const JP_GAUGES = [
  { n: 8, d: 4.0 }, { n: 10, d: 3.2 }, { n: 12, d: 2.6 }, { n: 14, d: 2.0 },
  { n: 16, d: 1.6 }, { n: 18, d: 1.2 }, { n: 20, d: 0.9 }, { n: 22, d: 0.7 },
  { n: 24, d: 0.55 }, { n: 26, d: 0.45 }, { n: 28, d: 0.35 }, { n: 30, d: 0.3 },
];

// AWG: d = 0.127 * 92^((36-n)/39) mm（n = 10..30）
export function awgDiameter(n) { return 0.127 * Math.pow(92, (36 - n) / 39); }
export const AWG_GAUGES = [];
for (let n = 10; n <= 30; n++) AWG_GAUGES.push({ n, d: awgDiameter(n) });

export const GAUGE_SYSTEMS = ['jp', 'awg', 'mm'];

// 最も近い規格。system='mm' のときは null（規格名なし）
// 返り値: { system, n, d }
export function nearestGauge(diaMm, system = 'jp') {
  const table = system === 'jp' ? JP_GAUGES : system === 'awg' ? AWG_GAUGES : null;
  if (!table) return null;
  let best = null, bd = Infinity;
  for (const g of table) {
    const dd = Math.abs(g.d - diaMm);
    if (dd < bd - 1e-12) { bd = dd; best = g; }
  }
  return { system, n: best.n, d: best.d };
}

// 集計用キー（同じ規格をまとめる）。mm のみのときは直径そのもの
export function gaugeKey(diaMm, system) {
  const g = nearestGauge(diaMm, system);
  return g ? `${system}${g.n}` : `mm${(+diaMm).toFixed(2)}`;
}

// 針金（直径 d）を、直径 core の芯に1回巻き付けるのに要る長さ mm。
// 中心線は半径 (core + d) / 2 の円で、1周ごとに d だけ進む（ピッチ = d）ので、
// 1周分 = sqrt((π·(core + d))² + d²)。core を省くと「同じ太さの針金に巻く」場合
export function wrapTurnLength(d, core = d) {
  return Math.hypot(Math.PI * (core + d), d);
}
