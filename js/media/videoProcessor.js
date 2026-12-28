//   js/media/videoProcessor.js
//   Video processing — permute each frame, re-encode via MediaRecorder.
//
//   Pipeline:
//     1. Decode the source video
//     2. Frame-by-frame: draw video → srcCanvas → permute + transforms →
//        outCanvas (what MediaRecorder captures)
//     3. Stop when the video ends; return the recorded blob
//
//   compress mode skips permutation + value transforms and lowers the
//   recorder bitrate for a smaller output.
//
//   The output canvas is cropped to 8-divisible dimensions, matching the
//   image path.
//
//   PROGRESS
//   --------
//   An optional onProgress(percent) callback fires once per rendered frame
//   with the playback position as a 0–100 percentage. Callers (the pipeline)
//   wire it to the footer progress bar.
//
//   END-OF-PLAYBACK
//   ---------------
//   requestVideoFrameCallback only fires when a new frame is decoded. Once
//   the video ends, no more frames decode, so the callback stops firing —
//   which means a frame loop that relies on a tick to observe `video.ended`
//   can hang forever. To guarantee completion, the `ended` event handler
//   also resolves the frame-loop promise. Without this, the Process button
//   would return but the pipeline would never reach setResult, leaving the
//   Download button permanently disabled.

import {
  GRID_SIZE,
  TOTAL_CELLS,
  DEFAULT_SOURCE_AT,
  invertPermutation,
} from '@/core/permutation.js';
import { applyValueTransforms } from '@/core/distortion.js';
import { loadVideo, seekVideo } from './helpers.js';

/**
 * Process a video blob: apply permutation + value transforms per frame,
 * encode as WebM.
 *
 * @param {Blob} blob
 * @param {object} [opts]
 * @param {number[]} [opts.sourceAt]
 * @param {'encrypt'|'decrypt'|'compress'|'none'} [opts.mode]
 * @param {boolean} [opts.invertColors]
 * @param {{type: string, amount: number}} [opts.distortion]
 * @param {(percent: number) => void} [opts.onProgress]  0–100 per frame
 * @returns {Promise<Blob>}
 */
export async function processVideo(blob, opts = {}) {
  const {
    sourceAt = DEFAULT_SOURCE_AT,
    mode = 'encrypt',
    invertColors = false,
    distortion = { type: 'none', amount: 0 },
    onProgress,
  } = opts;

  const doPermute = mode !== 'compress' && mode !== 'none';
  const doValues  = doPermute;
  const sourceAtToUse = mode === 'decrypt' ? invertPermutation(sourceAt) : sourceAt;

  // 1. Decode
  const video = await loadVideo(blob);
  await seekVideo(video, 0);

  // 2. Sizing — crop to 8-divisible
  const outW = Math.floor(video.videoWidth / GRID_SIZE) * GRID_SIZE;
  const outH = Math.floor(video.videoHeight / GRID_SIZE) * GRID_SIZE;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = outW; srcCanvas.height = outH;
  const srcCtx = srcCanvas.getContext('2d');

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW; outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');

  // 3. Recorder setup
  const stream = outCanvas.captureStream(30);
  const mime = pickMime();
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: pickBitrate(outW, outH, mode === 'compress'),
  });

  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const recorded = new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
  });

  const tileW = outW / GRID_SIZE;
  const tileH = outH / GRID_SIZE;
  const valueOpts = { invertColors, distortion, mode };

  // Progress reporter — wraps the user callback so a throwing callback
  // never breaks processing
  const report = (p) => {
    if (typeof onProgress !== 'function') return;
    try { onProgress(p); } catch { /* swallow — progress is best-effort */ }
  };

  // Sync frame renderer — safe for requestVideoFrameCallback
  function draw() {
    srcCtx.drawImage(video, 0, 0, outW, outH);

    outCtx.clearRect(0, 0, outW, outH);
    if (doPermute) {
      for (let pos = 0; pos < TOTAL_CELLS; pos++) {
        const src = sourceAtToUse[pos];
        const sx = (src % GRID_SIZE) * tileW;
        const sy = Math.floor(src / GRID_SIZE) * tileH;
        const dx = (pos % GRID_SIZE) * tileW;
        const dy = Math.floor(pos / GRID_SIZE) * tileH;
        outCtx.drawImage(srcCanvas, sx, sy, tileW, tileH, dx, dy, tileW, tileH);
      }
    } else {
      outCtx.drawImage(srcCanvas, 0, 0);
    }

    if (doValues) {
      applyValueTransforms(outCtx, outW, outH, valueOpts);
    }

    // Report progress as a percentage of playback position
    if (Number.isFinite(video.duration) && video.duration > 0) {
      report(Math.min(100, (video.currentTime / video.duration) * 100));
    }
  }

  // 4. Play + record
  recorder.start();
  draw(); // First frame before play() resolves

  // Frame loop — must be resolvable from outside (via the ended handler)
  // so completion never depends on a final requestVideoFrameCallback tick
  let resolveFrameLoop;
  const frameLoop = new Promise((resolve) => {
    resolveFrameLoop = resolve;
    if (video.ended) { resolve(); return; }
    const tick = () => {
      if (video.ended) { resolve(); return; }
      draw();
      if (video.requestVideoFrameCallback) {
        video.requestVideoFrameCallback(tick);
      } else {
        requestAnimationFrame(tick);
      }
    };
    if (video.requestVideoFrameCallback) {
      video.requestVideoFrameCallback(tick);
    } else {
      requestAnimationFrame(tick);
    }
  });

  const ended = new Promise((resolve) => {
    video.onended = () => {
      resolve();
      // Ensure frameLoop resolves even if no further frame callbacks fire
      // after the video ends — requestVideoFrameCallback does NOT fire once
      // there are no more frames to decode
      resolveFrameLoop();
    };
  });

  try {
    await video.play();
    await ended;
  } catch (err) {
    recorder.stop();
    stream.getTracks().forEach((t) => t.stop());
    video.src = '';
    throw new Error(`Video playback failed: ${err.message}`);
  }

  await frameLoop;
  await new Promise((r) => setTimeout(r, 60)); // Flush final frame
  report(100);
  recorder.stop();

  const result = await recorded;

  // 5. Cleanup
  stream.getTracks().forEach((t) => t.stop());
  video.pause();
  video.src = '';

  return result;
}

/**
 * Wrap an image blob in a single-frame WebM video.
 * Used when outputFormat = 'video' with an image input.
 *
 * @param {Blob} imageBlob
 * @returns {Promise<Blob>}
 */
export async function stillFrameVideo(imageBlob) {
  const { loadImage } = await import('./helpers.js');
  const img = await loadImage(imageBlob);

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d').drawImage(img, 0, 0);

  const stream = canvas.captureStream(1);
  const mime = pickMime();
  const recorder = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((r) => {
    recorder.onstop = () => r(new Blob(chunks, { type: mime }));
  });

  recorder.start();
  await new Promise((r) => setTimeout(r, 200));
  recorder.stop();
  const blob = await done;
  stream.getTracks().forEach((t) => t.stop());
  return blob;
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

function pickBitrate(w, h, low) {
  const fps = 30;
  const bpp = low ? 0.03 : 0.1;
  return Math.max(500_000, Math.round(w * h * fps * bpp));
}