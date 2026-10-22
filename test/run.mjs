// run.mjs — node で動かすテスト（DOM非依存部分 + 簡易 DOMParser でSVG読込も）
// 使い方: node test/run.mjs
// ブラウザ側は test/test.html を開く（同じ cases.js を使う）。

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { installDOMParser } from './xmlshim.mjs';

installDOMParser();
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const { runAll } = await import('./cases.js');
const { _dicts } = await import('../js/i18n.js');

let pass = 0, fail = 0;
const report = (name, ok, detail = '') => {
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? '  -> ' + detail : ''}`);
};

await runAll(report, async (name) => readFileSync(join(here, 'fixtures', name), 'utf8'));

// ── i18n キーの網羅チェック: ソース中の t('...') と data-i18n の全キーが ja/en に存在すること ──
function walk(dir, out = []) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name);
    if (f.isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}
const keys = new Set(['sel.closed', 'sel.open', 'page.portrait', 'page.landscape']);
for (const f of walk(join(root, 'js'))) {
  if (f.includes('/locales/')) continue;
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\bt\('([a-z]\w*(?:\.\w+)+)'/g)) keys.add(m[1]);
}
const html = readFileSync(join(root, 'index.html'), 'utf8');
for (const m of html.matchAll(/data-i18n(?:-title|-ph)?="([^"]+)"/g)) keys.add(m[1]);
const missing = { ja: [], en: [] };
for (const k of keys) for (const l of ['ja', 'en']) if (!(k in _dicts[l])) missing[l].push(k);
report('i18n: 使われている全キーが ja に存在', missing.ja.length === 0, missing.ja.join(', '));
report('i18n: 使われている全キーが en に存在', missing.en.length === 0, missing.en.join(', '));
const onlyJa = Object.keys(_dicts.ja).filter((k) => !(k in _dicts.en));
const onlyEn = Object.keys(_dicts.en).filter((k) => !(k in _dicts.ja));
report('i18n: ja と en のキーが一致', !onlyJa.length && !onlyEn.length, `ja only: ${onlyJa}, en only: ${onlyEn}`);
const unusedKeys = Object.keys(_dicts.ja).filter((k) => !keys.has(k));
if (unusedKeys.length) console.log('note: unused i18n keys:', unusedKeys.join(', '));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
