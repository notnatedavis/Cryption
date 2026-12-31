//   js/core/opfs.js
//   Stage a large source File into OPFS (Origin Private File System).
//
//   WHY OPFS
//   --------
//   Splitting a 13 GB source into in-memory Files (new File([arrayBuffer]))
//   keeps 13 GB of ArrayBuffer backing stores alive simultaneously. Chrome
//   evicts them under memory pressure, and reads from evicted Files throw
//   NotReadableError — which is exactly what happens in preview and in the
//   pipeline after auto-split appears to succeed. OPFS is disk-backed,
//   quota-managed, and reads from an OPFS-backed File never throw
//   NotReadableError.
//
//   STAGE → FILE
//   ------------
//   stageFile() writes the entire source to an OPFS entry with the SAME
//   NAME as the source, chunk by chunk. The ArrayBuffer for each chunk is
//   released right after the write resolves, so peak per-chunk memory is
//   ~512 MB instead of 13 GB. getFile() then returns an OPFS-backed File
//   whose .name preserves the original — isLosslessVideo() and
//   detectFileType() work without any wrapper.
//
//   ADAPTIVE CHUNK SIZE
//   -------------------
//   Mirrors the in-memory splitter: start at STAGING_CHUNK_SIZE (512 MB),
//   halve on NotReadableError down to STAGING_MIN_CHUNK_SIZE (32 MB). Each
//   retry truncates the OPFS entry (createWritable() defaults to
//   keepExistingData:false) and restarts from byte 0 — the write is
//   disposable if it fails partway.
//
//   LIFECYCLE
//   ---------
//   OPFS persists across sessions. The caller is responsible for cleanup
//   via deleteOPFSFile(name). fileControls.js tracks the staged name at
//   module level and deletes on remove-file and on every new upload.
//   Tab-close without remove leaves the OPFS entry behind — next upload
//   of a file with the same name overwrites it, so it self-clears.

import { safeRead } from './safeReader.js';
import { logDebug } from '@/app/log.js';

/** Initial chunk size for staging — 512 MB. Peak per-chunk memory during
 *  staging is ~2× this (source read + OPFS write buffer). */
export const STAGING_CHUNK_SIZE = 512 * 1024 * 1024;

/** Lower bound for adaptive chunk halving — 32 MB. Below this the number
 *  of chunks explodes and the source is effectively unreadable. */
export const STAGING_MIN_CHUNK_SIZE = 32 * 1024 * 1024;

/**
 * Feature-detect OPFS. Requires a secure context and navigator.storage.
 *
 * @returns {boolean}
 */
export function isOPFSAvailable() {
  return typeof navigator !== 'undefined'
    && !!navigator.storage
    && typeof navigator.storage.getDirectory === 'function';
}

/**
 * Stage a source File into OPFS under its original name.
 *
 * Writes the source chunk-by-chunk to an OPFS entry named `file.name`.
 * Chunks are read via safeRead (arrayBuffer → FileReader fallback); if a
 * chunk read throws NotReadableError the chunk size is halved and the
 * write restarts from byte 0. Returns an OPFS-backed File with the same
 * name — safe to hand to the pipeline just like a user-selected File.
 *
 * @param {File} file
 * @param {object} [opts]
 * @param {number} [opts.chunkSize=STAGING_CHUNK_SIZE]
 * @param {number} [opts.minChunkSize=STAGING_MIN_CHUNK_SIZE]
 * @param {(percent: number) => void} [opts.onProgress]  0–100
 * @returns {Promise<File>}
 */
export async function stageFile(file, {
  chunkSize = STAGING_CHUNK_SIZE,
  minChunkSize = STAGING_MIN_CHUNK_SIZE,
  onProgress,
} = {}) {
  if (!isOPFSAvailable()) {
    throw new Error('OPFS not available — large-file staging requires Chrome 86+ / Firefox 111+');
  }

  const root = await navigator.storage.getDirectory();
  let current = chunkSize;
  let lastError = null;

  while (current >= minChunkSize) {
    const fileHandle = await root.getFileHandle(file.name, { create: true });
    const writable = await fileHandle.createWritable();

    try {
      const totalChunks = Math.max(1, Math.ceil(file.size / current));

      for (let i = 0; i < totalChunks; i++) {
        const start = i * current;
        const end = Math.min(start + current, file.size);
        const buf = await safeRead(file, start, end);
        await writable.write(buf);
        if (onProgress) onProgress(((i + 1) / totalChunks) * 100);
      }

      await writable.close();

      if (current < chunkSize) {
        logDebug('opfs', 'staged with smaller chunks', {
          initialChunkSize: chunkSize,
          workingChunkSize: current,
        });
      }

      return await fileHandle.getFile();
    } catch (err) {
      try { await writable.abort(); } catch { /* ignore */ }

      if (!err || err.name !== 'NotReadableError') throw err;

      lastError = err;
      logDebug('opfs', 'chunk read failed — retrying smaller', {
        failedChunkSize: current,
        nextChunkSize: Math.floor(current / 2),
      });
      current = Math.floor(current / 2);
    }
  }

  throw new Error(
    `Could not stage ${file.name} in chunks down to `
    + `${minChunkSize / (1024 * 1024)} MB`
    + (lastError ? ` — ${lastError.message}` : ''),
  );
}

/**
 * Delete an OPFS entry. Best-effort — errors are swallowed.
 *
 * @param {string} name
 */
export async function deleteOPFSFile(name) {
  if (!isOPFSAvailable()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(name);
  } catch { /* ignore */ }
}