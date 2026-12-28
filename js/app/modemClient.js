//   js/app/modemClient.js
//   Worker client for the FSK modem. The worker wraps core/modem.js and
//   provides encode (bytes → Int16Array) and decode (Int16Array → bytes)
//   as off-main-thread operations
//
//   Protocol:
//     request  { id, op: 'encode', bytes: Uint8Array }
//              { id, op: 'decode', samples: Int16Array }
//     response { id, ok: true,  result }
//              { id, ok: false, error }
//
//   Vite's `?worker` import creates a bundled worker with no extra config

import ModemWorker from '@/workers/modem.worker.js?worker';

let worker = null;
let nextId = 1;
const pending = new Map();

export function initModemClient() {
  if (worker) return;
  worker = new ModemWorker();
  worker.onmessage = (e) => {
    const { id, ok, result, error } = e.data;
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok) entry.resolve(result);
    else entry.reject(new Error(error || 'Modem worker error'));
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
 * @returns {Promise<Int16Array>}
 */
export function modemEncode(bytes) {
  return postRequest({ op: 'encode', bytes });
}

/**
 * Decode Int16 PCM samples → bytes via the worker
 * 
 * @param {Int16Array} samples
 * @returns {Promise<Uint8Array>}
 */
export function modemDecode(samples) {
  return postRequest({ op: 'decode', samples });
}

function postRequest(msg) {
  if (!worker) initModemClient();
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...msg });
  });
}