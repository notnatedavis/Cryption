//   js/media/cvlProcessor.js
//   Process .cvl (Cryption Lossless Video) files: decode frames, apply
//   spatial permutation + value transforms, re-encode as .cvl.
//
//   .cvl is a ZIP64 archive of XOR-diffed PNG frames — not a playable
//   container — so videoProcessor's <video>-based path cannot consume it.
//   This module reuses imageProcessor's canvas pipeline (applyPermutation,
//   applyValueTransforms) so tile geometry and value transforms are
//   identical to single-image processing.
//
//   Decode + encode are interleaved via an async generator: the encoder
//   pulls one frame at a time, so memory is bounded to a single frame
//   (plus the encoder's PNG output) rather than the whole video.

import {
  decodeLosslessVideo,
  encodeLosslessVideo,
  readLosslessVideoMeta,
} from '@/core/losslessVideo.js';
import { applyPermutation } from './imageProcessor.js';
import { applyValueTransforms } from '@/core/distortion.js';
import { logDebug } from '@/app/log.js';

/**
 * Process a .cvl file: decode frames, apply spatial permutation +
 * value transforms, re-encode as .cvl.
 *
 * @param {Blob} file  .cvl file or blob
 * @param {object} opts
 * @param {number[]} opts.sourceAt
 * @param {'encrypt'|'decrypt'} opts.mode
 * @param {boolean} opts.invertColors
 * @param {{type: string, amount: number}} opts.distortion
 * @param {FileSystemWritableFileStream|null} [opts.writable]
 * @param {(percent: number) => void} [opts.onProgress]
 * @returns {Promise<Blob|null>}
 */
export async function processCvlVideo(file, opts) {
  const {
    sourceAt, mode, invertColors, distortion,
    writable = null, onProgress,
  } = opts;

  const meta = await readLosslessVideoMeta(file);
  const { width, height, fps, frameCount } = meta;

  if (frameCount === 0) {
    throw new Error('.cvl contains no frames');
  }

  logDebug('cvl', 'processCvlVideo started', {
    mode, frameCount, width, height, fps, streaming: !!writable,
  });

  // Reusable work canvases — allocated once, reused for every frame.
  const srcCanvas = document.createElement('canvas');
  const dstCanvas = document.createElement('canvas');
  srcCanvas.width = dstCanvas.width = width;
  srcCanvas.height = dstCanvas.height = height;
  const srcCtx = srcCanvas.getContext('2d');
  const dstCtx = dstCanvas.getContext('2d');

  const processedFrames = (async function* () {
    for await (const { imageData } of decodeLosslessVideo(file)) {
      srcCtx.putImageData(imageData, 0, 0);
      applyPermutation(srcCtx, dstCtx, sourceAt, mode, width, height);
      applyValueTransforms(dstCtx, width, height, {
        invertColors, distortion, mode,
      });
      yield dstCtx.getImageData(0, 0, width, height);
    }
  })();

  const out = await encodeLosslessVideo(processedFrames, {
    width, height, fps,
    totalFrames: frameCount,
    writable,
    onProgress,
  });

  logDebug('cvl', 'processCvlVideo complete');
  return out;
}