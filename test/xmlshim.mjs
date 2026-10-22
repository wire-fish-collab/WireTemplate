// xmlshim.mjs — node 用の最小 DOMParser（SVG テスト専用）
//
// ブラウザの DOMParser と同じ使い方（parseFromString → documentElement / childNodes /
// getAttribute / textContent / getElementsByTagName）だけを提供する。
// 本物のパーサではないが、test/fixtures の SVG を node でも検証するには十分。

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (m) => ENT[m]);

function makeEl(name, attrs) {
  const el = {
    nodeType: 1, nodeName: name, localName: name.replace(/^.*:/, ''), attrs, childNodes: [], parentNode: null,
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
    get textContent() { return this.childNodes.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join(''); },
    getElementsByTagName(n) {
      const out = [];
      const rec = (e) => { for (const c of e.childNodes) if (c.nodeType === 1) { if (c.nodeName === n || c.localName === n) out.push(c); rec(c); } };
      rec(this);
      return out;
    },
  };
  return el;
}

function parse(text) {
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?\s*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  const root = makeEl('#document', {});
  const stack = [root];
  let m, docEl = null;
  while ((m = re.exec(text))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.childNodes.push({ nodeType: 3, data: m[1] });
    else if (m[2] !== undefined) { if (stack.length > 1) stack.pop(); }
    else if (m[3] !== undefined) {
      const attrs = {};
      const ar = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ar.exec(m[4] || ''))) attrs[a[1]] = decode(a[2] ?? a[3]);
      const el = makeEl(m[3], attrs);
      el.parentNode = top;
      top.childNodes.push(el);
      if (!docEl) docEl = el;
      if (!m[5]) stack.push(el);
    } else if (m[6] !== undefined) top.childNodes.push({ nodeType: 3, data: decode(m[6]) });
  }
  return { documentElement: docEl, getElementsByTagName: (n) => (docEl ? [docEl, ...docEl.getElementsByTagName(n)].filter((e) => e.nodeName === n) : []) };
}

export function installDOMParser() {
  globalThis.DOMParser = class { parseFromString(text) { return parse(text); } };
}
