//   js/workers/modem.worker.js
//   Web Worker wrapping core/modem.js.
//
//   Request:  { id, op: 'encode', bytes: Uint8Array }
//             { id, op: 'decode', samples: Int16Array }
//   Response: { id, ok: true, result }
//             { id, ok: false, error }
//
//   Transferable buffers are used on the response to avoid a copy.

import { bytesToSamples, samplesToBytes } from '@/core/modem.js';

self.onmessage = (e) => {
  const { id, op } = e.data || {};
  try {
    if (op === 'encode') {
      const bytes = new Uint8Array(e.data.bytes);
      const samples = bytesToSamples(bytes);
      self.postMessage({ id, ok: true, result: samples }, [samples.buffer]);
    } else if (op === 'decode') {
      const samples = new Int16Array(e.data.samples);
      const bytes = samplesToBytes(samples);
      self.postMessage({ id, ok: true, result: bytes }, [bytes.buffer]);
    } else {
      throw new Error(`Unknown op: ${op}`);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: err.message || String(err) });
  }
};