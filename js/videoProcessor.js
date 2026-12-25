//   js/videoProcessor.js
//   Spatial permutation applied to every frame of a video via canvas +
//   MediaRecorder
//
// Pipeline per frame :
//   1. drawCropped(video) → srcCanvas
//   2. applyPermutation → dstCanvas
//   3. optionally invertCanvas → dstCanvas
//
//   The destination canvas is captured via `captureStream(30)` and piped
//   through MediaRecorder to a WebM blob
//
//   Framerate is driven by requestAnimationFrame so it follows the display
//   refresh; the video's own timing drives the output duration. A 250ms tail
//   delay after `video.ended` flushes the final encoded frames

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
 * @param {number[]} sourceAt  Grid state (sourceAt[position] = source tile).
 * @param {'encrypt'|'decrypt'} mode
 * @param {(progress: number) => void} [onProgress]  0..1 progress callback.
 * @param {boolean} [invertColors=false]
 * @returns {Promise<{blob: Blob, width: number, height: number}>}
 */
export async function processVideo(
  file,
  sourceAt,
  mode,
  onProgress,
  invertColors = false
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

  // --- 2. Crop to divisible-by-GRID_SIZE bounds (top-left anchored) ---
  const { w, h } = cropToDivisible(video.videoWidth, video.videoHeight);
  if (w === 0 || h === 0) throw new Error('Video too small to process');

  // --- 3. Set up source + destination canvases ---
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext('2d');

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = w;
  dstCanvas.height = h;
  const dstCtx = dstCanvas.getContext('2d');

  // --- 4. Pick a MIME type supported by this browser ---
  const mimes = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = mimes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

  // --- 5. Start recording the destination canvas ---
  const stream = dstCanvas.captureStream(30);
  const recorder = new MediaRecorder(
    stream,
    mimeType ? { mimeType } : undefined
  );

  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };

  const recordingDone = new Promise((res) => {
    recorder.onstop = res;
  });

  recorder.start();

  const duration = video.duration || 1;

  // --- 6. Playback + per-frame processing ---
  await video.play();

  return new Promise((resolve, reject) => {
    /**
     * Draw one processed frame and schedule the next
     * Stops naturally when the source video ends
     */
    const drawFrame = () => {
      if (video.ended) {
        // Allow the encoder a short tail to flush the final frames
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
        // Crop each frame to the divisible-by-GRID_SIZE bounds before
        // permutation — same geometry as processImage
        drawCropped(srcCtx, video, w, h);
        applyPermutation(srcCtx, dstCtx, sourceAt, mode, w, h);
        if (invertColors) invertCanvas(dstCtx, w, h);

        if (onProgress) onProgress(Math.min(1, video.currentTime / duration));
      } catch (_) {
        // Skip bad frame (e.g. transient decode errors)
      }

      requestAnimationFrame(drawFrame);
    };

    video.onerror = () => reject(new Error('Video playback error'));
    requestAnimationFrame(drawFrame);
  });
}