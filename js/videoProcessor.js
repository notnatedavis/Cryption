//   js/videoProcessor.js
//   (header comment unchanged)

import {
  cropToDivisible,
  applyPermutation,
  invertCanvas,
  drawCropped,
} from './imageProcessor.js';

/**
 * Process an entire video file
 *
 * @param {File} file
 * @param {number[]} sourceAt
 * @param {'encrypt'|'decrypt'} mode
 * @param {(progress: number) => void} [onProgress]
 * @param {boolean} [invertColors=false]
 * @param {object} [opts]
 * @param {number}   [opts.videoBitsPerSecond]  Cap the MediaRecorder bitrate.
 * @param {number}   [opts.maxDuration]         Throw if the clip exceeds this many seconds.
 * @param {boolean}  [opts.skipPermutation]     Draw straight through (compress mode).
 * @param {boolean}  [opts.noCrop]              Don't crop to GRID_SIZE multiples.
 * @returns {Promise<{blob: Blob, width: number, height: number}>}
 */
export async function processVideo(
  file,
  sourceAt,
  mode,
  onProgress,
  invertColors = false,
  opts = {}
) {
  // --- 1. Load video metadata ---
  const video = document.createElement('video');
  video.src = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise((resolve, reject) => {
    video.onloadedmetadata = resolve;
    video.onerror = () => reject(new Error('Failed to load video'));
  });

  // --- 1b. Duration guard (audio-transport safety) ---
  if (opts.maxDuration && video.duration && video.duration > opts.maxDuration) {
    throw new Error(
      `Video is ${video.duration.toFixed(1)}s — audio transport supports ≤ ${opts.maxDuration}s clips.`
    );
  }

  // --- 2. Crop (or not) ---
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  const { w, h } = opts.noCrop ? { w: srcW, h: srcH } : cropToDivisible(srcW, srcH);
  if (w === 0 || h === 0) throw new Error('Video too small to process');

  // --- 3. Canvases ---
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext('2d');

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = w;
  dstCanvas.height = h;
  const dstCtx = dstCanvas.getContext('2d');

  // --- 4. MIME type selection ---
  const mimes = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = mimes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

  // --- 5. Recorder ---
  const stream = dstCanvas.captureStream(30);
  const recorderOpts = mimeType ? { mimeType } : {};
  if (opts.videoBitsPerSecond) recorderOpts.videoBitsPerSecond = opts.videoBitsPerSecond;
  const recorder = new MediaRecorder(stream, recorderOpts);

  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };
  const recordingDone = new Promise((res) => { recorder.onstop = res; });
  recorder.start();

  const duration = video.duration || 1;
  await video.play();

  return new Promise((resolve, reject) => {
    const drawFrame = () => {
      if (video.ended) {
        setTimeout(() => {
          recorder.stop();
          recordingDone.then(() => {
            const blob = new Blob(chunks, { type: 'video/webm' });
            resolve({ blob, width: w, height: h });
          });
        }, 250);
        return;
      }

      try {
        if (opts.noCrop) {
          srcCtx.drawImage(video, 0, 0, w, h);
        } else {
          drawCropped(srcCtx, video, w, h);
        }

        if (opts.skipPermutation) {
          // Compress mode: straight copy, no tile rearrangement
          dstCtx.drawImage(srcCanvas, 0, 0, w, h);
        } else {
          applyPermutation(srcCtx, dstCtx, sourceAt, mode, w, h);
        }

        if (invertColors) invertCanvas(dstCtx, w, h);
        if (onProgress) onProgress(Math.min(1, video.currentTime / duration));
      } catch (_) { /* skip bad frame */ }

      requestAnimationFrame(drawFrame);
    };

    video.onerror = () => reject(new Error('Video playback error'));
    requestAnimationFrame(drawFrame);
  });
}