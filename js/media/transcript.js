//   js/media/transcript.js
//   Pixel ↔ text transcription + minimal ZIP writer for bundling frames.
//
//   Transcript format:
//     line 1   — "W H"   (dimensions in pixels)
//     line 2+  — one pixel per line, 8 hex digits (RRGGBBAA)
//
//   canvasToTranscript(canvas)  → string
//   transcriptToCanvas(text)    → HTMLCanvasElement
//
//   makeZip(entries) writes a valid ZIP in STORE mode (no compression).
//   crc32 is re-used from core/framing.js so we don't duplicate the table.

import { crc32 } from '@/core/framing.js';

/**
 * Convert a canvas to a transcript string.
 * @param {HTMLCanvasElement} canvas
 * @returns {string}
 */
export function canvasToTranscript(canvas) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const { data } = ctx.getImageData(0, 0, width, height);

  const lines = [`${width} ${height}`];
  for (let i = 0; i < data.length; i += 4) {
    const hex = (
      (data[i]     << 24) |
      (data[i + 1] << 16) |
      (data[i + 2] <<  8) |
       data[i + 3]
    ) >>> 0;
    lines.push(hex.toString(16).padStart(8, '0').toUpperCase());
  }
  return lines.join('\n');
}

/**
 * Parse a transcript string into a canvas.
 * @param {string} text
 * @returns {HTMLCanvasElement}
 */
export function transcriptToCanvas(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 1) throw new Error('Empty transcript');

  const [wStr, hStr] = lines[0].trim().split(/\s+/);
  const width  = parseInt(wStr, 10);
  const height = parseInt(hStr, 10);
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error('Invalid transcript header — expected "W H"');
  }

  const pixelLines = lines.slice(1).filter((l) => l.trim().length > 0);
  if (pixelLines.length !== width * height) {
    throw new Error(`Expected ${width * height} pixel lines, got ${pixelLines.length}`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(width, height);
  const d = imgData.data;

  for (let i = 0; i < pixelLines.length; i++) {
    const v = parseInt(pixelLines[i].trim(), 16);
    if (Number.isNaN(v)) throw new Error(`Invalid pixel at line ${i + 2}`);
    d[i * 4]     = (v >>> 24) & 0xFF;
    d[i * 4 + 1] = (v >>> 16) & 0xFF;
    d[i * 4 + 2] = (v >>>  8) & 0xFF;
    d[i * 4 + 3] =  v         & 0xFF;
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Build a ZIP archive from entries. STORE mode (no compression).
 *
 * @param {Array<{name: string, data: Uint8Array}>} entries
 * @returns {Uint8Array}
 */
export function makeZip(entries) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBytes = enc.encode(name);
    const crc = crc32(data);

    // Local file header
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lh.set([0x50, 0x4B, 0x03, 0x04], 0);
    lv.setUint16(4,  20,  true);              // version needed
    lv.setUint16(6,  0,   true);              // flags
    lv.setUint16(8,  0,   true);              // compression (store)
    lv.setUint16(10, 0,   true);              // mod time
    lv.setUint16(12, 0x21, true);             // mod date (1980-01-01)
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);      // compressed size
    lv.setUint32(22, data.length, true);      // uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);                // extra len
    lh.set(nameBytes, 30);

    parts.push(lh, data);
    central.push({ nameBytes, crc, size: data.length, offset });
    offset += lh.length + data.length;
  }

  const centralStart = offset;
  for (const { nameBytes, crc, size, offset: lo } of central) {
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    ch.set([0x50, 0x4B, 0x01, 0x02], 0);
    cv.setUint16(4,  20, true);
    cv.setUint16(6,  20, true);
    cv.setUint16(8,  0,  true);
    cv.setUint16(10, 0,  true);
    cv.setUint16(12, 0,  true);
    cv.setUint16(14, 0,  true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, lo, true);
    ch.set(nameBytes, 46);
    parts.push(ch);
    offset += ch.length;
  }

  // End-of-central-directory record
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  eocd.set([0x50, 0x4B, 0x05, 0x06], 0);
  ev.setUint16(4,  0, true);
  ev.setUint16(6,  0, true);
  ev.setUint16(8,  central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, offset - centralStart, true);
  ev.setUint32(16, centralStart, true);
  ev.setUint16(20, 0, true);
  parts.push(eocd);

  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}