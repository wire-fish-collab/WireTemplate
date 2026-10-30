// worker.js — 写真変換を別スレッドで実行する Web Worker（module worker）
// メッセージ: { id, width, height, data(ArrayBuffer, RGBA), params } → { id, W, H, bin(ArrayBuffer), paths, info } / { id, error }

import { traceImage } from './pipeline.js';

self.onmessage = (ev) => {
  const { id, width, height, data, params } = ev.data;
  try {
    const r = traceImage({ data: new Uint8ClampedArray(data), width, height }, params);
    self.postMessage({ id, W: r.W, H: r.H, bin: r.bin.buffer, paths: r.paths, info: r.info }, [r.bin.buffer]);
  } catch (e) {
    self.postMessage({ id, error: String((e && e.message) || e) });
  }
};
