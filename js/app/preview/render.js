//   js/app/preview/render.js
//   Canvas rendering — apply permutation + value transforms to the
//   cached source (image, video frame, or .cvl keyframe) and paint the
//   result into the preview canvas
//
//   The work canvases (src + dst) are allocated once and reused across
//   frames to avoid GC churn during video playback

import { state } from '@/app/state.js';
import { cropToDivisible, drawCropped, applyPermutation } from '@/media/imageProcessor.js';
import { applyValueTransforms } from '@/core/distortion.js';
import { previewState } from './state.js';

/**
 * Render the cached image into the preview canvas
 *
 * @param {HTMLImageElement} img
 * @param {HTMLCanvasElement} canvas
 * @param {CanvasRenderingContext2D} ctx
 */
export function renderLiveImage(img, canvas, ctx) {
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  if (!w0 || !h0) throw new Error('cached image has zero dimensions');

  const { w, h } = cropToDivisible(w0, h0);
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
  paint(canvas, ctx, dstCanvas, w, h);
}

/**
 * Render the current video frame into the preview canvas
 *
 * @param {HTMLVideoElement} video
 * @param {HTMLCanvasElement} canvas
 * @param {CanvasRenderingContext2D} ctx
 */
export function renderLiveVideo(video, canvas, ctx) {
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
  paint(canvas, ctx, dstCanvas, w, h);
}

/**
 * Render a decoded .cvl keyframe into the preview canvas
 *
 * @param {ImageData} imageData
 * @param {HTMLCanvasElement} canvas
 * @param {CanvasRenderingContext2D} ctx
 */
export function renderLiveCvl(imageData, canvas, ctx) {
  const w0 = imageData.width;
  const h0 = imageData.height;
  if (!w0 || !h0) throw new Error('cached .cvl frame has zero dimensions');

  const { w, h } = cropToDivisible(w0, h0);
  if (w === 0 || h === 0) {
    canvas.width = w0;
    canvas.height = h0;
    ctx.putImageData(imageData, 0, 0);
    showCanvas(canvas);
    return;
  }

  const tmp = document.createElement('canvas');
  tmp.width = w0;
  tmp.height = h0;
  tmp.getContext('2d').putImageData(imageData, 0, 0);

  const { srcCanvas, dstCanvas } = getWorkCanvases(w, h);
  drawCropped(srcCanvas.getContext('2d'), tmp, w, h);
  applyStateToCanvas(srcCanvas, w, h, dstCanvas);
  paint(canvas, ctx, dstCanvas, w, h);
}

/**
 * Copy the destination canvas into the visible preview canvas
 *
 * @param {HTMLCanvasElement} canvas
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLCanvasElement} dstCanvas
 * @param {number} w
 * @param {number} h
 */
function paint(canvas, ctx, dstCanvas, w, h) {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  ctx.drawImage(dstCanvas, 0, 0);
  showCanvas(canvas);
}

/**
 * Lazily allocate (or resize) the reusable work canvases
 *
 * @param {number} w
 * @param {number} h
 * @returns {{srcCanvas: HTMLCanvasElement, dstCanvas: HTMLCanvasElement}}
 */
function getWorkCanvases(w, h) {
  if (!previewState.workSrcCanvas) {
    previewState.workSrcCanvas = document.createElement('canvas');
    previewState.workDstCanvas = document.createElement('canvas');
  }
  if (previewState.workSrcCanvas.width !== w || previewState.workSrcCanvas.height !== h) {
    previewState.workSrcCanvas.width = w;
    previewState.workSrcCanvas.height = h;
    previewState.workDstCanvas.width = w;
    previewState.workDstCanvas.height = h;
  }
  return {
    srcCanvas: previewState.workSrcCanvas,
    dstCanvas: previewState.workDstCanvas,
  };
}

/**
 * Apply the current state (permutation + value transforms) to the source
 * canvas and write the result into the destination canvas
 *
 * @param {HTMLCanvasElement} srcCanvas
 * @param {number} w
 * @param {number} h
 * @param {HTMLCanvasElement} dstCanvas
 * @returns {HTMLCanvasElement}
 */
function applyStateToCanvas(srcCanvas, w, h, dstCanvas) {
  const dstCtx = dstCanvas.getContext('2d');
  const usePermute = state.mode === 'encrypt' || state.mode === 'decrypt';

  if (usePermute) {
    applyPermutation(srcCanvas.getContext('2d'), dstCtx, state.grid, state.mode, w, h);
  } else {
    dstCtx.drawImage(srcCanvas, 0, 0);
  }

  const hasTransform = state.invertColors
    || (state.distortion && state.distortion.type !== 'none');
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
 * Make the canvas visible if it was hidden by CSS
 *
 * @param {HTMLCanvasElement} canvas
 */
function showCanvas(canvas) {
  const computed = getComputedStyle(canvas).display;
  if (computed !== 'none') return;
  canvas.style.setProperty('display', 'block', 'important');
}

/**
 * Hide the canvas via inline style (CSS defaults to display:none)
 *
 * @param {HTMLCanvasElement} canvas
 */
export function hideCanvas(canvas) {
  canvas.style.setProperty('display', 'none', 'important');
}