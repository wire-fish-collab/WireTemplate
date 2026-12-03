// sw.js — Service Worker: アプリ本体をキャッシュして、オフラインでも開けるようにする
//
// ・cache-first: キャッシュにあればそれを返す。無ければネットワーク（同一オリジンの GET のみ扱う）
// ・CACHE の名前にバージョン番号を入れる。リリースのたびに上げる（tools/build-sw-list.py --bump）。
//   新しい SW は install でキャッシュを作り直し、待機状態になる。画面の「再読み込み」ボタン
//   （main.js → js/pwa.js）が SKIP_WAITING を送ったときに有効になる。古いキャッシュは activate で削除。
// ・precache のファイル名は sw.js からの相対パス（GitHub Pages のサブパスでも動く）。
//   一覧は tools/build-sw-list.py がファイルツリーから作り直す（BEGIN/END の間だけ書き換わる）。
// ・install の取得は HTTP キャッシュを通さない（cache: 'reload'）ので、Pages の max-age で古いファイルを拾わない。

const CACHE = 'wt-v6';

// BEGIN PRECACHE
const PRECACHE = [
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon.svg',
  'js/annot/labels.js',
  'js/annot/summary.js',
  'js/annot/titleblock.js',
  'js/demo.js',
  'js/editor/editor.js',
  'js/editor/ops.js',
  'js/editor/overlay.js',
  'js/editor/tools/anchors.js',
  'js/editor/tools/direct.js',
  'js/editor/tools/ends.js',
  'js/editor/tools/fillet.js',
  'js/editor/tools/pen.js',
  'js/editor/tools/select.js',
  'js/editor/tools/text.js',
  'js/editor/view.js',
  'js/geom/affine.js',
  'js/geom/bezier.js',
  'js/geom/ends.js',
  'js/geom/fillet.js',
  'js/geom/fit.js',
  'js/geom/gauge.js',
  'js/geom/pack.js',
  'js/i18n.js',
  'js/io/pathd.js',
  'js/io/project.js',
  'js/io/savefile.js',
  'js/io/svgexport.js',
  'js/io/svgimport.js',
  'js/locales/en.js',
  'js/locales/ja.js',
  'js/main.js',
  'js/model/doc.js',
  'js/model/path.js',
  'js/print/print.js',
  'js/print/safe.js',
  'js/pwa.js',
  'js/render/render.js',
  'js/trace/centerline.js',
  'js/trace/contour.js',
  'js/trace/photoplan.js',
  'js/trace/pipeline.js',
  'js/trace/runner.js',
  'js/trace/threshold.js',
  'js/trace/warp.js',
  'js/trace/worker.js',
  'js/ui/chrome.js',
  'js/ui/files.js',
  'js/ui/help.js',
  'js/ui/icons.js',
  'js/ui/importdialog.js',
  'js/ui/panel.js',
  'js/ui/photodialog.js',
  'js/ui/popmenu.js',
  'js/ui/selmenu.js',
  'js/ui/toast.js',
  'js/util.js',
];
// END PRECACHE

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(PRECACHE.map(async (path) => {
      const res = await fetch(new Request(path, { cache: 'reload' }));
      if (!res.ok) throw new Error(`precache failed: ${path} (${res.status})`);
      await cache.put(new URL(path, self.registration.scope).href, res);
    }));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('wt-') && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(respond(req, url));
});

async function respond(req, url) {
  const cache = await caches.open(CACHE);
  // アプリ本体への画面遷移（?demo などのクエリ付きも）は index.html を返す。
  // test/test.html など他のページは素通し（ネットワーク）。
  const scopePath = new URL(self.registration.scope).pathname;
  const isApp = req.mode === 'navigate' && (url.pathname === scopePath || url.pathname === scopePath + 'index.html');
  const key = isApp ? new URL('index.html', self.registration.scope).href : req;
  const hit = await cache.match(key);
  if (hit) return hit;
  return fetch(req);
}
