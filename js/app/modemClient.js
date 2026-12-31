//   js/app/modemClient.js
//   Worker client for the FSK modem. The worker wraps core/modem.js and
//   provides encode (bytes → Int16Array) and decode (Int16Array → bytes)
//   as off-main-thread operations.
//
//   Protocol:
//     request  { id, op: 'encode', bytes: Uint8Array }
//              { id, op: 'decode', samples: Int16Array }
//     response { id, type: 'progress', percent }
//              { id, type: 'result', ok: true, result }
//              { id, type: 'result', ok: false, error }
//
//   Vite's `?worker` import creates a bundled worker with no extra config.

import ModemWorker from '@/workers/modem.worker.js?worker';

let worker = null;
let nextId = 1;
const pending = new Map();

export function initModemClient() {
  if (worker) return;
  worker = new ModemWorker();
  worker.onmessage = (e) => {
    const msg = e.data;
    const entry = pending.get(msg.id);
    if (!entry) return;

    if (msg.type === 'progress') {
      entry.onProgress?.(msg.percent);
      return;
    }

    pending.delete(msg.id);
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new Error(msg.error || 'Modem worker error'));
  };
  worker.onerror = (e) => {
    for (const entry of pending.values()) entry.reject(new Error(e.message || 'Worker error'));
    pending.clear();
  };
}

/**
 * Encode bytes → Int16 PCM samples via the worker
 *
 * @param {Uint8Array} bytes
 * @param {(percent: number) => void} [onProgress]
 * @returns {Promise<Int16Array>}
 */
export function modemEncode(bytes, onProgress) {
  return postRequest({ op: 'encode', bytes }, onProgress);
}

/**
 * Decode Int16 PCM samples → bytes via the worker
 *
 * @param {Int16Array} samples
 * @param {(percent: number) => void} [onProgress]
 * @returns {Promise<Uint8Array>}
 */
export function modemDecode(samples, onProgress) {
  return postRequest({ op: 'decode', samples }, onProgress);
}

function postRequest(msg, onProgress) {
  if (!worker) initModemClient();
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, ...msg });
  });
}