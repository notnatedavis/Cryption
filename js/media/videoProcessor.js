//   js/media/videoProcessor.js
//   Video processing — lossless container in, lossless container out, plus
//   .cvl → .webm conversion for playable output.
//
//   Input:  .cvl (lossless container) or .webm / .mp4 / etc. (any format the
//           browser's <video> can decode).
//   Output: .cvl — ZIP64 of PNG frames with inter-frame XOR diff.
//
//   cvlToWebm() decodes a .cvl frame-by-frame and re-encodes via MediaRecorder
//   — a lossy but playable convenience output. Used by the transcript
//   folder→video flow so the end user gets a viewable video without having
//   to feed the .cvl back through Cryption.

import {
  GRID_SIZE,
  DEFAULT_SOURCE_AT,
  TOTAL_CELLS,
} from '@/core/permutation.js';
import { applyValueTransforms } from '@/core/distortion.js';
import {
  encodeLosslessVideo,
  decodeLosslessVideo,
  readLosslessVideoMeta,
  isLosslessVideo,
} from '@/core/losslessVideo.js';
import { loadVideo, loadVideoMeta, loadImage, seekVideo } from './helpers.js';
import { logDebug } from '@/app/log.js';

/**
 * Process a video blob into a lossless .cvl archive.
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
 * Wrap an image blob in a single-frame .cvl video.
 * Used when outputFormat = 'video' with an image input.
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
 * Convert a .cvl lossless archive to a .webm video (lossy).
 *
 * Decodes frames from the .cvl container one at a time and pipes them
 * through a canvas-backed MediaRecorder. The output plays in any modern
 * browser — the trade-off is that MediaRecorder encodes VP8/VP9 lossily,
 * so the result is not bit-identical to the .cvl source. Use the .cvl
 * itself when losslessness is required.
 *
 * @param {Blob} cvlBlob
 * @param {number} fps
 * @param {(percent: number) => void} [onProgress]  0–100
 * @returns {Promise<Blob>}
 */
export async function cvlToWebm(cvlBlob, fps, onProgress) {
  logDebug('video', 'cvlToWebm started', { fps });

  let canvas = null, ctx = null;
  let stream = null, recorder = null;
  let mime = null;
  const chunks = [];
  let doneResolve;
  const done = new Promise((r) => { doneResolve = r; });

  let total = 0;

  for await (const { imageData, index, total: t } of decodeLosslessVideo(cvlBlob)) {
    if (!canvas) {
      total = t;
      canvas = document.createElement('canvas');
      canvas.width = imageData.width;
      canvas.height = imageData.height;
      ctx = canvas.getContext('2d');
      stream = canvas.captureStream(fps);
      mime = pickMime();
      recorder = new MediaRecorder(stream, { mimeType: mime });
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => doneResolve(new Blob(chunks, { type: mime }));
      recorder.start();
      logDebug('video', 'cvlToWebm recorder started', {
        width: canvas.width, height: canvas.height, mime,
      });
    }

    ctx.putImageData(imageData, 0, 0);

    if (onProgress && total) {
      try { onProgress(((index + 1) / total) * 100); } catch { /* best-effort */ }
    }

    await new Promise((r) => setTimeout(r, 1000 / fps));
  }

  // Flush final frame
  await new Promise((r) => setTimeout(r, 1000 / fps));

  if (recorder) recorder.stop();
  const blob = await done;
  if (stream) stream.getTracks().forEach((t) => t.stop());

  logDebug('video', 'cvlToWebm complete', { bytes: blob.size });
  return blob;
}

// ----- Frame decoding -----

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

// ----- Per-frame processing -----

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

// ----- Permutation (mirrors imageProcessor) -----

function invert(arr) {
  const inv = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) inv[arr[i]] = i;
  return inv;
}

function applyPermutation(srcCtx, dstCtx, sourceAt, mode, w, h) {
  const tileW = w / GRID_SIZE;
  const tileH = h / GRID_SIZE;

  if (mode === 'encrypt') {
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

function pickMime() {
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return 'video/webm';
}