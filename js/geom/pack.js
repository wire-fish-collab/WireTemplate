// pack.js — 自動整列（棚詰め）と整列・等間隔配置の計算（DOM非依存）
//
// 棚詰め: 高さの大きい順に並べ、右端に届いたら次の段へ。回転はしない。
// 各アイテムは「パスのバウンディングボックス + 注記テキストの領域 + 太さ分」を含む矩形で渡す。

// items: [{id, w, h}]  area: {x, y, w, h}  gap: mm
// 返り値: { places: [{id, x, y}]（矩形の左上）, overflow: 領域の下端を越えたか }
export function shelfPack(items, area, gap = 8) {
  const sorted = items.map((it, i) => ({ ...it, _i: i }))
    .sort((a, b) => (b.h - a.h) || (a._i - b._i));
  const places = [];
  let x = area.x, y = area.y, rowH = 0;
  for (const it of sorted) {
    if (x > area.x && x + it.w > area.x + area.w) {
      y += rowH + gap; x = area.x; rowH = 0;
    }
    places.push({ id: it.id, x, y });
    x += it.w + gap;
    rowH = Math.max(rowH, it.h);
  }
  const overflow = y + rowH > area.y + area.h + 1e-6;
  return { places, overflow };
}

// 整列: rects は {id, minX,minY,maxX,maxY}。返り値は {id: [dx, dy]}
export function alignDeltas(rects, mode) {
  const out = {};
  if (rects.length < 2) return out;
  const minX = Math.min(...rects.map((r) => r.minX)), maxX = Math.max(...rects.map((r) => r.maxX));
  const minY = Math.min(...rects.map((r) => r.minY)), maxY = Math.max(...rects.map((r) => r.maxY));
  for (const r of rects) {
    let dx = 0, dy = 0;
    switch (mode) {
      case 'left': dx = minX - r.minX; break;
      case 'right': dx = maxX - r.maxX; break;
      case 'hcenter': dx = (minX + maxX) / 2 - (r.minX + r.maxX) / 2; break;
      case 'top': dy = minY - r.minY; break;
      case 'bottom': dy = maxY - r.maxY; break;
      case 'vcenter': dy = (minY + maxY) / 2 - (r.minY + r.maxY) / 2; break;
      default: break;
    }
    out[r.id] = [dx, dy];
  }
  return out;
}

// 等間隔: axis 'x' | 'y'。両端は動かさず、間の隙間が等しくなるよう配置
export function distributeDeltas(rects, axis) {
  const out = {};
  if (rects.length < 3) return out;
  const lo = axis === 'x' ? 'minX' : 'minY', hi = axis === 'x' ? 'maxX' : 'maxY';
  const sorted = rects.slice().sort((a, b) => (a[lo] + a[hi]) - (b[lo] + b[hi]));
  const first = sorted[0], last = sorted[sorted.length - 1];
  const total = last[hi] - first[lo];
  const sumSize = sorted.reduce((s, r) => s + (r[hi] - r[lo]), 0);
  const gap = (total - sumSize) / (sorted.length - 1);
  let pos = first[lo];
  for (const r of sorted) {
    const d = pos - r[lo];
    out[r.id] = axis === 'x' ? [d, 0] : [0, d];
    pos += (r[hi] - r[lo]) + gap;
  }
  return out;
}
