//   js/core/zip/reader.js
//   Minimal ZIP64 reader with random access via Blob.slice.
//
//   Reads the end-of-central-directory record to locate the central
//   directory, then allows reading individual entries by name. Supports
//   classic and ZIP64 archives, STORE and DEFLATE compression.
//
//   Blob.slice is lazy — the archive is never loaded whole. Only the
//   EOCD, the central directory, and the specific entry being read are
//   materialised. This keeps decode memory bounded to one entry at a time.
//
//   SIG_* constants are imported from headers.js — the same bytes the
//   writer emits, so reader and writer stay in lockstep

import {
  SIG_EOCD,
  SIG_EOCD64,
  SIG_LOC64,
  SIG_CENTRAL,
} from './headers.js';

const EOCD_SEARCH_WINDOW = 66000; // 22 + 65535 comment worst case

/**
 * Raw DEFLATE decompress via DecompressionStream
 *
 * @param {Uint8Array} data
 * @returns {Promise<Uint8Array>}
 */
async function inflateRaw(data) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(data);
  writer.close();
  const chunks = [];
  const reader = ds.readable.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

export class ZipReader64 {
  /**
   * @param {Blob} blob  Any Blob/File — File.slice works on disk-backed files
   */
  constructor(blob) {
    this.blob = blob;
    this.entries = new Map();
  }

  /**
   * Parse the EOCD + central directory. Must be awaited before reading
   *
   * @returns {Promise<void>}
   */
  async load() {
    const size = this.blob.size;
    const tailStart = Math.max(0, size - EOCD_SEARCH_WINDOW);
    const tail = new Uint8Array(await this.blob.slice(tailStart).arrayBuffer());

    const eocdOffset = findEOCD(tail);
    if (eocdOffset < 0) throw new Error('Not a ZIP file (no EOCD)');

    const eocd = new DataView(tail.buffer, eocdOffset);
    let entryCount   = eocd.getUint16(10, true);
    let centralSize  = eocd.getUint32(12, true);
    let centralStart = eocd.getUint32(16, true);

    if (entryCount === 0xFFFF || centralSize === 0xFFFFFFFF || centralStart === 0xFFFFFFFF) {
      // ZIP64 locator sits immediately before the classic EOCD
      const locOffset = eocdOffset - 20;
      if (locOffset >= 0 && matchesSig(tail, locOffset, SIG_LOC64)) {
        const loc = new DataView(tail.buffer, locOffset);
        const low  = loc.getUint32(8, true);
        const high = loc.getUint32(12, true);
        const eocd64Abs = high * 0x100000000 + low;
        const eocd64Buf = new Uint8Array(
          await this.blob.slice(eocd64Abs, eocd64Abs + 56).arrayBuffer(),
        );
        if (!matchesSig(eocd64Buf, 0, SIG_EOCD64)) {
          throw new Error('Invalid ZIP64 EOCD record');
        }
        const e64 = new DataView(eocd64Buf.buffer);
        entryCount   = e64.getUint32(32, true) + e64.getUint32(36, true) * 0x100000000;
        centralSize  = e64.getUint32(40, true) + e64.getUint32(44, true) * 0x100000000;
        centralStart = e64.getUint32(48, true) + e64.getUint32(52, true) * 0x100000000;
      }
    }

    const cdBytes = new Uint8Array(
      await this.blob.slice(centralStart, centralStart + centralSize).arrayBuffer(),
    );
    const cdView = new DataView(cdBytes.buffer);
    let offset = 0;

    for (let i = 0; i < entryCount; i++) {
      if (!matchesSig(cdBytes, offset, SIG_CENTRAL)) {
        throw new Error('Invalid central directory entry');
      }

      // All field reads are relative to the START of this entry (offset) —
      // cdView spans the whole central directory, so `offset + N` is what
      // gives the N-th field of the current entry
      let compSize   = cdView.getUint32(offset + 20, true);
      let uncompSize = cdView.getUint32(offset + 24, true);
      let localOff   = cdView.getUint32(offset + 42, true);
      const nameLen    = cdView.getUint16(offset + 28, true);
      const extraLen   = cdView.getUint16(offset + 30, true);
      const commentLen = cdView.getUint16(offset + 32, true);
      const method     = cdView.getUint16(offset + 10, true);
      const crc        = cdView.getUint32(offset + 16, true);

      const nameBytes = cdBytes.slice(offset + 46, offset + 46 + nameLen);
      const name = new TextDecoder().decode(nameBytes);

      if (uncompSize === 0xFFFFFFFF || compSize === 0xFFFFFFFF || localOff === 0xFFFFFFFF) {
        const extraStart = offset + 46 + nameLen;
        const extraEnd   = extraStart + extraLen;
        let eOff = extraStart;
        while (eOff < extraEnd) {
          const tag = cdView.getUint16(eOff, true);
          const tagSize = cdView.getUint16(eOff + 2, true);
          if (tag === 0x0001) {
            let p = eOff + 4;
            if (uncompSize === 0xFFFFFFFF) {
              uncompSize = cdView.getUint32(p, true) + cdView.getUint32(p + 4, true) * 0x100000000;
              p += 8;
            }
            if (compSize === 0xFFFFFFFF) {
              compSize = cdView.getUint32(p, true) + cdView.getUint32(p + 4, true) * 0x100000000;
              p += 8;
            }
            if (localOff === 0xFFFFFFFF) {
              localOff = cdView.getUint32(p, true) + cdView.getUint32(p + 4, true) * 0x100000000;
              p += 8;
            }
            break;
          }
          eOff += 4 + tagSize;
        }
      }

      this.entries.set(name, {
        name, method, crc,
        compSize, uncompSize, localOffset: localOff,
      });

      offset += 46 + nameLen + extraLen + commentLen;
    }
  }

  getEntryNames() {
    return Array.from(this.entries.keys());
  }

  hasEntry(name) {
    return this.entries.has(name);
  }

  /**
   * Read and decompress an entry
   *
   * @param {string} name
   * @returns {Promise<Uint8Array>}
   */
  async readEntry(name) {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`Entry not found: ${name}`);

    const lhBuf = new Uint8Array(
      await this.blob.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer(),
    );
    const lhView = new DataView(lhBuf.buffer);
    const nameLen  = lhView.getUint16(26, true);
    const extraLen = lhView.getUint16(28, true);
    const dataStart = entry.localOffset + 30 + nameLen + extraLen;

    const compData = new Uint8Array(
      await this.blob.slice(dataStart, dataStart + entry.compSize).arrayBuffer(),
    );

    if (entry.method === 0) return compData;
    if (entry.method === 8) return inflateRaw(compData);
    throw new Error(`Unsupported compression method: ${entry.method}`);
  }
}

/**
 * Check whether `bytes` at `offset` begins with the given signature
 *
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {number[]} sig
 * @returns {boolean}
 */
function matchesSig(bytes, offset, sig) {
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

/**
 * Scan backwards for a classic EOCD whose declared comment length matches
 * the trailing bytes exactly — disambiguates from random EOCD signatures
 * occurring inside a comment or central directory
 *
 * @param {Uint8Array} tail  Trailing bytes of the archive
 * @returns {number}  Byte offset into `tail`, or -1 if not found
 */
function findEOCD(tail) {
  for (let i = tail.length - 22; i >= 0; i--) {
    if (matchesSig(tail, i, SIG_EOCD)) {
      const commentLen = tail[i + 20] | (tail[i + 21] << 8);
      if (i + 22 + commentLen === tail.length) return i;
    }
  }
  return -1;
}