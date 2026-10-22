// svgimport.js — SVG ファイルの読み込み（パス化・transform の焼き込み・単位の mm 換算）
//
// 手順:
//   1) parseSvgText: DOMParser で解析し、要素を再帰的にたどって path/rect/circle/ellipse/line/
//      polyline/polygon（と単純な <use>）を3次ベジェのパスにする。入れ子の <g> と transform
//      （matrix/translate/scale/rotate/skewX/skewY）は座標に焼き込み、defs/clipPath/mask/symbol
//      などの中身は無視する。複合パスは1サブパス=1パス（針金1本）に分ける。
//      線幅は属性・style 属性・<style> のクラスから読み、継承と transform の拡大率を反映する。
//      この段階ではまだ「SVGのユーザー単位」のまま。
//   2) resolveMmPerUnit: 1ユーザー単位が何 mm かを決める。
//      ・ルートの width/height が mm/cm/in/pt/pc → その寸法と viewBox から換算
//      ・px・単位なし → Illustrator 製なら 72dpi、それ以外は 96dpi と推定（ダイアログで変更可）
//   3) finalizeImport: mm 換算してパス配列（アプリ内のパス形式）にする。
//   4) layoutImported: 用紙の中央に置く／「用紙に収める」で縮小。

import { parsePathD, shapeToD, parseLength, lengthToUnits } from './pathd.js';
import { parseTransform, mul, apply, translate, scale, IDENT, scaleFactor } from '../geom/affine.js';
import { makePath, DEFAULT_STROKE, DEFAULT_COLOR, pathBBox, translatePath, transformPath } from '../model/path.js';
import { paperDims } from '../model/doc.js';
import { contentBox } from '../print/safe.js';

const SKIP = new Set(['defs', 'clipPath', 'mask', 'symbol', 'metadata', 'title', 'desc', 'style', 'script',
  'linearGradient', 'radialGradient', 'pattern', 'marker', 'image', 'text', 'filter', 'foreignObject',
  'namedview', 'switchdummy']);
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const GROUPS = new Set(['g', 'a', 'switch', 'svg']);
const STYLE_PROPS = ['stroke', 'stroke-width', 'fill', 'display'];

const nameOf = (el) => (el.localName || el.nodeName || '').toLowerCase().replace(/^.*:/, '');
const childEls = (el) => Array.from(el.childNodes || []).filter((n) => n.nodeType === 1);

// 色の正規化: #rgb / #rrggbb / rgb(r,g,b) → '#rrggbb'。不明（url(), currentColor 等）は null
const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080', grey: '#808080', orange: '#ffa500', yellow: '#ffff00', purple: '#800080' };
export function normalizeColor(s) {
  if (!s) return null;
  s = String(s).trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return '#' + m[1].split('').map((c) => c + c).join('');
  m = /^#([0-9a-f]{6})$/.exec(s);
  if (m) return '#' + m[1];
  m = /^rgb\(\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)/.exec(s);
  if (m) {
    const c = m.slice(1, 4).map((v) => {
      const x = v.endsWith('%') ? (parseFloat(v) * 255) / 100 : parseFloat(v);
      return Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0');
    });
    return '#' + c.join('');
  }
  return null;
}

function parseDecls(str) {
  const o = {};
  for (const part of String(str || '').split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim().toLowerCase(), v = part.slice(i + 1).trim().replace(/\s*!important$/, '');
    if (STYLE_PROPS.includes(k)) o[k] = v;
  }
  return o;
}

// <style> のルールを簡易解析（.class / tag / #id / tag.class / *）
function parseStyleSheets(root) {
  const rules = [];
  const visit = (el) => {
    if (nameOf(el) === 'style') {
      const css = (el.textContent || '').replace(/\/\*[\s\S]*?\*\//g, '');
      const re = /([^{}@]+)\{([^}]*)\}/g;
      let m;
      while ((m = re.exec(css))) {
        const decls = parseDecls(m[2]);
        if (!Object.keys(decls).length) continue;
        for (const selRaw of m[1].split(',')) {
          const sel = selRaw.trim();
          const mm = /^([a-zA-Z][\w-]*|\*)?((?:\.[\w-]+)*)(#[\w-]+)?$/.exec(sel);
          if (!mm) continue;
          const cls = mm[2] ? mm[2].split('.').filter(Boolean) : [];
          const spec = (mm[3] ? 100 : 0) + cls.length * 10 + (mm[1] && mm[1] !== '*' ? 1 : 0);
          rules.push({ tag: mm[1] && mm[1] !== '*' ? mm[1] : null, cls, id: mm[3] ? mm[3].slice(1) : null, decls, spec, order: rules.length });
        }
      }
    }
    childEls(el).forEach(visit);
  };
  visit(root);
  return rules.sort((a, b) => (a.spec - b.spec) || (a.order - b.order));
}

function matchRule(rule, el, tag) {
  if (rule.tag && rule.tag !== tag) return false;
  if (rule.id && el.getAttribute('id') !== rule.id) return false;
  if (rule.cls.length) {
    const have = (el.getAttribute('class') || '').split(/\s+/);
    if (!rule.cls.every((c) => have.includes(c))) return false;
  }
  return true;
}

export function parseSvgText(text) {
  const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = xml.documentElement;
  if (!root || nameOf(root) !== 'svg' || (xml.getElementsByTagName('parsererror').length > 0)) {
    throw new Error('invalid svg');
  }
  const illustrator = /Adobe\s*Illustrator|&ns_(?:ai|extend|graphs|flows|vars|imrep|custom|sfw);|<i:pgf|\sdata-name="/i.test(text);

  const vbAttr = root.getAttribute('viewBox');
  let viewBox = null;
  if (vbAttr) {
    const v = vbAttr.trim().split(/[\s,]+/).map(Number);
    if (v.length === 4 && v.every(Number.isFinite) && v[2] > 0 && v[3] > 0) viewBox = v;
  }
  const meta = {
    viewBox, illustrator,
    width: parseLength(root.getAttribute('width')),
    height: parseLength(root.getAttribute('height')),
  };

  const rules = parseStyleSheets(root);
  const idMap = new Map();
  const collect = (el) => { const id = el.getAttribute('id'); if (id) idMap.set(id, el); childEls(el).forEach(collect); };
  collect(root);

  const out = [];
  const walk = (el, matrix, parentStyle, depth) => {
    const name = nameOf(el);
    if (SKIP.has(name)) return;
    // 1) スタイル解決: 表示属性 < <style> のルール < style 属性
    const local = {};
    for (const k of STYLE_PROPS) { const v = el.getAttribute(k); if (v != null && v.trim() !== '') local[k] = v.trim(); }
    for (const r of rules) if (matchRule(r, el, name)) Object.assign(local, r.decls);
    Object.assign(local, parseDecls(el.getAttribute('style')));
    if (local.display === 'none') return;
    const st = { ...parentStyle };
    for (const k of ['stroke', 'stroke-width', 'fill']) if (local[k] !== undefined && local[k] !== 'inherit') st[k] = local[k];

    const m = mul(matrix, parseTransform(el.getAttribute('transform')));

    if (GROUPS.has(name)) { childEls(el).forEach((c) => walk(c, m, st, depth)); return; }
    if (name === 'use') {
      if (depth > 8) return;
      const href = el.getAttribute('href') || el.getAttribute('xlink:href');
      const target = href && href.startsWith('#') ? idMap.get(href.slice(1)) : null;
      if (!target) return;
      const ux = lengthToUnits(el.getAttribute('x')), uy = lengthToUnits(el.getAttribute('y'));
      walk(target, mul(m, translate(ux, uy)), st, depth + 1);
      return;
    }
    if (!SHAPES.has(name)) return;

    const d = shapeToD(name, (k) => el.getAttribute(k));
    let subs;
    try { subs = parsePathD(d); } catch (e) { return; }
    const strokeVal = st.stroke;
    const hasStroke = strokeVal !== undefined && strokeVal !== 'none' && strokeVal !== 'transparent';
    let strokeU = null;
    if (hasStroke) {
      const sw = st['stroke-width'] !== undefined ? lengthToUnits(st['stroke-width'], 1) : 1;
      strokeU = sw * scaleFactor(m);
      if (!(strokeU > 0)) strokeU = null;
    }
    const color = hasStroke ? normalizeColor(strokeVal) : null;
    for (const sp of subs) {
      const anchors = sp.anchors.map((a) => ({
        p: apply(m, a.p), in: a.in ? apply(m, a.in) : null, out: a.out ? apply(m, a.out) : null,
      }));
      out.push({ anchors, closed: sp.closed, strokeU, color });
    }
  };

  const base = viewBox ? translate(-viewBox[0], -viewBox[1]) : IDENT;
  const rootStyle = {};
  walk(root, base, rootStyle, 0);
  return { paths: out, meta };
}

// 1ユーザー単位 = 何 mm か。dpi を指定すると「ユーザー単位 = その dpi の px」とみなす
const ABS_MM = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6 };
export function resolveMmPerUnit(meta, dpi = null) {
  if (dpi) return { mmPerUnit: 25.4 / dpi, dpi, kind: 'dpi' };
  const w = meta.width;
  if (w && ABS_MM[w.unit]) {
    const widthMm = w.v * ABS_MM[w.unit];
    const mmPerUnit = meta.viewBox ? widthMm / meta.viewBox[2] : 25.4 / 96;
    return { mmPerUnit, dpi: null, kind: 'absolute' };
  }
  const useDpi = meta.illustrator ? 72 : 96;
  if (w && (w.unit === 'px' || w.unit === '') && w.v > 0 && meta.viewBox) {
    return { mmPerUnit: (w.v * 25.4 / useDpi) / meta.viewBox[2], dpi: useDpi, kind: 'px' };
  }
  return { mmPerUnit: 25.4 / useDpi, dpi: useDpi, kind: 'px' };
}

// 解析結果 → mm 換算済みのパス配列
// opts: { dpi: null|72|96|数値, scalePct: 100 }
export function finalizeImport(parsed, opts = {}) {
  const { dpi = null, scalePct = 100 } = opts;
  const res = resolveMmPerUnit(parsed.meta, dpi);
  const k = res.mmPerUnit * (scalePct / 100);
  const paths = parsed.paths.map((sp) => makePath({
    closed: sp.closed,
    strokeMm: sp.strokeU ? Math.round(sp.strokeU * k * 1000) / 1000 : DEFAULT_STROKE,
    color: sp.color || DEFAULT_COLOR,
    anchors: sp.anchors.map((a) => ({
      p: [a.p[0] * k, a.p[1] * k], in: a.in ? [a.in[0] * k, a.in[1] * k] : null, out: a.out ? [a.out[0] * k, a.out[1] * k] : null,
    })),
  }));
  return { paths, mmPerUnit: k, resolved: res, bbox: boundsOf(paths), illustrator: parsed.meta.illustrator };
}

export function importSvg(text, opts = {}) {
  return finalizeImport(parseSvgText(text), opts);
}

export function boundsOf(paths) {
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of paths) {
    if (!p.anchors.length) continue;
    const b = pathBBox(p);
    bb.minX = Math.min(bb.minX, b.minX); bb.maxX = Math.max(bb.maxX, b.maxX);
    bb.minY = Math.min(bb.minY, b.minY); bb.maxY = Math.max(bb.maxY, b.maxY);
  }
  return isFinite(bb.minX) ? bb : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

// 用紙の中央に配置する。fit=true なら余白内に収まるよう（拡大はせず）縮小する。
// 返り値: 適用した縮小率
export function layoutImported(paths, page, { fit = false } = {}) {
  const pd = paperDims(page);
  const bb = boundsOf(paths);
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY;
  let s = 1;
  if (fit) {
    const cb = contentBox(pd, page), aw = cb.maxX - cb.minX, ah = cb.maxY - cb.minY;
    if (w > 0 && h > 0) s = Math.min(1, aw / w, ah / h);
  }
  const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2;
  const m = mul(translate(pd.w / 2, pd.h / 2), mul(scale(s), translate(-cx, -cy)));
  for (const p of paths) transformPath(p, m);
  return s;
}
export { translatePath };
