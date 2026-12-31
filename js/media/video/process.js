//   js/media/video/process.js
//   Video → .cvl pipeline + single-frame wrapper
//
//   Input:  .cvl (lossless container) or .webm / .mp4 / etc. (any format the
//           browser's <video> can decode).
//   Output: .cvl — ZIP64 of PNG frames with inter-frame XOR diff.
//
//   Frame permutation is delegated to imageProcessor.js's applyPermutation
//   (identical canvas signature) — no local copy

import {
  GRID_SIZE,
  DEFAULT_SOURCE_AT,
} from '@/core/permutation.js';
import { applyValueTransforms } from '@/core/distortion.js';
import {
  encodeLosslessVideo,
  decodeLosslessVideo,
  readLosslessVideoMeta,
  isLosslessVideo,
} from '@/core/losslessVideo.js';
import { loadVideo, loadVideoMeta, loadImage, seekVideo } from '@/media/helpers.js';
import { applyPermutation } from '@/media/imageProcessor.js';
import { logDebug } from '@/app/log.js';

/**
 * Process a video blob into a lossless .cvl archive
 *
 * @param {Blob} blob
 * @param {object} [opts]
 * @param {number[]} [opts.sourceAt]
 * @param {'encrypt'|'decrypt'|'compress'|'none'} [opts.mode]
 * @param {boolean} [opts.invertColors]
 * @param {{type: string, amount: number}} [opts.distortion]
 * @param {number} [opts.fps]
 * @param {FileSystemWritableFileStream|null} [opts.writable]
 * @param {(percent: number) => void} [opts.onProgress]
 * @returns {Promise<Blob|null>}
 */
export async function processVideo(blob, opts = {}) {
  const {
    sourceAt = DEFAULT_SOURCE_AT,
    mode = 'encrypt',
    invertColors = false,
    distortion = { type: 'none', amount: 0 },
    fps: fpsOpt,
    writable = null,
    onProgress,
  } = opts;

  const filename = blob.name || '';
  const sourceType = isLosslessVideo(filename) ? '.cvl' : 'native';

  const info = await getVideoInfo(blob, filename);
  const fps = fpsOpt || info.fps || 30;
  const totalFrames = info.totalFrames ?? Math.ceil((info.duration || 0) * fps);

  logDebug('video', 'processVideo entry', {
    name: filename,
    sourceType,
    mode,
    fps,
    width: info.width,
    height: info.height,
    totalFrames,
    streaming: !!writable,
  });

  const decoded = decodeFrames(blob, filename, fps, info);

  const processed = (async function* () {
    let count = 0;
    for await (const imageData of decoded) {
      yield processFrame(imageData, { sourceAt, mode, invertColors, distortion });
      count++;
    }
    logDebug('video', 'decode complete', { frames: count });
  })();

  const result = await encodeLosslessVideo(processed, {
    width: info.width,
    height: info.height,
    fps,
    totalFrames,
    writable,
    onProgress,
  });

  logDebug('video', 'processVideo complete', { fps, totalFrames });
  return result;
}

/**
 * Wrap an image blob in a single-frame .cvl video
 * Used when outputFormat = 'video' with an image input
 *
 * @param {Blob} imageBlob
 * @returns {Promise<Blob>}
 */
export async function stillFrameVideo(imageBlob) {
  const img = await loadImage(imageBlob);
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const imageData = ctx.getImageData(0, 0, w, h);

  logDebug('video', 'stillFrameVideo encode', { width: w, height: h });

  const frames = (async function* () { yield imageData; })();
  return encodeLosslessVideo(frames, { width: w, height: h, fps: 1 });
}

/**
 * Read video dimensions, fps and frame count without decoding pixels
 *
 * @param {Blob} blob
 * @param {string} filename
 * @returns {Promise<{width: number, height: number, fps: number, duration?: number, totalFrames: number|null}>}
 */
async function getVideoInfo(blob, filename) {
  if (isLosslessVideo(filename)) {
    const meta = await readLosslessVideoMeta(blob);
    logDebug('video', 'source meta (.cvl)', meta);
    return {
      width: meta.width,
      height: meta.height,
      fps: meta.fps || 30,
      totalFrames: meta.frameCount,
    };
  }
  const meta = await loadVideoMeta(blob);
  logDebug('video', 'source meta (native)', meta);
  return {
    width: meta.width,
    height: meta.height,
    fps: 30,
    duration: meta.duration,
    totalFrames: null,
  };
}

/**
 * Yield ImageData frames from a .cvl or native video source
 *
 * @param {Blob} blob
 * @param {string} filename
 * @param {number} fps
 * @param {{width: number, height: number}} info
 * @returns {AsyncGenerator<ImageData>}
 */
async function* decodeFrames(blob, filename, fps, info) {
  if (isLosslessVideo(filename)) {
    for await (const { imageData } of decodeLosslessVideo(blob)) {
      yield imageData;
    }
    return;
  }

  const video = await loadVideo(blob);
  try {
    await seekVideo(video, 0);
    const duration = video.duration;
    const interval = 1 / fps;
    const totalFrames = Math.max(1, Math.ceil(duration * fps));
    logDebug('video', 'native decode started', { duration, fps, totalFrames });

    let frameIdx = 0;
    for (let t = 0; t <= duration + 1e-6; t += interval) {
      await seekVideo(video, Math.min(t, duration));
      const canvas = document.createElement('canvas');
      canvas.width = info.width;
      canvas.height = info.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, info.width, info.height);
      yield ctx.getImageData(0, 0, info.width, info.height);
      frameIdx++;
    }
    logDebug('video', 'native decode complete', { frames: frameIdx });
  } finally {
    video.src = '';
  }
}

/**
 * Apply grid permutation + value transforms to a single frame. Frames
 * whose dimensions are not multiples of GRID_SIZE are returned untouched
 * (no valid tiling)
 *
 * @param {ImageData} imageData
 * @param {object} opts
 * @param {number[]} opts.sourceAt
 * @param {'encrypt'|'decrypt'|'compress'|'none'} opts.mode
 * @param {boolean} opts.invertColors
 * @param {{type: string, amount: number}} opts.distortion
 * @returns {ImageData}
 */
function processFrame(imageData, { sourceAt, mode, invertColors, distortion }) {
  const { width: w0, height: h0 } = imageData;
  const w = w0 - (w0 % GRID_SIZE);
  const h = h0 - (h0 % GRID_SIZE);
  if (w === 0 || h === 0) return imageData;

  const tmp = document.createElement('canvas');
  tmp.width = w0;
  tmp.height = h0;
  tmp.getContext('2d').putImageData(imageData, 0, 0);

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext('2d');
  srcCtx.drawImage(tmp, 0, 0, w, h, 0, 0, w, h);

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

  const hasTransform = invertColors ||
    (distortion && distortion.type !== 'none');
  if (hasTransform) {
    applyValueTransforms(dstCtx, w, h, {
      invertColors,
      distortion,
      mode: mode === 'decrypt' ? 'decrypt' : 'encrypt',
    });
  }

  return dstCtx.getImageData(0, 0, w, h);
}