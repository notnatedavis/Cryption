//   js/core/zip/writer.js
//   Streaming ZIP64 writer with optional DEFLATE compression
//
//   Two modes:
//     - Blob mode (default) — parts accumulate in memory, finish() returns
//       a Blob. Memory is bounded by the sum of parts (no concatenation),
//       but the browser still holds the whole archive.
//     - Streaming mode — attach a FileSystemWritableFileStream via
//       attachWritable(); entries stream directly to disk. finish() returns
//       null. Removes the Blob/memory ceiling entirely.
//
//   Entry compression uses CompressionStream('deflate-raw') — the raw
//   DEFLATE stream ZIP expects (no zlib header). Falls back to STORE on
//   failure

import { crc32 } from '@/core/framing.js';
import {
  U32_MAX,
  U16_MAX,
  makeLocalHeader,
  makeCentralHeader,
  makeEOCD64,
  makeEOCD64Locator,
  makeEOCD,
} from './headers.js';

/**
 * Raw DEFLATE via CompressionStream. Returns the raw stream (no zlib
 * header) — what ZIP method 8 expects
 *
 * @param {Uint8Array} data
 * @returns {Promise<Uint8Array>}
 */
async function deflateRaw(data) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(data);
  writer.close();
  const chunks = [];
  const reader = cs.readable.getReader();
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

/**
 * Streaming ZIP64 writer. Either buffers parts into memory (Blob mode)
 * or streams them directly to a FileSystemWritableFileStream
 */
export class ZipWriter64 {
  constructor() {
    this.parts = [];
    this.central = [];
    this.offset = 0;
    this.writable = null;
  }

  /**
   * Switch to streaming mode — entries are written directly to the given
   * FileSystemWritableFileStream instead of being buffered
   *
   * @param {FileSystemWritableFileStream} writable
   */
  async attachWritable(writable) {
    this.writable = writable;
  }

  /**
   * Write a byte block either to the stream or to the in-memory parts list
   *
   * @param {Uint8Array} bytes
   */
  async _write(bytes) {
    if (this.writable) await this.writable.write(bytes);
    else this.parts.push(bytes);
    this.offset += bytes.length;
  }

  /**
   * Add a file entry
   *
   * @param {string} name
   * @param {Uint8Array} data
   * @param {object} [opts]
   * @param {boolean} [opts.compress=false]  Use DEFLATE (method 8)
   */
  async addEntry(name, data, { compress = false } = {}) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(data);

    let stored = data;
    let method = 0;
    if (compress && data.length > 0) {
      try {
        stored = await deflateRaw(data);
        method = 8;
      } catch { /* fall back to STORE */ }
    }

    const localOffset = this.offset;
    const lh = makeLocalHeader(nameBytes, crc, stored.length, data.length, method);
    await this._write(lh);
    await this._write(stored);

    this.central.push({
      nameBytes, crc,
      compressedSize: stored.length,
      uncompressedSize: data.length,
      method,
      offset: localOffset,
    });
  }

  /**
   * Finalise. Writes central directory + EOCD (ZIP64 records if needed)
   *
   * @returns {Promise<Blob|null>}  Blob in Blob mode, null in streaming mode
   */
  async finish() {
    const centralStart = this.offset;
    for (const entry of this.central) {
      await this._write(makeCentralHeader(entry));
    }
    const centralSize = this.offset - centralStart;

    const needs64 =
      this.central.length >= U16_MAX ||
      centralSize >= U32_MAX ||
      centralStart >= U32_MAX;

    if (needs64) {
      const eocd64Offset = this.offset;
      await this._write(makeEOCD64(this.central.length, centralSize, centralStart));
      await this._write(makeEOCD64Locator(eocd64Offset));
    }
    await this._write(makeEOCD(
      needs64 ? U16_MAX : this.central.length,
      needs64 ? U32_MAX : centralSize,
      needs64 ? U32_MAX : centralStart,
    ));

    if (this.writable) {
      await this.writable.close();
      return null;
    }
    return new Blob(this.parts, { type: 'application/zip' });
  }
}