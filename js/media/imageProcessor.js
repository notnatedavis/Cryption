//   js/media/imageProcessor.js
//   Spatial permutation applied to image data via canvas
//
//   Pipeline :
//     1. draw source → srcCanvas (cropped to divisible-by-GRID_SIZE bounds)
//     2. applyPermutation (encrypt / decrypt only) → dstCanvas
//     3. applyValueTransforms (invertColors + distortion) → dstCanvas
//     4. encode dstCanvas → Blob (PNG, or JPEG when asJpeg is set)
//
//   Returns a Blob — matches the pipeline contract for processImage.
//   Compress / none mode skips permutation but still honours invert +
//   distortion, consistent with the preview pipeline in app/preview.js.

import {
  GRID_SIZE,
  TOTAL_CELLS,
  DEFAULT_SOURCE_AT,
} from '@/core/permutation.js';
import { applyValueTransforms } from '@/core/distortion.js';
import { loadImage } from './helpers.js';

/**
 * Snap (w, h) down to the nearest multiple of GRID_SIZE
 * Top-left anchored — extra pixels on the right/bottom are dropped
 * 
 * @param {number} w
 * @param {number} h
 * @returns {{w: number, h: number}}
 */
export function cropToDivisible(w, h) {
  return { w: w - (w % GRID_SIZE), h: h - (h % GRID_SIZE) };
}

/**
 * Draw a force-cropped source into ctx at (0,0)–(w,h)
 *
 * Uses the 9-arg drawImage form so any source pixels beyond the
 * GRID_SIZE-divisible bounds (right / bottom edge) are CROPPED rather
 * than SCALED. Works for both HTMLImageElement and HTMLVideoElement.
 *
 * Both processImage and processVideo go through this helper so tile
 * geometry — and therefore permutation round-trip — is identical
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource} source  Image or video.
 * @param {number} w
 * @param {number} h
 */
export function drawCropped(ctx, source, w, h) {
  ctx.drawImage(source, 0, 0, w, h, 0, 0, w, h);
}

/**
 * Invert a permutation array
 * perm[source] = target  →  inv[target] = source
 * 
 * @param {number[]} arr
 * @returns {number[]}
 */
function invert(arr) {
  const inv = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) inv[arr[i]] = i;
  return inv;
}

/**
 * Apply spatial permutation to a canvas
 *
 * @param {CanvasRenderingContext2D} srcCtx  Source canvas context.
 * @param {CanvasRenderingContext2D} dstCtx  Destination canvas context.
 * @param {number[]} sourceAt  sourceAt[position] = source tile index.
 * @param {'encrypt'|'decrypt'} mode
 * @param {number} w  Target canvas width (divisible by GRID_SIZE).
 * @param {number} h  Target canvas height (divisible by GRID_SIZE).
 */
export function applyPermutation(srcCtx, dstCtx, sourceAt, mode, w, h) {
  const tileW = w / GRID_SIZE;
  const tileH = h / GRID_SIZE;

  if (mode === 'encrypt') {
    // perm[source] = target (inverse of sourceAt)
    const perm = invert(sourceAt);

    for (let source = 0; source < TOTAL_CELLS; source++) {
      const target = perm[source];

      const sx = (source % GRID_SIZE) * tileW;
      const sy = Math.floor(source / GRID_SIZE) * tileH;
      const tx = (target % GRID_SIZE) * tileW;
      const ty = Math.floor(target / GRID_SIZE) * tileH;

      dstCtx.drawImage(srcCtx.canvas, sx, sy, tileW, tileH, tx, ty, tileW, tileH);
    }
  } else {
    // decrypt: for each position p, its content (sourceAt[p]) moves to
    // its original home index sourceAt[p].
    for (let pos = 0; pos < TOTAL_CELLS; pos++) {
      const source = sourceAt[pos];

      const sx = (pos % GRID_SIZE) * tileW;
      const sy = Math.floor(pos / GRID_SIZE) * tileH;
      const tx = (source % GRID_SIZE) * tileW;
      const ty = Math.floor(source / GRID_SIZE) * tileH;

      dstCtx.drawImage(srcCtx.canvas, sx, sy, tileW, tileH, tx, ty, tileW, tileH);
    }
  }
}

/**
 * Invert all RGB channels in a canvas (alpha untouched)
 *
 * Involution: invertCanvas(invertCanvas(x)) === x
 * Commutes with applyPermutation (per-pixel vs per-tile), so the
 * invert+permute pipeline round-trips under mode flip with the same grid
 *
 * Kept exported as a standalone utility — the live pipeline now routes
 * invert through applyValueTransforms alongside distortion
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 */
export function invertCanvas(ctx, w, h) {
  const imageData = ctx.getImageData(0, 0, w, h);
  const d = imageData.data;

  for (let i = 0; i < d.length; i += 4) {
    d[i]     = 255 - d[i];       // R
    d[i + 1] = 255 - d[i + 1];   // G
    d[i + 2] = 255 - d[i + 2];   // B
    // Alpha (d[i + 3]) left untouched.
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Process a single image file — permutation + value transforms + encode
 *
 * @param {Blob} file
 * @param {object} [opts]
 * @param {number[]} [opts.sourceAt]        Grid state (sourceAt[position] = source tile).
 * @param {'encrypt'|'decrypt'|'compress'|'none'} [opts.mode]
 * @param {boolean} [opts.invertColors]
 * @param {{type: string, amount: number}} [opts.distortion]
 * @param {number} [opts.quality]           0–100 (only used when asJpeg is true)
 * @param {boolean} [opts.asJpeg]           Encode as JPEG instead of PNG
 * @returns {Promise<Blob>}
 */
export async function processImage(file, opts = {}) {
  const {
    sourceAt = DEFAULT_SOURCE_AT,
    mode = 'encrypt',
    invertColors = false,
    distortion = { type: 'none', amount: 0 },
    quality = 85,
    asJpeg = false,
  } = opts;

  const img = await loadImage(file);

  // Force crop to dimensions divisible by GRID_SIZE (top-left anchored).
  const { w, h } = cropToDivisible(img.naturalWidth, img.naturalHeight);
  if (w === 0 || h === 0) throw new Error('Image too small to process');

  // 1. Draw source into a cropped canvas.
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext('2d');
  drawCropped(srcCtx, img, w, h);

  // 2. Permute into destination canvas (encrypt / decrypt only).
  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = w;
  dstCanvas.height = h;
  const dstCtx = dstCanvas.getContext('2d');

  const doPermute = mode === 'encrypt' || mode === 'decrypt';
  if (doPermute) {
    applyPermutation(srcCtx, dstCtx, sourceAt, mode, w, h);
  } else {
    dstCtx.drawImage(srcCanvas, 0, 0);
  }

  // 3. Value transforms (invert + distortion) — mirrors app/preview.js.
  const hasTransform = invertColors ||
    (distortion && distortion.type !== 'none');
  if (hasTransform) {
    applyValueTransforms(dstCtx, w, h, {
      invertColors,
      distortion,
      mode: mode === 'decrypt' ? 'decrypt' : 'encrypt',
    });
  }

  // 4. Encode to Blob.
  return new Promise((resolve, reject) => {
    dstCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode image'))),
      asJpeg ? 'image/jpeg' : 'image/png',
      asJpeg ? quality / 100 : undefined,
    );
  });
}