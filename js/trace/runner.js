// runner.js — 写真変換の実行役（ブラウザ専用）
//
// Web Worker で pipeline を動かし、UI を固まらせない。最新の要求だけを処理する
// （実行中に新しい要求が来たら、終わり次第その最新の1件だけを実行）。
// Worker を作れない/エラーのときは同期実行に切り替える（その間は画面が止まるので、
// 呼び出し側が onBusy で小さなスピナーを出す）。
//
//   const r = createRunner({ onBusy(on) {...} });
//   r.run(img, params).then((result) => ...)   // 古い要求は null で解決される
//   r.dispose();

import { traceImage } from './pipeline.js';

export function createRunner({ onBusy = () => {} } = {}) {
  let worker = null;
  let workerOk = typeof Worker !== 'undefined';
  let busy = false;
  let pending = null;   // { img, params, resolve }
  let current = null;   // { id, resolve }
  let seq = 0;
  let disposed = false;

  const finishBusy = () => { busy = false; onBusy(false); };

  function ensureWorker() {
    if (worker || !workerOk) return worker;
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (ev) => {
        const m = ev.data;
        if (!current || m.id !== current.id) return;
        const c = current; current = null;
        if (m.error) { console.warn('trace worker error:', m.error); c.resolve(null); }
        else c.resolve({ W: m.W, H: m.H, bin: new Uint8Array(m.bin), paths: m.paths, info: m.info });
        next();
      };
      worker.onerror = (e) => {
        console.warn('trace worker failed, falling back to main thread', e);
        workerOk = false;
        try { worker.terminate(); } catch (err) { /* 無視 */ }
        worker = null;
        const c = current; current = null;
        if (c && c.retry) { // 失敗した要求は同期でやり直す（より新しい要求があればそちらを優先）
          if (!pending) pending = c.retry; else c.retry.resolve(null);
        }
        next();
      };
    } catch (e) {
      workerOk = false; worker = null;
    }
    return worker;
  }

  function next() {
    if (disposed) return;
    if (!pending) { if (!current) finishBusy(); return; }
    if (current) return;
    const job = pending; pending = null;
    const w = ensureWorker();
    if (w) {
      const id = ++seq;
      current = { id, resolve: job.resolve, retry: job };
      const copy = job.img.data.slice().buffer;
      w.postMessage({ id, width: job.img.width, height: job.img.height, data: copy, params: job.params }, [copy]);
    } else {
      // 同期実行: スピナーが描画されるよう1フレーム待ってから
      current = { id: -1, resolve: job.resolve };
      requestAnimationFrame(() => setTimeout(() => {
        const c = current; current = null;
        if (!c) return;
        try { c.resolve(traceImage(job.img, job.params)); } catch (e) { console.warn(e); c.resolve(null); }
        next();
      }, 0));
    }
  }

  return {
    run(img, params) {
      return new Promise((resolve) => {
        if (pending) pending.resolve(null); // 古い待機は捨てる
        pending = { img, params, resolve };
        if (!busy) { busy = true; onBusy(true); }
        next();
      });
    },
    dispose() {
      disposed = true;
      if (pending) pending.resolve(null);
      if (current) current.resolve(null);
      pending = null; current = null;
      if (worker) { try { worker.terminate(); } catch (e) { /* 無視 */ } worker = null; }
    },
  };
}
