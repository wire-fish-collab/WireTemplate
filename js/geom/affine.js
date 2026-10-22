// affine.js — 2Dアフィン変換行列 [a,b,c,d,e,f]（SVG の matrix(a b c d e f) と同じ規約）
//
//   x' = a*x + c*y + e
//   y' = b*x + d*y + f
//
// mul(m, n) は「n を先に適用してから m を適用する」合成（= 行列積 m·n）。
// SVG の transform="A B" は A·B なので、左から順に mul していけばよい。
// SVG 読み込み（transform の焼き込み）と、選択ツールの移動・拡大縮小・回転で共用する。

export const IDENT = [1, 0, 0, 1, 0, 0];

export function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export const apply = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
export const translate = (tx, ty) => [1, 0, 0, 1, tx, ty];
export const scale = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
export function rotate(rad, cx = 0, cy = 0) {
  const c = Math.cos(rad), s = Math.sin(rad);
  const m = [c, s, -s, c, 0, 0];
  return about(m, cx, cy);
}
// 点 (cx,cy) を中心に m を適用する行列
export function about(m, cx, cy) {
  return mul(translate(cx, cy), mul(m, translate(-cx, -cy)));
}
export const det = (m) => m[0] * m[3] - m[1] * m[2];
// 面積倍率の平方根 = 線幅などの等方スケール目安
export const scaleFactor = (m) => Math.sqrt(Math.abs(det(m)));

// SVG の transform 属性文字列 → 行列
export function parseTransform(str) {
  let m = IDENT;
  if (!str) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let mt;
  while ((mt = re.exec(str))) {
    const a = mt[2].trim().split(/[\s,]+/).filter((s) => s !== '').map(Number);
    let t = null;
    switch (mt[1]) {
      case 'matrix': if (a.length >= 6) t = a.slice(0, 6); break;
      case 'translate': t = translate(a[0] || 0, a[1] || 0); break;
      case 'scale': t = scale(a[0] ?? 1, a[1] ?? a[0] ?? 1); break;
      case 'rotate': t = rotate(((a[0] || 0) * Math.PI) / 180, a[1] || 0, a[2] || 0); break;
      case 'skewX': t = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': t = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
      default: break;
    }
    if (t && t.every(Number.isFinite)) m = mul(m, t);
  }
  return m;
}
