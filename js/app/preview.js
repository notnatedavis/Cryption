//   js/app/preview.js
//   Preview rendering + example-image loader + video play-on-click
//
//   updatePreview() decodes the file, caches the decoded source, and renders
//   the current state into the preview canvas. When state changes (grid
//   permutation, invert flag, distortion, mode), refreshPreviewFromState()
//   re-runs the preview pipeline against the cached source so the canvas
//   reflects what Process would produce.
//
//   VIDEO PLAYBACK
//   --------------
//   When the cached source is a video, clicking the preview canvas toggles
//   play / pause. While playing, a requestVideoFrameCallback (or rAF
//   fallback) loop re-renders the canvas each frame through the state
//   pipeline. Clicking a paused / ended video starts playback (restarting
//   from 0 if ended). Loading a new file stops any in-flight playback.
//
//   The preview pipeline mirrors what Process does:
//     - permutation: applied in encrypt / decrypt modes (skipped otherwise)
//     - invertColors + distortion: applied whenever set
//   Image dimensions are cropped to GRID_SIZE-divisible bounds (matching
//   processImage), so the preview is dimensionally consistent with the
//   eventual output.
//
//   loadExampleImage() fetches the bundled example, dispatches a synthetic
//   change on the file input so the normal FileHandler path picks it up.
//
//   VISIBILITY
//   ----------
//   The preview canvas is revealed via `showCanvas()` after a successful
//   draw and hidden via `hideCanvas()` when the current file has no
//   previewable content. Both use `setProperty(..., 'important')` so the
//   override wins against any stylesheet rule that keeps the canvas hidden
//   by default (e.g. a legacy `#preview-canvas { display: none; }` rule).

import { els } from '@/ui/elements.js';
import { state } from '@/app/state.js';
import { loadImage, loadVideo, seekVideo } from '@/media/helpers.js';
import { cropToDivisible, drawCropped, applyPermutation } from '@/media/imageProcessor.js';
import { applyValueTransforms } from '@/core/distortion.js';

const EXAMPLE_PATH = `${import.meta.env.BASE_URL}assets/Example1.jpg`;

// Cached decoded source for live re-rendering when state changes.
let cachedSource   = null;  // HTMLImageElement | HTMLVideoElement | null
let cachedFileType = null;  // 'image' | 'video' | null

// Persistent working canvases — reused across frames to avoid per-frame
// allocation during video playback
let workSrcCanvas = null;
let workDstCanvas = null;

// Video playback state
let isPlaying   = false;
let cancelFrame = null;     // () => void — cancels the in-flight frame loop
let clickBound  = false;

/**
 * Wire the preview click handler. Call once at boot after `els` is
 * populated. Idempotent — safe to call more than once
 */
export function initPreview() {
  if (clickBound) return;
  const canvas = els.previewCanvas;
  if (!canvas) return;
  clickBound = true;
  canvas.addEventListener('click', onPreviewClick);
}

/**
 * Stop any in-flight video playback and cancel the frame loop. Called
 * before loading a new file so stale loops never touch a swapped-out
 * source
 */
function stopPlayback() {
  if (cancelFrame) {
    try { cancelFrame(); } catch { /* ignore */ }
    cancelFrame = null;
  }
  if (cachedSource && cachedFileType === 'video') {
    try { cachedSource.pause(); } catch { /* ignore */ }
  }
  isPlaying = false;
}

/**
 * Toggle play / pause on the cached video when the preview is clicked
 */
function onPreviewClick() {
  if (cachedFileType !== 'video' || !cachedSource) return;
  const video = cachedSource;

  if (video.paused || video.ended) {
    if (video.ended) video.currentTime = 0;
    video.play().then(() => {
      startPlayLoop();
    }).catch((err) => {
      console.error('[preview] video play failed:', err);
      isPlaying = false;
    });
  } else {
    stopPlayback();
  }
}

/**
 * Drive per-frame re-rendering while the video plays. Uses
 * requestVideoFrameCallback when available (fires once per decoded
 * frame), falling back to requestAnimationFrame
 */
function startPlayLoop() {
  if (isPlaying) return; // guard against double-start (e.g. fast double-click)
  isPlaying = true;

  const tick = () => {
    if (!isPlaying || !cachedSource || cachedFileType !== 'video') return;
    const video = cachedSource;

    if (video.ended || video.paused) {
      isPlaying = false;
      cancelFrame = null;
      return;
    }

    try {
      renderLiveVideo(video, els.previewCanvas, els.previewCanvas.getContext('2d'));
    } catch (err) {
      console.error('[preview] playback frame render failed:', err);
      isPlaying = false;
      cancelFrame = null;
      return;
    }

    if (video.requestVideoFrameCallback) {
      const id = video.requestVideoFrameCallback(tick);
      cancelFrame = () => {
        try { video.cancelVideoFrameCallback?.(id); } catch { /* ignore */ }
      };
    } else {
      const id = requestAnimationFrame(tick);
      cancelFrame = () => cancelAnimationFrame(id);
    }
  };

  tick();
}

/**
 * Load the bundled example image as if the user had picked it.
 * Silent on failure — the example is optional
 */
export async function loadExampleImage() {
  if (!els.fileInput) return;
  try {
    const res = await fetch(EXAMPLE_PATH);
    if (!res.ok) return;
    const blob = await res.blob();
    if (!blob.size) return;
    const file = new File([blob], 'Example1.jpg', {
      type: blob.type || 'image/jpeg',
    });
    const dt = new DataTransfer();
    dt.items.add(file);
    els.fileInput.files = dt.files;
    els.fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  } catch {
    /* example is non-essential — swallow */
  }
}

/**
 * Load the current file, cache the decoded source, and render the current
 * state into the preview canvas. Stops any in-flight video playback first
 *
 * @param {File} file
 * @param {string} fileType
 */
export async function updatePreview(file, fileType) {
  if (!fileType) return;

  const canvas = els.previewCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Stop any playback from the previous file before swapping the source
  stopPlayback();

  try {
    if (fileType === 'image') {
      cachedSource = await loadImage(file);
      cachedFileType = 'image';
      canvas.style.cursor = '';
      refreshPreviewFromState();
      return;
    }

    if (fileType === 'video') {
      const video = await loadVideo(file);
      await seekVideo(video, 0);
      cachedSource = video;
      cachedFileType = 'video';
      // Clickable surface hint — see onPreviewClick
      canvas.style.cursor = 'pointer';
      refreshPreviewFromState();
      return;
    }

    // audio / text — no canvas preview
    cachedSource = null;
    cachedFileType = null;
    canvas.style.cursor = '';
    canvas.width = 0;
    canvas.height = 0;
    hideCanvas(canvas);
  } catch (err) {
    console.error('[preview] updatePreview failed:', err);
  }
}

/**
 * Re-render the preview canvas using the current state (grid permutation,
 * invert flag, distortion, mode). Called by updatePreview on file load and
 * by control modules whenever a state field that affects the visual changes
 *
 * Safe to call at any time — early-returns when no source is cached
 */
export function refreshPreviewFromState() {
  if (!cachedSource || !cachedFileType) return;

  const canvas = els.previewCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  try {
    if (cachedFileType === 'image') {
      renderLiveImage(cachedSource, canvas, ctx);
    } else {
      renderLiveVideo(cachedSource, canvas, ctx);
    }
  } catch (err) {
    console.error('[preview] refreshPreviewFromState failed:', err);
  }
}

/**
 * Render a cached image through the state pipeline and blit to the preview
 * canvas
 *
 * @param {HTMLImageElement} img
 * @param {HTMLCanvasElement} canvas
 * @param {CanvasRenderingContext2D} ctx
 */
function renderLiveImage(img, canvas, ctx) {
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  if (!w0 || !h0) throw new Error('cached image has zero dimensions');

  const { w, h } = cropToDivisible(w0, h0);

  // Images smaller than GRID_SIZE — fall back to raw draw. Process would
  // reject these anyway; preview should degrade gracefully
  if (w === 0 || h === 0) {
    canvas.width = w0;
    canvas.height = h0;
    ctx.drawImage(img, 0, 0);
    showCanvas(canvas);
    return;
  }

  const { srcCanvas, dstCanvas } = getWorkCanvases(w, h);
  drawCropped(srcCanvas.getContext('2d'), img, w, h);
  applyStateToCanvas(srcCanvas, w, h, dstCanvas);

  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  ctx.drawImage(dstCanvas, 0, 0);

  showCanvas(canvas);
}

/**
 * Render a cached video's current frame through the state pipeline.
 * During playback this runs once per decoded frame
 *
 * @param {HTMLVideoElement} video
 * @param {HTMLCanvasElement} canvas
 * @param {CanvasRenderingContext2D} ctx
 */
function renderLiveVideo(video, canvas, ctx) {
  const w0 = video.videoWidth;
  const h0 = video.videoHeight;
  if (!w0 || !h0) throw new Error('cached video has zero dimensions');

  const { w, h } = cropToDivisible(w0, h0);

  if (w === 0 || h === 0) {
    canvas.width = w0;
    canvas.height = h0;
    ctx.drawImage(video, 0, 0);
    showCanvas(canvas);
    return;
  }

  const { srcCanvas, dstCanvas } = getWorkCanvases(w, h);
  drawCropped(srcCanvas.getContext('2d'), video, w, h);
  applyStateToCanvas(srcCanvas, w, h, dstCanvas);

  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  ctx.drawImage(dstCanvas, 0, 0);

  showCanvas(canvas);
}

/**
 * Lazily create / resize the persistent working canvases used by the
 * preview pipeline. Reusing them across frames avoids per-frame canvas
 * allocation during video playback
 *
 * @param {number} w
 * @param {number} h
 * @returns {{srcCanvas: HTMLCanvasElement, dstCanvas: HTMLCanvasElement}}
 */
function getWorkCanvases(w, h) {
  if (!workSrcCanvas) {
    workSrcCanvas = document.createElement('canvas');
    workDstCanvas = document.createElement('canvas');
  }
  if (workSrcCanvas.width !== w || workSrcCanvas.height !== h) {
    workSrcCanvas.width = w;
    workSrcCanvas.height = h;
    workDstCanvas.width = w;
    workDstCanvas.height = h;
  }
  return { srcCanvas: workSrcCanvas, dstCanvas: workDstCanvas };
}

/**
 * Apply the current state (permutation + invert + distortion) to a source
 * canvas and write the result into `dstCanvas`
 *
 * @param {HTMLCanvasElement} srcCanvas
 * @param {number} w
 * @param {number} h
 * @param {HTMLCanvasElement} dstCanvas
 * @returns {HTMLCanvasElement}  dstCanvas, for chaining
 */
function applyStateToCanvas(srcCanvas, w, h, dstCanvas) {
  const dstCtx = dstCanvas.getContext('2d');

  const usePermute = state.mode === 'encrypt' || state.mode === 'decrypt';

  if (usePermute) {
    applyPermutation(srcCanvas.getContext('2d'), dstCtx, state.grid, state.mode, w, h);
  } else {
    dstCtx.drawImage(srcCanvas, 0, 0);
  }

  const hasTransform = state.invertColors ||
    (state.distortion && state.distortion.type !== 'none');
  if (hasTransform) {
    applyValueTransforms(dstCtx, w, h, {
      invertColors: state.invertColors,
      distortion: state.distortion,
      mode: state.mode === 'decrypt' ? 'decrypt' : 'encrypt',
    });
  }

  return dstCanvas;
}

/**
 * Reveal the preview canvas. Uses `important` so we override any stylesheet
 * rule that keeps the canvas hidden by default. No-op if already visible
 *
 * @param {HTMLCanvasElement} canvas
 */
function showCanvas(canvas) {
  const computed = getComputedStyle(canvas).display;
  if (computed !== 'none') return;
  canvas.style.setProperty('display', 'block', 'important');
}

/**
 * Hide the preview canvas (used when the current file has no previewable
 * content — audio or text)
 *
 * @param {HTMLCanvasElement} canvas
 */
function hideCanvas(canvas) {
  canvas.style.setProperty('display', 'none', 'important');
}