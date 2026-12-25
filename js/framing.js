//   js/framing.js
//   Frame layout:
//     [magic "CRYP" 4B][version 1B][flags 1B][payload length 4B LE]
//     [payload N][CRC32(payload) 4B LE]
//
//   flags bit 0 = invertColors was used during encoding
//   Overhead = 14 bytes.

const MAGIC   = [0x43, 0x52, 0x59, 0x50]; // "CRYP"
const VERSION = 1;
const HEADER_LEN  = 4 + 1 + 1 + 4; // 10
const TRAILER_LEN = 4;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/**
 * @param {Uint8Array} payload
 * @param {{invertColors?: boolean}} [opts]
 * @returns {Uint8Array}
 */
export function packFrame(payload, opts = {}) {
  const total = HEADER_LEN + payload.length + TRAILER_LEN;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);

  out.set(MAGIC, 0);
  out[4] = VERSION;
  out[5] = opts.invertColors ? 0x01 : 0x00;
  view.setUint32(6, payload.length, true);
  out.set(payload, HEADER_LEN);
  view.setUint32(HEADER_LEN + payload.length, crc32(payload), true);

  return out;
}

/**
 * @param {Uint8Array} bytes
 * @returns {{valid: true, payload: Uint8Array, invertColors: boolean}
 *          |{valid: false, error: string}}
 */
export function unpackFrame(bytes) {
  if (bytes.length < HEADER_LEN + TRAILER_LEN) {
    return { valid: false, error: 'Frame too short' };
  }
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== MAGIC[i]) {
      return { valid: false, error: 'Invalid magic — not a Cryption audio file' };
    }
  }
  const version = bytes[4];
  if (version !== VERSION) {
    return { valid: false, error: `Unsupported version ${version}` };
  }
  const flags = bytes[5];
  const len   = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    .getUint32(6, true);

  if (len + HEADER_LEN + TRAILER_LEN > bytes.length) {
    return { valid: false, error: 'Truncated payload' };
  }

  const payload     = bytes.slice(HEADER_LEN, HEADER_LEN + len);
  const expectedCrc = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    .getUint32(HEADER_LEN + len, true);

  if (expectedCrc !== crc32(payload)) {
    return { valid: false, error: 'CRC mismatch — audio corrupted' };
  }

  return { valid: true, payload, invertColors: (flags & 0x01) !== 0 };
}

/**
 * Detect the container format of a payload by its magic bytes.
 * Used by the WAV decode path to route PNG/JPEG/WebP/WebM payloads
 * to the correct processor without changing the frame header.
 *
 * @param {Uint8Array} bytes
 * @returns {'image'|'video'|'unknown'}
 */
export function detectPayloadType(bytes) {
  if (!bytes || bytes.length < 4) return 'unknown';

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 &&
    bytes[2] === 0x4E && bytes[3] === 0x47
  ) {
    return 'image';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    return 'image';
  }

  // WebP: "RIFF....WEBP"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 &&
    bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 &&
    bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image';
  }

  // WebM / Matroska EBML header: 1A 45 DF A3
  if (
    bytes[0] === 0x1A && bytes[1] === 0x45 &&
    bytes[2] === 0xDF && bytes[3] === 0xA3
  ) {
    return 'video';
  }

  return 'unknown';
}

/**
 * Return the MIME type for a recognised image payload
 * 
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function detectImageMime(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8) return 'image/jpeg';
  if (bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
  return 'image/png';
}