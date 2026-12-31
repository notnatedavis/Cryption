//   js/core/pngCodec.js
//   Minimal PNG encoder / decoder with optional alpha strip.
//
//   Encoder: ImageData → PNG bytes
//     - If stripAlpha and the frame is fully opaque, writes color type 2
//       (RGB) — ~25% smaller than RGBA. Decoder fills alpha = 255.
//     - Otherwise writes color type 6 (RGBA).
//     - Filter 0 (None) per scanline. XOR diff frames are mostly zeros so
//       zlib handles them efficiently without a smarter filter.
//     - IDAT compressed via CompressionStream('deflate') — zlib format,
//       exactly what PNG expects.
//
//   Decoder: PNG bytes → ImageData
//     - Supports color type 2 (RGB) and 6 (RGBA), bit depth 8.
//     - Handles all 5 PNG filters for robustness.
//     - Fills alpha = 255 for RGB images.

import { crc32 } from './framing.js';

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

async function deflateZlib(data) {
  const cs = new CompressionStream('deflate');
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

async function inflateZlib(data) {
  const ds = new DecompressionStream('deflate');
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

function checkOpaque(data) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return false;
  }
  return true;
}

/**
 * Encode ImageData as PNG.
 *
 * @param {ImageData} imageData
 * @param {object} [opts]
 * @param {boolean} [opts.stripAlpha=true]  Strip alpha when fully opaque
 * @returns {Promise<Uint8Array>}
 */
export async function encodePng(imageData, { stripAlpha = true } = {}) {
  const { data, width, height } = imageData;
  const opaque = stripAlpha && checkOpaque(data);
  const colorType = opaque ? 2 : 6;
  const channels = opaque ? 3 : 4;

  // Scanlines: 1 filter byte + pixel bytes per row.
  const rowLen = 1 + width * channels;
  const raw = new Uint8Array(rowLen * height);

  for (let y = 0; y < height; y++) {
    const rawOff = y * rowLen;
    raw[rawOff] = 0; // filter None
    const pixOff = y * width * 4;

    if (opaque) {
      let out = rawOff + 1;
      for (let x = 0; x < width; x++) {
        const p = pixOff + x * 4;
        raw[out++] = data[p];
        raw[out++] = data[p + 1];
        raw[out++] = data[p + 2];
      }
    } else {
      raw.set(data.subarray(pixOff, pixOff + width * 4), rawOff + 1);
    }
  }

  const idat = await deflateZlib(raw);

  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8;          // bit depth
  ihdr[9] = colorType;
  ihdr[10] = 0;         // compression
  ihdr[11] = 0;         // filter method
  ihdr[12] = 0;         // interlace

  const chunks = [
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', new Uint8Array(0)),
  ];

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

function makeChunk(type, data) {
  const typeBytes = new Uint8Array(4);
  for (let i = 0; i < 4; i++) typeBytes[i] = type.charCodeAt(i);

  const chunk = new Uint8Array(12 + data.length);
  const v = new DataView(chunk.buffer);
  v.setUint32(0, data.length, false);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);

  // PNG CRC covers type + data
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  v.setUint32(8 + data.length, crc32(crcInput), false);
  return chunk;
}

/**
 * Decode PNG bytes → ImageData.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<ImageData>}
 */
export async function decodePng(bytes) {
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) throw new Error('Not a PNG');
  }

  let offset = 8;
  let width = 0, height = 0, colorType = 0, bitDepth = 0;
  const idatChunks = [];

  while (offset < bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false);
    const type = String.fromCharCode(
      bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7],
    );
    const data = bytes.subarray(offset + 8, offset + 8 + len);

    if (type === 'IHDR') {
      const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = v.getUint32(0, false);
      height = v.getUint32(4, false);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }

  if (bitDepth !== 8) throw new Error(`Unsupported bit depth: ${bitDepth}`);
  if (colorType !== 2 && colorType !== 6) {
    throw new Error(`Unsupported color type: ${colorType}`);
  }

  const channels = colorType === 6 ? 4 : 3;

  const idatTotal = idatChunks.reduce((s, c) => s + c.length, 0);
  const idat = new Uint8Array(idatTotal);
  let p = 0;
  for (const c of idatChunks) { idat.set(c, p); p += c.length; }

  const raw = await inflateZlib(idat);

  // Unfilter scanlines
  const rowLen = width * channels;
  const unfiltered = new Uint8Array(rowLen * height);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (1 + rowLen)];
    const srcOff = y * (1 + rowLen) + 1;
    const dstOff = y * rowLen;

    for (let x = 0; x < rowLen; x++) {
      const rawByte = raw[srcOff + x];
      const left    = x >= channels ? unfiltered[dstOff + x - channels] : 0;
      const up      = y > 0 ? unfiltered[dstOff - rowLen + x] : 0;
      const upLeft  = (y > 0 && x >= channels)
        ? unfiltered[dstOff - rowLen + x - channels] : 0;

      let val;
      switch (filter) {
        case 0: val = rawByte; break;
        case 1: val = (rawByte + left) & 0xFF; break;
        case 2: val = (rawByte + up) & 0xFF; break;
        case 3: val = (rawByte + ((left + up) >> 1)) & 0xFF; break;
        case 4: val = (rawByte + paeth(left, up, upLeft)) & 0xFF; break;
        default: throw new Error(`Unknown PNG filter: ${filter}`);
      }
      unfiltered[dstOff + x] = val;
    }
  }

  const imageData = new ImageData(width, height);
  const out = imageData.data;

  if (colorType === 6) {
    out.set(unfiltered);
  } else {
    for (let i = 0, j = 0; i < unfiltered.length; i += 3, j += 4) {
      out[j]     = unfiltered[i];
      out[j + 1] = unfiltered[i + 1];
      out[j + 2] = unfiltered[i + 2];
      out[j + 3] = 255;
    }
  }

  return imageData;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}