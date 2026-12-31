//   js/app/preview.js
//   Preview rendering + example-image loader + video play-on-click
//
//   clearPreview() resets the preview pipeline to a clean state — used by
//   the remove-file button. Stops any playback, drops the cached source,
//   clears the canvas, and hides it.
//
//   NotReadableError handling
//   -------------------------
//   A browser cannot keep a very large File (≥ ~4 GB, empirically ~13 GB)
//   readable under memory pressure — every Blob.slice() throws
//   NotReadableError. When that happens the user is guided to split the
//   file into ≤ 1 GB parts and select them together (see
//   js/core/compositeBlob.js). The same guidance lives in the pipeline
//   error path.

import { els, showError } from '@/ui/elements.js';
import { state } from '@/app/state.js';
import { loadImage, loadVideo, seekVideo } from '@/media/helpers.js';
import { cropToDivisible, drawCropped, applyPermutation } from '@/media/imageProcessor.js';
import { applyValueTransforms } from '@/core/distortion.js';
import { isLosslessVideo, decodeLosslessVideo } from '@/core/losslessVideo.js';

const EXAMPLE_PATH = `${import.meta.env.BASE_URL}assets/Example1.jpg`;

let cachedSource   = null;
let cachedFileType = null;

let workSrcCanvas = null;
let workDstCanvas = null;

let isPlaying   = false;
let cancelFrame = null;
let clickBound  = false;

export function initPreview() {
  if (clickBound) return;
  const canvas = els.previewCanvas;
  if (!canvas) return;
  clickBound = true;
  canvas.addEventListener('click', onPreviewClick);
}

/**
 * Reset the preview to a clean state — called when the file is removed.
 * Stops playback, drops cached source, hides the canvas.
 */
export function clearPreview() {
  stopPlayback();
  cachedSource = null;
  cachedFileType = null;
  const canvas = els.previewCanvas;
  if (!canvas) return;
  canvas.style.cursor = '';
  canvas.width = 0;
  canvas.height = 0;
  hideCanvas(canvas);
}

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

function startPlayLoop() {
  if (isPlaying) return;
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
  } catch { /* example is non-essential */ }
}

export async function updatePreview(file, fileType) {
  if (!fileType) return;

  const canvas = els.previewCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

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
      if (isLosslessVideo(file.name || '')) {
        let firstFrame = null;
        for await (const { imageData } of decodeLosslessVideo(file)) {
          firstFrame = imageData;
          break;
        }
        if (!firstFrame) {
          cachedSource = null;
          cachedFileType = null;
          canvas.width = 0;
          canvas.height = 0;
          hideCanvas(canvas);
          return;
        }
        cachedSource = firstFrame;
        cachedFileType = 'cvl';
        canvas.style.cursor = '';
        refreshPreviewFromState();
        return;
      }

      const video = await loadVideo(file);
      await seekVideo(video, 0);
      cachedSource = video;
      cachedFileType = 'video';
      canvas.style.cursor = 'pointer';
      refreshPreviewFromState();
      return;
    }

    cachedSource = null;
    cachedFileType = null;
    canvas.style.cursor = '';
    canvas.width = 0;
    canvas.height = 0;
    hideCanvas(canvas);
  } catch (err) {
    console.error('[preview] updatePreview failed:', err);

    // Surface actionable guidance for the large-file failure mode.
    // The browser cannot keep a 13 GB File readable — the user needs to
    // split the archive into ≤ 1 GB parts and select them together.
    if (err && err.name === 'NotReadableError') {
      showError(
        'This file is too large for the browser to read reliably. '
        + 'Split it into ≤ 1 GB parts and select all parts together — '
        + 'they will be processed as one archive.',
      );
    }
  }
}

export function refreshPreviewFromState() {
  if (!cachedSource || !cachedFileType) return;

  const canvas = els.previewCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  try {
    if (cachedFileType === 'image') {
      renderLiveImage(cachedSource, canvas, ctx);
    } else if (cachedFileType === 'cvl') {
      renderLiveCvl(cachedSource, canvas, ctx);
    } else {
      renderLiveVideo(cachedSource, canvas, ctx);
    }
  } catch (err) {
    console.error('[preview] refreshPreviewFromState failed:', err);
  }
}

function renderLiveImage(img, canvas, ctx) {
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

  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  ctx.drawImage(dstCanvas, 0, 0);

  showCanvas(canvas);
}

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

function renderLiveCvl(imageData, canvas, ctx) {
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

  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  ctx.drawImage(dstCanvas, 0, 0);

  showCanvas(canvas);
}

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

function showCanvas(canvas) {
  const computed = getComputedStyle(canvas).display;
  if (computed !== 'none') return;
  canvas.style.setProperty('display', 'block', 'important');
}

function hideCanvas(canvas) {
  canvas.style.setProperty('display', 'none', 'important');
}