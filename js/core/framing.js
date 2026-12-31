//   js/core/framing.js
//   Frame layout (v2 — writes are always v2):
//     [magic "CRYP" 4B][version 1B][flags 1B][distType 1B][distAmount 1B]
//     [payload length 4B LE][payload N][CRC32(payload) 4B LE]
//
//   v1 layout (read-only — older files still decode):
//     [magic "CRYP" 4B][version 1B][flags 1B][payload length 4B LE]
//     [payload N][CRC32(payload) 4B LE]
//
//   flags bit 0 = invertColors was used during encoding
//   v2 overhead = 16 bytes (v1 overhead = 14 bytes)

import { DISTORTION_CODE, CODE_TO_DISTORTION } from './distortion.js';

const MAGIC   = [0x43, 0x52, 0x59, 0x50]; // "CRYP"
const VERSION_1 = 1;
const VERSION_2 = 2;
const HEADER_LEN_V1 = 10;  // 4 + 1 + 1 + 4
const HEADER_LEN_V2 = 12;  // 4 + 1 + 1 + 1 + 1 + 4
const TRAILER_LEN   = 4;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c;
  }
  return t;
})();

/**
 * CRC32 over a byte array. Exported so the transcript ZIP writer can reuse it.
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Pack a payload into a v2 frame.
 *
 * @param {Uint8Array} payload
 * @param {object} [opts]
 * @param {boolean} [opts.invertColors=false]
 * @param {{type: string, amount: number}} [opts.distortion]
 * @returns {Uint8Array}
 */
export function packFrame(payload, opts = {}) {
  const distType   = opts.distortion?.type ?? 'none';
  const distAmount = opts.distortion?.amount ?? 0;
  const distCode   = DISTORTION_CODE[distType] ?? 0;

  const total = HEADER_LEN_V2 + payload.length + TRAILER_LEN;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);

  out.set(MAGIC, 0);
  out[4] = VERSION_2;
  out[5] = opts.invertColors ? 0x01 : 0x00;
  out[6] = distCode;
  out[7] = distAmount & 0xFF;
  view.setUint32(8, payload.length, true);
  out.set(payload, HEADER_LEN_V2);
  view.setUint32(HEADER_LEN_V2 + payload.length, crc32(payload), true);

  return out;
}

/**
 * Unpack a frame. Accepts both v1 and v2 layouts.
 *
 * @param {Uint8Array} bytes
 * @returns {{valid: true, payload: Uint8Array, invertColors: boolean,
 *            distortion: {type: string, amount: number}}
 *          |{valid: false, error: string}}
 */
export function unpackFrame(bytes) {
  if (bytes.length < HEADER_LEN_V1 + TRAILER_LEN) {
    return { valid: false, error: 'Frame too short' };
  }
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== MAGIC[i]) {
      return { valid: false, error: 'Invalid magic — not a Cryption audio file' };
    }
  }

  const version = bytes[4];
  if (version !== VERSION_1 && version !== VERSION_2) {
    return { valid: false, error: `Unsupported version ${version}` };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let headerLen, flags, payloadLen, distType, distAmount;

  if (version === VERSION_1) {
    // v1: no distortion fields
    headerLen = HEADER_LEN_V1;
    flags = bytes[5];
    payloadLen = view.getUint32(6, true);
    distType = 'none';
    distAmount = 0;
  } else {
    // v2: distortion fields present
    headerLen = HEADER_LEN_V2;
    flags = bytes[5];
    distType = CODE_TO_DISTORTION[bytes[6]] ?? 'none';
    distAmount = bytes[7];
    payloadLen = view.getUint32(8, true);
  }

  if (payloadLen + headerLen + TRAILER_LEN > bytes.length) {
    return { valid: false, error: 'Truncated payload' };
  }

  const payload = bytes.slice(headerLen, headerLen + payloadLen);
  const expectedCrc = view.getUint32(headerLen + payloadLen, true);

  if (expectedCrc !== crc32(payload)) {
    return { valid: false, error: 'CRC mismatch — audio corrupted' };
  }

  return {
    valid: true,
    payload,
    invertColors: (flags & 0x01) !== 0,
    distortion: { type: distType, amount: distAmount },
  };
}

/**
 * Detect the container format of a payload by its magic bytes.
 * Used by the WAV decode path to route PNG/JPEG/WebP/WebM/ZIP payloads
 * to the correct processor without changing the frame header.
 *
 * @param {Uint8Array} bytes
 * @returns {'image'|'video'|'cvl'|'unknown'}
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

  // ZIP / .cvl local file header: 50 4B 03 04
  if (
    bytes[0] === 0x50 && bytes[1] === 0x4B &&
    bytes[2] === 0x03 && bytes[3] === 0x04
  ) {
    return 'cvl';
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