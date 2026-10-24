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
//
// 【文字】<text>（入れ子の <tspan> 含む）は自由テキストとして読み込む（parsed.texts）。
//   ・位置は x/y と transform（平行移動＋等方拡大。回転・傾きは無視して位置だけ）、大きさは font-size
//     （属性・style・<style> のクラスから。em/% は親の大きさ基準）に拡大率を掛けて mm へ（パスと同じ換算）
//   ・tspan が別の y（または 0 でない dy・Inkscape の sodipodi:role="line"）を持つと新しい行。
//     x が揃った連続する行は 1 つのテキスト（改行つき）にまとめ、揃わないものは別のテキストにする
//   ・text-anchor が middle/end のときは、文字幅の概算ぶん x をずらして左揃えの位置に直す（その行は単独のテキスト）
//
// 【WireTemplate 自身の書き出し（svgexport.js）の読み込み直し】
//   ・<metadata id="wiretemplate"> があれば parsed.wt.project に復元用のプロジェクトを入れる
//     （applyWireTemplateImport が文書に取り込む。記号・線幅・色・注記位置・文字が元のまま戻る）
//   ・無ければ（Illustrator などで保存し直した場合）、id が wt_annotations / wt_title / wt_summary / wt_frame /
//     wt_calib で始まる要素（Illustrator は _ を _x5F_ にするので両方）は飛ばし、wt_p_<記号> の id を持つ
//     パスは記号を戻す。wt_texts の文字は文字として読み込む

import { parsePathD, shapeToD, parseLength, lengthToUnits } from './pathd.js';
import { WT_META_FORMAT, WT_META_VERSION } from './svgexport.js';
import { estimateTextWidth } from '../util.js';
import { parseTransform, mul, apply, translate, scale, IDENT, scaleFactor } from '../geom/affine.js';
import { makePath, DEFAULT_STROKE, DEFAULT_COLOR, pathBBox, translatePath, transformPath } from '../model/path.js';
import { paperDims, normalizeState } from '../model/doc.js';
import { contentBox } from '../print/safe.js';

const SKIP = new Set(['defs', 'clipPath', 'mask', 'symbol', 'metadata', 'title', 'desc', 'style', 'script',
  'linearGradient', 'radialGradient', 'pattern', 'marker', 'image', 'filter', 'foreignObject',
  'namedview', 'switchdummy']);
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const GROUPS = new Set(['g', 'a', 'switch', 'svg']);
const STYLE_PROPS = ['stroke', 'stroke-width', 'fill', 'display', 'font-size', 'text-anchor'];
// WireTemplate が書き出した注記・枠などの id（Illustrator は _ を _x5F_ に直す）。これらの要素は読み込まない
const WT_SKIP_ID = /^wt(?:_|_x5F_)(?:annotations|title|summary|frame|calib)/i;
const WT_PATH_ID = /^wt(?:_|_x5F_)p(?:_|_x5F_)([A-Z]+)/;
const TEXT_DEFAULT_COLOR = '#111111';
const FONT_KW = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32 };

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

// font-size の値 → ユーザー単位。em / % / ex は親の大きさ基準、読めなければ親の値
function resolveFontSize(v, parent) {
  const str = String(v).trim().toLowerCase();
  if (FONT_KW[str]) return FONT_KW[str];
  const L = parseLength(str);
  if (!L || !(L.v >= 0)) return parent;
  if (L.unit === '%') return (parent * L.v) / 100;
  if (L.unit === 'em') return parent * L.v;
  if (L.unit === 'ex') return parent * L.v * 0.5;
  return lengthToUnits(str, parent);
}

// 属性値の先頭の長さ（x="0 8 16" なら 0）。em は fs 基準。無ければ null
function firstLen(el, k, fs) {
  const v = el.getAttribute(k);
  if (v == null) return null;
  const tok = String(v).trim().split(/[\s,]+/)[0];
  if (!tok) return null;
  const L = parseLength(tok);
  if (!L) return null;
  return L.unit === 'em' ? L.v * fs : lengthToUnits(tok, 0);
}

// WireTemplate のメタデータ（<metadata id="wiretemplate">）を探して中身（プロジェクト）を返す。無い・壊れていれば null
export function findWtMeta(root) {
  let found = null;
  const visit = (el) => {
    if (found) return;
    if (nameOf(el) === 'metadata' && el.getAttribute('id') === 'wiretemplate') { found = el; return; }
    childEls(el).forEach(visit);
  };
  visit(root);
  if (!found) return null;
  try {
    const o = JSON.parse((found.textContent || '').trim());
    if (!o || o.format !== WT_META_FORMAT || !(o.version >= 1) || o.version > WT_META_VERSION) return null;
    if (!o.project || o.project.kind !== 'wiretemplate' || !Array.isArray(o.project.paths)) return null;
    return { project: o.project, version: o.version };
  } catch (e) { return null; }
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

  // スタイル解決: 表示属性 < <style> のルール < style 属性。継承するもの（線・塗り・文字の大きさと揃え）を st に積む
  const resolveStyle = (el, name, parentStyle) => {
    const local = {};
    for (const k of STYLE_PROPS) { const v = el.getAttribute(k); if (v != null && v.trim() !== '') local[k] = v.trim(); }
    for (const r of rules) if (matchRule(r, el, name)) Object.assign(local, r.decls);
    Object.assign(local, parseDecls(el.getAttribute('style')));
    const st = { ...parentStyle };
    for (const k of ['stroke', 'stroke-width', 'fill', 'text-anchor']) if (local[k] !== undefined && local[k] !== 'inherit') st[k] = local[k];
    if (local['font-size'] !== undefined && local['font-size'] !== 'inherit') st.fontSize = resolveFontSize(local['font-size'], parentStyle.fontSize ?? 16);
    return { local, st };
  };

  // <text> を行の配列にする。各行 { x, y, text, st }（x, y は text 自身の座標系）
  const collectLines = (textEl, st0) => {
    const lines = [];
    let line = null;
    const fs0 = st0.fontSize ?? 16;
    const cur = { x: firstLen(textEl, 'x', fs0) ?? 0, y: firstLen(textEl, 'y', fs0) ?? 0 };
    cur.x += firstLen(textEl, 'dx', fs0) ?? 0;
    cur.y += firstLen(textEl, 'dy', fs0) ?? 0;
    const startLine = (st) => { line = { x: cur.x, y: cur.y, text: '', st }; lines.push(line); };
    const visit = (node, st) => {
      for (const n of Array.from(node.childNodes || [])) {
        if (n.nodeType === 3 || n.nodeType === 4) {
          const d = n.data ?? n.nodeValue ?? '';
          if (d === '') continue;
          if (!line) startLine(st);
          line.text += d;
          continue;
        }
        if (n.nodeType !== 1) continue;
        const nm = nameOf(n);
        if (nm !== 'tspan' && nm !== 'a' && nm !== 'textpath') continue;
        const r = resolveStyle(n, nm, st);
        if (r.local.display === 'none') continue;
        const fs = r.st.fontSize ?? 16;
        let brk = !line;
        const nx = firstLen(n, 'x', fs), ny = firstLen(n, 'y', fs);
        if (nx != null) cur.x = nx;
        if (ny != null) { if (line && Math.abs(ny - cur.y) > fs * 0.3) brk = true; cur.y = ny; }
        const dx = firstLen(n, 'dx', fs), dy = firstLen(n, 'dy', fs);
        if (dy) { cur.y += dy; if (Math.abs(dy) > fs * 0.3) brk = true; }
        if (n.getAttribute('sodipodi:role') === 'line' && line) brk = true;
        if (brk) { if (dx) cur.x += dx; startLine(r.st); }
        visit(n, r.st);
      }
    };
    visit(textEl, st0);
    return lines;
  };

  // <text> → 自由テキスト（ユーザー単位）。行をまとめる規則は冒頭のコメント参照
  const importText = (el, m, st) => {
    const sf = scaleFactor(m);
    const ents = [];
    for (const ln of collectLines(el, st)) {
      const txt = ln.text.replace(/\s+/g, ' ').trim();
      const size = (ln.st.fontSize ?? 16) * sf;
      if (!txt || !(size > 0)) continue;
      const P = apply(m, [ln.x, ln.y]);
      const anchor = ln.st['text-anchor'] || 'start';
      const w = estimateTextWidth(txt, size);
      const x = anchor === 'middle' ? P[0] - w / 2 : anchor === 'end' ? P[0] - w : P[0];
      const fill = ln.st.fill;
      ents.push({ text: txt, x, y: P[1], size, color: (fill && normalizeColor(fill)) || TEXT_DEFAULT_COLOR });
    }
    let cur = null;
    for (const e of ents) {
      const dy = cur ? e.y - cur.lastY : 0;
      const same = cur && e.color === cur.color && Math.abs(e.size - cur.size) < cur.size * 0.05
        && Math.abs(e.x - cur.x) < cur.size * 0.5 && dy > cur.size * 0.5 && dy < cur.size * 3;
      if (same) { cur.text += '\n' + e.text; cur.lastY = e.y; } else { cur = { ...e, lastY: e.y }; texts.push(cur); }
    }
  };

  const out = [];
  const texts = [];
  const walk = (el, matrix, parentStyle, depth) => {
    const name = nameOf(el);
    if (SKIP.has(name)) return;
    const elId = el.getAttribute('id');
    if (elId && WT_SKIP_ID.test(elId)) return;
    const { local, st } = resolveStyle(el, name, parentStyle);
    if (local.display === 'none') return;

    const m = mul(matrix, parseTransform(el.getAttribute('transform')));

    if (GROUPS.has(name)) { childEls(el).forEach((c) => walk(c, m, st, depth)); return; }
    if (name === 'text') { importText(el, m, st); return; }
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
    // WireTemplate の書き出しで付けた記号（data-wt-label か id=wt_p_<記号>）。複合パスなら最初のサブパスだけ
    const idm = elId ? WT_PATH_ID.exec(elId) : null;
    let label = el.getAttribute('data-wt-label') || (idm ? idm[1] : '');
    const wtStroke = parseFloat(el.getAttribute('data-wt-stroke'));
    for (const sp of subs) {
      const anchors = sp.anchors.map((a) => ({
        p: apply(m, a.p), in: a.in ? apply(m, a.in) : null, out: a.out ? apply(m, a.out) : null,
      }));
      out.push({ anchors, closed: sp.closed, strokeU, color, label, wtStroke: wtStroke > 0 ? wtStroke : null });
      label = '';
    }
  };

  const base = viewBox ? translate(-viewBox[0], -viewBox[1]) : IDENT;
  const rootStyle = {};
  walk(root, base, rootStyle, 0);
  return { paths: out, texts, meta, wt: findWtMeta(root) };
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

// 解析結果 → mm 換算済みのパス・文字の配列
// opts: { dpi: null|72|96|数値, scalePct: 100, texts: true（false なら文字は読み込まない） }
export function finalizeImport(parsed, opts = {}) {
  const { dpi = null, scalePct = 100 } = opts;
  const res = resolveMmPerUnit(parsed.meta, dpi);
  const k = res.mmPerUnit * (scalePct / 100);
  const paths = parsed.paths.map((sp) => makePath({
    closed: sp.closed,
    label: sp.label || '',
    strokeMm: sp.strokeU ? Math.round(sp.strokeU * k * 1000) / 1000 : (sp.wtStroke || DEFAULT_STROKE),
    color: sp.color || DEFAULT_COLOR,
    anchors: sp.anchors.map((a) => ({
      p: [a.p[0] * k, a.p[1] * k], in: a.in ? [a.in[0] * k, a.in[1] * k] : null, out: a.out ? [a.out[0] * k, a.out[1] * k] : null,
    })),
  }));
  const textList = (parsed.texts || []).map((tx) => ({
    text: tx.text, x: tx.x * k, y: tx.y * k, size: Math.min(200, Math.round(tx.size * k * 100) / 100), color: tx.color,
  })).filter((tx) => tx.size > 0);
  const texts = opts.texts === false ? [] : textList;
  return {
    paths, texts, textCount: textList.length, mmPerUnit: k, resolved: res, bbox: boundsOf(paths, texts), illustrator: parsed.meta.illustrator,
  };
}

export function importSvg(text, opts = {}) {
  return finalizeImport(parseSvgText(text), opts);
}

// 文字の外接矩形の概算（render.js の textObjLayout と同じ見積もり）
export function textRect(tx) {
  const lines = String(tx.text).split('\n');
  const w = Math.max(...lines.map((l) => estimateTextWidth(l, tx.size)), tx.size);
  const top = tx.y - tx.size * 0.95;
  return { minX: tx.x, minY: top, maxX: tx.x + w, maxY: top + lines.length * tx.size * 1.25 };
}

export function boundsOf(paths, texts = []) {
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (b) => {
    bb.minX = Math.min(bb.minX, b.minX); bb.maxX = Math.max(bb.maxX, b.maxX);
    bb.minY = Math.min(bb.minY, b.minY); bb.maxY = Math.max(bb.maxY, b.maxY);
  };
  for (const p of paths) if (p.anchors.length) add(pathBBox(p));
  for (const tx of texts) add(textRect(tx));
  return isFinite(bb.minX) ? bb : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

// 用紙の中央に配置する。fit=true なら余白内に収まるよう（拡大はせず）縮小する。
// texts（任意）も同じ変換を掛ける。返り値: 適用した縮小率
export function layoutImported(paths, page, { fit = false } = {}, texts = []) {
  const pd = paperDims(page);
  const bb = boundsOf(paths, texts);
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY;
  let s = 1;
  if (fit) {
    const cb = contentBox(pd, page), aw = cb.maxX - cb.minX, ah = cb.maxY - cb.minY;
    if (w > 0 && h > 0) s = Math.min(1, aw / w, ah / h);
  }
  const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2;
  const m = mul(translate(pd.w / 2, pd.h / 2), mul(scale(s), translate(-cx, -cy)));
  for (const p of paths) transformPath(p, m);
  for (const tx of texts) {
    const q = apply(m, [tx.x, tx.y]);
    tx.x = q[0]; tx.y = q[1]; tx.size = Math.round(tx.size * s * 100) / 100;
  }
  return s;
}

// WireTemplate 自身の書き出し（メタデータつき SVG）を文書に取り込む。位置は書き出し時の文書 mm のまま。
//   ・針金: 記号・線幅・色・注記の位置を保つ。記号が文書内の既存のパス（や同じ SVG の先に取り込んだパス）と
//     重なるときだけ次の空き記号に振り直す（relabeled に数える）。id は振り直す
//   ・自由テキスト: そのまま追加
//   ・タイトル: 文書側の欄が空のときだけ埋める（4 欄とも空なら位置も）
//   ・文書が空（パスも文字も無い）なら、用紙・設定・一覧表の位置も書き出し時のものにする
//   ・注記・引出線・枠・一覧表は作らない（それらは針金や設定から自動で描かれる）
// 返り値: { ids（追加した針金と文字の id）, paths, texts, relabeled }
export function applyWireTemplateImport(doc, project) {
  const st = normalizeState(JSON.parse(JSON.stringify(project)));
  const empty = !doc.paths.length && !doc.texts.length;
  if (empty) {
    doc.state.page = { ...st.page };
    doc.state.settings = { ...st.settings };
    doc.state.summary = { ...st.summary };
  }
  const used = new Set(doc.paths.map((p) => p.label));
  const ids = [];
  let relabeled = 0;
  for (const src of st.paths) {
    const p = makePath({ ...src, id: '', label: '' });
    p.annot = { dx: src.annot.dx, dy: src.annot.dy };
    if (src.label && !used.has(src.label)) p.label = src.label;
    else if (src.label) relabeled++;
    p.id = doc.newId('p');
    doc.addPath(p);           // 記号が空なら次の空き記号を付ける
    used.add(p.label);
    ids.push(p.id);
  }
  for (const src of st.texts) {
    const tx = doc.addText({ text: src.text, x: src.x, y: src.y, size: src.size, color: src.color });
    ids.push(tx.id);
  }
  const T = st.title, D = doc.title;
  const allEmpty = !D.title && !D.author && !D.url && !D.desc;
  for (const k of ['title', 'author', 'url', 'desc']) if (!D[k] && T[k]) D[k] = T[k];
  if (allEmpty && (T.title || T.author || T.url || T.desc)) { D.x = T.x; D.y = T.y; }
  return { ids, paths: st.paths.length, texts: st.texts.length, relabeled };
}

export { translatePath };
