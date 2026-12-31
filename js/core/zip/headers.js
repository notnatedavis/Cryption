//   js/core/zip/headers.js
//   ZIP64 record builders — local header, central directory entry, EOCD,
//   ZIP64 EOCD + locator
//
//   ZIP64 extra fields are applied transparently when any field would
//   overflow its 32-bit (or 16-bit, for entry count) representation.
//   Field order within the ZIP64 extra is fixed by the spec: uncompressed
//   size, compressed size, offset — each present only if that field
//   overflowed.

import { crc32 } from '@/core/framing.js';

export const SIG_LOCAL   = [0x50, 0x4B, 0x03, 0x04];
export const SIG_CENTRAL = [0x50, 0x4B, 0x01, 0x02];
export const SIG_EOCD    = [0x50, 0x4B, 0x05, 0x06];
export const SIG_EOCD64  = [0x50, 0x4B, 0x06, 0x06];
export const SIG_LOC64   = [0x50, 0x4B, 0x06, 0x07];

export const U32_MAX = 0xFFFFFFFF;
export const U16_MAX = 0xFFFF;

/**
 * Build a local file header (with ZIP64 extra if sizes overflow)
 *
 * @param {Uint8Array} nameBytes
 * @param {number} crc
 * @param {number} compSize
 * @param {number} uncompSize
 * @param {number} method   0 (STORE) or 8 (DEFLATE)
 * @returns {Uint8Array}
 */
export function makeLocalHeader(nameBytes, crc, compSize, uncompSize, method) {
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

/**
 * Build a central directory entry (with ZIP64 extra if needed)
 *
 * @param {object} entry
 * @param {Uint8Array} entry.nameBytes
 * @param {number} entry.crc
 * @param {number} entry.compressedSize
 * @param {number} entry.uncompressedSize
 * @param {number} entry.method
 * @param {number} entry.offset
 * @returns {Uint8Array}
 */
export function makeCentralHeader({
  nameBytes, crc, compressedSize, uncompressedSize, method, offset,
}) {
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

/**
 * Build a ZIP64 end-of-central-directory record
 *
 * @param {number} entries       Total entry count (may exceed 16 bits)
 * @param {number} centralSize   Central directory byte length
 * @param {number} centralStart  Central directory byte offset
 * @returns {Uint8Array}
 */
export function makeEOCD64(entries, centralSize, centralStart) {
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

/**
 * Build a ZIP64 end-of-central-directory locator
 *
 * @param {number} eocd64Offset  Byte offset of the ZIP64 EOCD record
 * @returns {Uint8Array}
 */
export function makeEOCD64Locator(eocd64Offset) {
  const loc = new Uint8Array(20);
  const v = new DataView(loc.buffer);
  loc.set(SIG_LOC64, 0);
  v.setUint32(4, 0, true);
  v.setUint32(8, eocd64Offset, true);
  v.setUint32(12, Math.floor(eocd64Offset / 0x100000000), true);
  v.setUint32(16, 1, true);
  return loc;
}

/**
 * Build the classic end-of-central-directory record
 *
 * @param {number} entries
 * @param {number} centralSize
 * @param {number} centralStart
 * @returns {Uint8Array}
 */
export function makeEOCD(entries, centralSize, centralStart) {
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