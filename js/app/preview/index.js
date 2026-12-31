//   js/app/preview/index.js
//   Preview pipeline — public API.
//
//   - initPreview()        bind the canvas click handler once
//   - clearPreview()       reset state (called by remove-file button)
//   - loadExampleImage()   fetch the bundled example and feed it through
//                          the file input's change handler
//   - updatePreview()      load a new file into the preview
//   - refreshPreviewFromState()  re-render the current source after
//                                state mutations (grid, distortion, …)
//
//   NotReadableError handling
//   -------------------------
//   A browser cannot keep a very large File (≥ ~4 GB, empirically ~13 GB)
//   readable under memory pressure — every Blob.slice() throws
//   NotReadableError. When that happens the user is guided to split the
//   file into ≤ 1 GB parts and select them together (see
//   js/core/compositeBlob.js)

import { els, showError } from '@/ui/elements.js';
import { loadImage, loadVideo, seekVideo } from '@/media/helpers.js';
import { isLosslessVideo, decodeLosslessVideo } from '@/core/losslessVideo.js';
import { logError } from '@/app/log.js';
import { previewState } from './state.js';
import {
  renderLiveImage,
  renderLiveVideo,
  renderLiveCvl,
  hideCanvas,
} from './render.js';
import { stopPlayback, onPreviewClick } from './playback.js';

const EXAMPLE_PATH = `${import.meta.env.BASE_URL}assets/Example1.jpg`;

/**
 * Bind the preview canvas click handler. Idempotent — safe to call
 * multiple times
 */
export function initPreview() {
  if (previewState.clickBound) return;
  const canvas = els.previewCanvas;
  if (!canvas) return;
  previewState.clickBound = true;
  canvas.addEventListener('click', onPreviewClick);
}

/**
 * Reset the preview to a clean state — called when the file is removed.
 * Stops playback, drops cached source, hides the canvas
 */
export function clearPreview() {
  stopPlayback();
  previewState.cachedSource = null;
  previewState.cachedFileType = null;
  const canvas = els.previewCanvas;
  if (!canvas) return;
  canvas.style.cursor = '';
  canvas.width = 0;
  canvas.height = 0;
  hideCanvas(canvas);
}

/**
 * Load the bundled example image and dispatch it through the file input's
 * change handler so the rest of the pipeline runs as if the user had
 * selected it. Non-essential — silent on failure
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
  } catch { /* example is non-essential */ }
}

/**
 * Load a file into the preview cache and render it
 *
 * @param {File} file
 * @param {'image'|'video'|'text'|'audio'|null} fileType
 */
export async function updatePreview(file, fileType) {
  if (!fileType) return;

  const canvas = els.previewCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  stopPlayback();

  try {
    if (fileType === 'image') {
      previewState.cachedSource = await loadImage(file);
      previewState.cachedFileType = 'image';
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
          previewState.cachedSource = null;
          previewState.cachedFileType = null;
          canvas.width = 0;
          canvas.height = 0;
          hideCanvas(canvas);
          return;
        }
        previewState.cachedSource = firstFrame;
        previewState.cachedFileType = 'cvl';
        canvas.style.cursor = '';
        refreshPreviewFromState();
        return;
      }

      const video = await loadVideo(file);
      await seekVideo(video, 0);
      previewState.cachedSource = video;
      previewState.cachedFileType = 'video';
      canvas.style.cursor = 'pointer';
      refreshPreviewFromState();
      return;
    }

    previewState.cachedSource = null;
    previewState.cachedFileType = null;
    canvas.style.cursor = '';
    canvas.width = 0;
    canvas.height = 0;
    hideCanvas(canvas);
  } catch (err) {
    logError('preview', 'updatePreview failed', err);

    if (err && err.name === 'NotReadableError') {
      showError(
        'This file is too large for the browser to read reliably. '
        + 'Split it into ≤ 1 GB parts and select all parts together — '
        + 'they will be processed as one archive.',
      );
    }
  }
}

/**
 * Re-render the cached source after a state mutation (grid, distortion,
 * invert, mode). No-op when nothing is cached
 */
export function refreshPreviewFromState() {
  if (!previewState.cachedSource || !previewState.cachedFileType) return;

  const canvas = els.previewCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  try {
    if (previewState.cachedFileType === 'image') {
      renderLiveImage(previewState.cachedSource, canvas, ctx);
    } else if (previewState.cachedFileType === 'cvl') {
      renderLiveCvl(previewState.cachedSource, canvas, ctx);
    } else {
      renderLiveVideo(previewState.cachedSource, canvas, ctx);
    }
  } catch (err) {
    logError('preview', 'refreshPreviewFromState failed', err);
  }
}