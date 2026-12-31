//   js/core/losslessVideo.js
//   Lossless video container (.cvl) — ZIP64 archive of PNG frames.
//
//   Layout:
//     manifest.json    — { version, format, width, height, fps }
//     frame_0000.png   — key frame (RGB if opaque, RGBA otherwise)
//     frame_0001.png   — XOR diff against frame 0 (always RGBA)
//     frame_NNNN.png   — XOR diff against previous
//
//   Frame 0 is always a keyframe. All others are XOR diffs against the
//   previous frame — a tiny lossless inter-frame codec. Consecutive
//   identical frames produce an all-zero diff (PNG ≈ a few hundred bytes).
//
//   Encode accepts an async iterable of ImageData and streams each PNG to
//   the ZIP writer (Blob mode or FS Access streaming mode).
//
//   Decode is sequential. The yielded ImageData is shared with the
//   decoder's internal "previous" reference — do NOT mutate it.
//
//   PROGRESS
//   --------
//   encodeLosslessVideo accepts an optional `totalFrames` count. When
//   provided, onProgress receives 0–100 percentages. Without it, no
//   progress is reported (frame-count reporting was ambiguous and never
//   reached 100%).

import { ZipWriter64 } from './zipWriter.js';
import { ZipReader64 } from './zipReader.js';
import { encodePng, decodePng } from './pngCodec.js';
import { logDebug } from '@/app/log.js';

const CONTAINER_VERSION = 1;
const FORMAT_ID = 'cvl';

/**
 * Encode a sequence of ImageData into a lossless .cvl archive.
 *
 * @param {AsyncIterable<ImageData>} frames
 * @param {object} opts
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {number} [opts.fps=30]
 * @param {number|null} [opts.totalFrames=null]  Required for onProgress percentages
 * @param {FileSystemWritableFileStream|null} [opts.writable]
 * @param {(percent: number) => void} [opts.onProgress]  0–100
 * @returns {Promise<Blob|null>}
 */
export async function encodeLosslessVideo(frames, opts) {
  const {
    width, height, fps = 30,
    totalFrames = null,
    writable = null,
    onProgress,
  } = opts;

  logDebug('lossless', 'encode started', {
    width, height, fps,
    totalFrames: totalFrames ?? 'unknown',
    streaming: !!writable,
  });

  const zip = new ZipWriter64();
  if (writable) await zip.attachWritable(writable);

  const manifest = {
    version: CONTAINER_VERSION,
    format: FORMAT_ID,
    width,
    height,
    fps,
  };
  await zip.addEntry(
    'manifest.json',
    new TextEncoder().encode(JSON.stringify(manifest)),
    { compress: true },
  );

  let prev = null;
  let diffBuf = null;
  let frameIndex = 0;

  for await (const imageData of frames) {
    if (imageData.width !== width || imageData.height !== height) {
      throw new Error(
        `Frame ${frameIndex} is ${imageData.width}×${imageData.height}, ` +
        `expected ${width}×${height}`,
      );
    }

    let png;
    if (prev === null) {
      png = await encodePng(imageData, { stripAlpha: true });
    } else {
      if (!diffBuf) diffBuf = new ImageData(width, height);
      xorInto(diffBuf, imageData, prev);
      png = await encodePng(diffBuf, { stripAlpha: false });
    }

    await zip.addEntry(frameName(frameIndex), png, { compress: false });

    prev = imageData;

    // Report progress as a percentage. Only when totalFrames is known — a
    // bare frame count is ambiguous (looks like a percent but never reaches
    // 100% for non-100-frame videos).
    if (onProgress && totalFrames) {
      try {
        onProgress(Math.min(100, ((frameIndex + 1) / totalFrames) * 100));
      } catch { /* progress is best-effort */ }
    }

    frameIndex++;
  }

  logDebug('lossless', 'encode complete', { frames: frameIndex });

  return zip.finish();
}

/**
 * Decode a .cvl archive into a sequential stream of ImageData frames.
 * Yields { imageData, index, total } so callers can compute progress.
 *
 * @param {Blob} blob
 * @returns {AsyncGenerator<{imageData: ImageData, index: number, total: number}>}
 */
export async function* decodeLosslessVideo(blob) {
  const reader = new ZipReader64(blob);
  await reader.load();

  const manifestBytes = await reader.readEntry('manifest.json');
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));

  if (manifest.format !== FORMAT_ID) {
    throw new Error(`Not a Cryption lossless video (format: "${manifest.format}")`);
  }

  // Count frames upfront so callers can report progress
  let total = 0;
  while (reader.hasEntry(frameName(total))) total++;

  logDebug('lossless', 'decode started', {
    total,
    width: manifest.width,
    height: manifest.height,
    fps: manifest.fps,
  });

  let prev = null;
  let index = 0;

  while (index < total) {
    const name = frameName(index);
    const pngBytes = await reader.readEntry(name);
    const imageData = await decodePng(pngBytes);

    if (prev !== null) {
      xorInto(imageData, imageData, prev);
    }

    yield { imageData, index, total };

    prev = imageData;
    index++;
  }

  logDebug('lossless', 'decode complete', { frames: index });
}

/**
 * Read the manifest + frame count — cheap metadata query without decoding
 * any frame pixels.
 *
 * @param {Blob} blob
 * @returns {Promise<{width: number, height: number, fps: number, frameCount: number}>}
 */
export async function readLosslessVideoMeta(blob) {
  const reader = new ZipReader64(blob);
  await reader.load();
  const manifestBytes = await reader.readEntry('manifest.json');
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));

  let frameCount = 0;
  while (reader.hasEntry(frameName(frameCount))) frameCount++;

  return { ...manifest, frameCount };
}

export function isLosslessVideo(filename) {
  return !!filename && /\.cvl$/i.test(filename);
}

function frameName(i) {
  return `frame_${String(i).padStart(4, '0')}.png`;
}

// XOR a into target. All three are ImageData with identical dimensions.
// 32-bit view is byte-wise XOR (equivalent, much faster).
function xorInto(target, a, b) {
  const t32 = new Uint32Array(target.data.buffer);
  const a32 = new Uint32Array(a.data.buffer);
  const b32 = new Uint32Array(b.data.buffer);
  for (let i = 0; i < t32.length; i++) t32[i] = a32[i] ^ b32[i];
}