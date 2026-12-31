//   js/workers/modem.worker.js
//   Web Worker wrapping core/modem.js — FSK encode and decode run off
//   the main thread so large payloads don't block the UI.
//
//   Protocol:
//     request  { id, op: 'encode', bytes: Uint8Array }
//              { id, op: 'decode', samples: Int16Array }
//     response { id, type: 'progress', percent: number }
//              { id, type: 'result', ok: true, result, transferable? }
//              { id, type: 'result', ok: false, error: string }
//
//   Result messages transfer the underlying ArrayBuffer (zero-copy) — for
//   a 20 MB payload the sample buffer is ~1.6 GB, so transferring avoids
//   a second 1.6 GB allocation on the main thread.

import { bytesToSamples, samplesToBytes } from '@/core/modem.js';

self.onmessage = (e) => {
  const { id, op, bytes, samples } = e.data;

  const report = (percent) => {
    self.postMessage({ id, type: 'progress', percent });
  };

  try {
    if (op === 'encode') {
      const result = bytesToSamples(bytes, report);
      self.postMessage({ id, type: 'result', ok: true, result }, [result.buffer]);
    } else if (op === 'decode') {
      const result = samplesToBytes(samples, report);
      self.postMessage({ id, type: 'result', ok: true, result }, [result.buffer]);
    } else {
      throw new Error(`Unknown modem op: ${op}`);
    }
  } catch (err) {
    self.postMessage({ id, type: 'result', ok: false, error: err.message });
  }
};