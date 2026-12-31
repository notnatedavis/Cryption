//   js/core/fileSplitter.js
//   Detect unreadable large files and split them into readable chunks.
//
//   WHY
//   ---
//   Chrome's File API cannot keep very large OS-backed file handles alive
//   under memory pressure — every Blob.slice().arrayBuffer() throws
//   NotReadableError (empirically ≥ ~13 GB, sometimes lower). Splitting
//   the source into ≤ 512 MB pieces, materialising each into browser blob
//   storage via new File([...]), and wrapping the result in a
//   CompositeBlob gives fresh, reliable handles for every read.
//
//   WHY NO PROBE
//   ------------
//   An earlier revision tried to guess readability by reading 1 KB at
//   three offsets and skipping the split when those reads succeeded. That
//   was empirically unreliable: Chrome's small reads can hit the page
//   cache and succeed while larger reads (the 66 KB EOCD window that
//   ZipReader64 reads at the tail) fail with NotReadableError. The probe
//   therefore lied, the split was skipped, and the original File failed
//   downstream in preview and pipeline. This module now splits
//   unconditionally for files over LARGE_FILE_THRESHOLD — the safe
//   default — and adapts the chunk size downward on failure.
//
//   ADAPTIVE CHUNK SIZE — "split till acceptable"
//   ---------------------------------------------
//   autoSplit() starts at DEFAULT_CHUNK_SIZE (512 MB). If a chunk read
//   fails with NotReadableError, the chunk size is halved and the whole
//   pass is retried. Down to DEFAULT_MIN_CHUNK_SIZE (32 MB). This handles
//   the case where the browser's readable window is smaller than 512 MB —
//   once the chunk fits, every chunk lands in blob storage and is
//   reliably readable at any size thereafter.
//
//   A chunk read that fails for any OTHER reason (a non-NotReadableError)
//   propagates immediately — those are not size problems and smaller
//   chunks will not help.
//
//   MEMORY
//   ------
//   Peak per chunk: 2× chunk size (arrayBuffer being materialised + the
//   new File being written to blob storage). After creation the
//   arrayBuffer can be GC'd. Blob storage is disk-backed and does not
//   count against the JS heap.
//
//   NAMING
//   ------
//   Chunks follow the `<original>.part.NNNN` convention, which
//   compositeName() already strips to recover the original display name
//   and isPartGroup() recognises for manual re-selection.

import { safeRead } from './safeReader.js';
import { CompositeBlob } from './compositeBlob.js';
import { logDebug } from '@/app/log.js';

/** Files above this size are always split — 2 GB is the empirical edge
 *  below which Chrome reliably holds the OS file handle alive. */
export const LARGE_FILE_THRESHOLD = 2 * 1024 * 1024 * 1024;

/** Starting chunk size for auto-split — 512 MB keeps peak per-chunk
 *  memory at ~1 GB (arrayBuffer + blob write). */
export const DEFAULT_CHUNK_SIZE = 512 * 1024 * 1024;

/** Lower bound for adaptive chunk halving — 32 MB. Below this the number
 *  of chunks explodes and per-chunk overhead dominates; if even 32 MB
 *  reads fail the source is effectively unreadable. */
export const DEFAULT_MIN_CHUNK_SIZE = 32 * 1024 * 1024;

/**
 * Split a file into readable chunks and wrap them in a CompositeBlob.
 *
 * Tries DEFAULT_CHUNK_SIZE first; on NotReadableError halves the chunk
 * size and retries — "split till acceptable". Each chunk is read via
 * safeRead (arrayBuffer → FileReader fallback) and materialised into a
 * new File in browser blob storage.
 *
 * @param {File} file
 * @param {object} [opts]
 * @param {number} [opts.chunkSize=DEFAULT_CHUNK_SIZE]        Initial chunk size
 * @param {number} [opts.minChunkSize=DEFAULT_MIN_CHUNK_SIZE] Halving floor
 * @param {(percent: number) => void} [opts.onProgress]       0–100
 * @returns {Promise<CompositeBlob>}
 */
export async function autoSplit(file, {
  chunkSize = DEFAULT_CHUNK_SIZE,
  minChunkSize = DEFAULT_MIN_CHUNK_SIZE,
  onProgress,
} = {}) {
  let current = chunkSize;
  let lastError = null;

  while (current >= minChunkSize) {
    try {
      const composite = await splitOnce(file, current, onProgress);
      if (current < chunkSize) {
        logDebug('splitter', 'auto-split succeeded with smaller chunks', {
          initialChunkSize: chunkSize,
          workingChunkSize: current,
          partCount: composite.partCount,
        });
      }
      return composite;
    } catch (err) {
      if (!isNotReadableError(err)) throw err;
      lastError = err;
      logDebug('splitter', 'chunk read failed — retrying smaller', {
        failedChunkSize: current,
        nextChunkSize: Math.floor(current / 2),
      });
      current = Math.floor(current / 2);
    }
  }

  throw new Error(
    `Could not read ${file.name} in chunks down to `
    + `${minChunkSize / (1024 * 1024)} MB`
    + (lastError ? ` — ${lastError.message}` : ''),
  );
}

/**
 * Single-pass split at a fixed chunk size.
 * Throws NotReadableError from safeRead if a chunk read fails.
 *
 * @param {File} file
 * @param {number} chunkSize
 * @param {(percent: number) => void} [onProgress]
 * @returns {Promise<CompositeBlob>}
 */
async function splitOnce(file, chunkSize, onProgress) {
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
  const parts = [];

  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize, file.size);
    const buf = await safeRead(file, start, end);

    const name = `${file.name}.part.${String(i).padStart(4, '0')}`;
    parts.push(new File([buf], name, { type: file.type || 'application/octet-stream' }));

    if (onProgress) onProgress(((i + 1) / totalChunks) * 100);
  }

  return new CompositeBlob(parts);
}

function isNotReadableError(err) {
  return err && err.name === 'NotReadableError';
}