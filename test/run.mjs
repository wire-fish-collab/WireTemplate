// run.mjs — node で動かすテスト（DOM非依存部分 + 簡易 DOMParser でSVG読込も）
// 使い方: node test/run.mjs
// ブラウザ側は test/test.html を開く（同じ cases.js を使う）。

import { readFileSync, readdirSync, existsSync } from 'node:fs';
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
const { runTraceTests } = await import('./cases_trace.js');
await runTraceTests(report);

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

// ── PWA: sw.js の precache 一覧・manifest・アイコン・登録条件 ──
// （ファイルツリーとの突き合わせは node 側だけでできるので、ここに置く）
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const list = [...sw.slice(sw.indexOf('// BEGIN PRECACHE'), sw.indexOf('// END PRECACHE')).matchAll(/^\s*'([^']+)',$/gm)].map((m) => m[1]);
const listSet = new Set(list);
report('PWA: sw.js の CACHE が wt-v<数字>', /const CACHE = 'wt-v\d+';/.test(sw));
report('PWA: precache の全ファイルが存在する', list.every((f) => existsSync(join(root, f))), list.filter((f) => !existsSync(join(root, f))).join(', '));
const tree = (d) => walk(join(root, d)).map((f) => f.slice(root.length + 1).split('\\').join('/'));
const missJs = [...tree('js'), 'index.html', 'manifest.webmanifest'].filter((f) => !listSet.has(f));
report('PWA: js/ 配下の全 .js と index.html・manifest が precache に入っている', missJs.length === 0, missJs.join(', '));
const cssFiles = readdirSync(join(root, 'css')).map((f) => 'css/' + f);
report('PWA: css/ の全ファイルが precache に入っている', cssFiles.every((f) => listSet.has(f)));
const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
report('PWA: manifest の必須項目（name/start_url/scope/display/icons）',
  manifest.name === 'WireTemplate' && manifest.start_url === './' && manifest.scope === './' && manifest.display === 'standalone' && manifest.icons.length >= 3);
report('PWA: manifest のアイコンが存在し precache に入っている', manifest.icons.every((i) => existsSync(join(root, i.src)) && listSet.has(i.src)));
report('PWA: manifest に maskable 512 がある', manifest.icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512'));
const hrefs = [...html.matchAll(/<link[^>]+href="([^"]+)"/g)].map((m) => m[1]).filter((h) => !/^(https?:|data:)/.test(h));
report('PWA: index.html の link（manifest・アイコン・css）が存在する', hrefs.every((h) => existsSync(join(root, h))), hrefs.filter((h) => !existsSync(join(root, h))).join(', '));
const ogImg = (html.match(/property="og:image" content="[^"]*\/(icons\/[^"]+)"/) || [])[1];
report('PWA: og:image のファイルが存在する', !!ogImg && existsSync(join(root, ogImg)), ogImg);
report('PWA: og:url が公開URL', html.includes('property="og:url" content="https://wire-fish-collab.github.io/WireTemplate/"'));
const { shouldRegister } = await import('../js/pwa.js');
const L = (url) => { const u = new URL(url); return { search: u.search, hostname: u.hostname, protocol: u.protocol }; };
report('PWA: https では登録する', shouldRegister(L('https://wire-fish-collab.github.io/WireTemplate/')));
report('PWA: https でも ?nosw なら登録しない', !shouldRegister(L('https://example.com/?nosw')));
report('PWA: localhost は既定で登録しない', !shouldRegister(L('http://localhost:8933/')));
report('PWA: localhost は ?sw で登録する', shouldRegister(L('http://localhost:8933/?sw')));
report('PWA: localhost で ?sw&nosw なら登録しない', !shouldRegister(L('http://localhost:8933/?sw&nosw')));
report('PWA: http の公開ホストでは登録しない', !shouldRegister(L('http://example.com/')));
report('PWA: Service Worker 非対応なら登録しない', !shouldRegister(L('https://example.com/'), false));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
