//   js/core/zipWriter.js
//   Streaming ZIP64 writer with optional DEFLATE compression.
//
//   Two modes:
//     - Blob mode (default) — parts accumulate in memory, finish() returns
//       a Blob. Memory is bounded by the sum of parts (no concatenation),
//       but the browser still holds the whole archive.
//     - Streaming mode — attach a FileSystemWritableFileStream via
//       attachWritable(); entries stream directly to disk. finish() returns
//       null. Removes the Blob/memory ceiling entirely.
//
//   ZIP64 is applied transparently when any field would overflow its 32-bit
//   (or 16-bit, for entry count) representation. The reader (zipReader.js)
//   handles both classic and ZIP64 archives.
//
//   Entry compression uses CompressionStream('deflate-raw') — the raw
//   DEFLATE stream ZIP expects (no zlib header). Falls back to STORE on
//   failure.

import { crc32 } from './framing.js';

const SIG_LOCAL   = [0x50, 0x4B, 0x03, 0x04];
const SIG_CENTRAL = [0x50, 0x4B, 0x01, 0x02];
const SIG_EOCD    = [0x50, 0x4B, 0x05, 0x06];
const SIG_EOCD64  = [0x50, 0x4B, 0x06, 0x06];
const SIG_LOC64   = [0x50, 0x4B, 0x06, 0x07];

const U32_MAX = 0xFFFFFFFF;
const U16_MAX = 0xFFFF;

/**
 * Raw DEFLATE via CompressionStream. Returns the raw stream (no zlib
 * header) — what ZIP method 8 expects.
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

export class ZipWriter64 {
  constructor() {
    this.parts = [];
    this.central = [];
    this.offset = 0;
    this.writable = null;
  }

  /**
   * Switch to streaming mode — entries are written directly to the given
   * FileSystemWritableFileStream instead of being buffered.
   *
   * @param {FileSystemWritableFileStream} writable
   */
  async attachWritable(writable) {
    this.writable = writable;
  }

  async _write(bytes) {
    if (this.writable) await this.writable.write(bytes);
    else this.parts.push(bytes);
    this.offset += bytes.length;
  }

  /**
   * Add a file entry.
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
   * Finalise. Writes central directory + EOCD (ZIP64 records if needed).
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

function makeLocalHeader(nameBytes, crc, compSize, uncompSize, method) {
  const zUncomp = uncompSize >= U32_MAX;
  const zComp   = compSize >= U32_MAX;
  const z64     = zUncomp || zComp;
  const extraLen = z64 ? 4 + (zUncomp ? 8 : 0) + (zComp ? 8 : 0) : 0;

  const lh = new Uint8Array(30 + nameBytes.length + extraLen);
  const lv = new DataView(lh.buffer);
  lh.set(SIG_LOCAL, 0);
  lv.setUint16(4, z64 ? 45 : 20, true);      // version needed
  lv.setUint16(6, 0, true);                  // flags
  lv.setUint16(8, method, true);             // compression
  lv.setUint16(10, 0, true);                 // mod time
  lv.setUint16(12, 0x21, true);              // mod date (1980-01-01)
  lv.setUint32(14, crc, true);
  lv.setUint32(18, zComp ? U32_MAX : compSize, true);
  lv.setUint32(22, zUncomp ? U32_MAX : uncompSize, true);
  lv.setUint16(26, nameBytes.length, true);
  lv.setUint16(28, extraLen, true);
  lh.set(nameBytes, 30);

  if (z64) {
    let ev = 30 + nameBytes.length;
    lv.setUint16(ev, 0x0001, true);
    lv.setUint16(ev + 2, extraLen - 4, true);
    ev += 4;
    if (zUncomp) {
      lv.setUint32(ev, uncompSize, true);
      lv.setUint32(ev + 4, Math.floor(uncompSize / 0x100000000), true);
      ev += 8;
    }
    if (zComp) {
      lv.setUint32(ev, compSize, true);
      lv.setUint32(ev + 4, Math.floor(compSize / 0x100000000), true);
    }
  }
  return lh;
}

function makeCentralHeader({ nameBytes, crc, compressedSize, uncompressedSize, method, offset }) {
  const zUncomp = uncompressedSize >= U32_MAX;
  const zComp   = compressedSize >= U32_MAX;
  const zOff    = offset >= U32_MAX;
  const z64     = zUncomp || zComp || zOff;
  const extraLen = z64
    ? 4 + (zUncomp ? 8 : 0) + (zComp ? 8 : 0) + (zOff ? 8 : 0)
    : 0;

  const ch = new Uint8Array(46 + nameBytes.length + extraLen);
  const cv = new DataView(ch.buffer);
  ch.set(SIG_CENTRAL, 0);
  cv.setUint16(4, 45, true);
  cv.setUint16(6, z64 ? 45 : 20, true);
  cv.setUint16(8, 0, true);
  cv.setUint16(10, method, true);
  cv.setUint16(12, 0, true);
  cv.setUint16(14, 0, true);
  cv.setUint32(16, crc, true);
  cv.setUint32(20, zComp ? U32_MAX : compressedSize, true);
  cv.setUint32(24, zUncomp ? U32_MAX : uncompressedSize, true);
  cv.setUint16(28, nameBytes.length, true);
  cv.setUint16(30, extraLen, true);
  cv.setUint16(32, 0, true);
  cv.setUint16(34, 0, true);
  cv.setUint16(36, 0, true);
  cv.setUint32(38, 0, true);
  cv.setUint32(42, zOff ? U32_MAX : offset, true);
  ch.set(nameBytes, 46);

  if (z64) {
    let ev = 46 + nameBytes.length;
    cv.setUint16(ev, 0x0001, true);
    cv.setUint16(ev + 2, extraLen - 4, true);
    ev += 4;
    if (zUncomp) {
      cv.setUint32(ev, uncompressedSize, true);
      cv.setUint32(ev + 4, Math.floor(uncompressedSize / 0x100000000), true);
      ev += 8;
    }
    if (zComp) {
      cv.setUint32(ev, compressedSize, true);
      cv.setUint32(ev + 4, Math.floor(compressedSize / 0x100000000), true);
      ev += 8;
    }
    if (zOff) {
      cv.setUint32(ev, offset, true);
      cv.setUint32(ev + 4, Math.floor(offset / 0x100000000), true);
    }
  }
  return ch;
}

function makeEOCD64(entries, centralSize, centralStart) {
  const rec = new Uint8Array(56);
  const v = new DataView(rec.buffer);
  rec.set(SIG_EOCD64, 0);
  v.setUint32(4, 44, true);                    // size of remaining record
  v.setUint16(8, 45, true);                    // version made by
  v.setUint16(10, 45, true);                   // version needed
  v.setUint32(12, 0, true);                    // disk number
  v.setUint32(16, 0, true);                    // disk with CD
  v.setUint32(20, entries, true);              // entries on this disk (low)
  v.setUint32(24, Math.floor(entries / 0x100000000), true);
  v.setUint32(28, entries, true);              // total entries (low)
  v.setUint32(32, Math.floor(entries / 0x100000000), true);
  v.setUint32(36, centralSize, true);
  v.setUint32(40, Math.floor(centralSize / 0x100000000), true);
  v.setUint32(44, centralStart, true);
  v.setUint32(48, Math.floor(centralStart / 0x100000000), true);
  return rec;
}

function makeEOCD64Locator(eocd64Offset) {
  const loc = new Uint8Array(20);
  const v = new DataView(loc.buffer);
  loc.set(SIG_LOC64, 0);
  v.setUint32(4, 0, true);
  v.setUint32(8, eocd64Offset, true);
  v.setUint32(12, Math.floor(eocd64Offset / 0x100000000), true);
  v.setUint32(16, 1, true);
  return loc;
}

function makeEOCD(entries, centralSize, centralStart) {
  const eocd = new Uint8Array(22);
  const v = new DataView(eocd.buffer);
  eocd.set(SIG_EOCD, 0);
  v.setUint16(4, 0, true);
  v.setUint16(6, 0, true);
  v.setUint16(8, entries, true);
  v.setUint16(10, entries, true);
  v.setUint32(12, centralSize, true);
  v.setUint32(16, centralStart, true);
  v.setUint16(20, 0, true);
  return eocd;
}