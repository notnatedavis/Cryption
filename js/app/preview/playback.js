//   js/app/preview/playback.js
//   Video playback loop — requestVideoFrameCallback (or requestAnimationFrame
//   fallback) drives per-frame rendering into the preview canvas

import { els } from '@/ui/elements.js';
import { logError } from '@/app/log.js';
import { previewState } from './state.js';
import { renderLiveVideo } from './render.js';

/**
 * Stop playback — cancel the frame loop and pause the cached video
 */
export function stopPlayback() {
  if (previewState.cancelFrame) {
    try { previewState.cancelFrame(); } catch { /* ignore */ }
    previewState.cancelFrame = null;
  }
  if (previewState.cachedSource && previewState.cachedFileType === 'video') {
    try { previewState.cachedSource.pause(); } catch { /* ignore */ }
  }
  previewState.isPlaying = false;
}

/**
 * Toggle playback when the preview canvas is clicked
 */
export function onPreviewClick() {
  if (previewState.cachedFileType !== 'video' || !previewState.cachedSource) return;
  const video = previewState.cachedSource;

  if (video.paused || video.ended) {
    if (video.ended) video.currentTime = 0;
    video.play().then(() => {
      startPlayLoop();
    }).catch((err) => {
      logError('preview', 'video play failed', err);
      previewState.isPlaying = false;
    });
  } else {
    stopPlayback();
  }
}

/**
 * Start the per-frame rendering loop. Stops when the video ends or is
 * paused
 */
function startPlayLoop() {
  if (previewState.isPlaying) return;
  previewState.isPlaying = true;

  const tick = () => {
    if (!previewState.isPlaying || !previewState.cachedSource
        || previewState.cachedFileType !== 'video') return;

    const video = previewState.cachedSource;

    if (video.ended || video.paused) {
      previewState.isPlaying = false;
      previewState.cancelFrame = null;
      return;
    }

    try {
      renderLiveVideo(video, els.previewCanvas, els.previewCanvas.getContext('2d'));
    } catch (err) {
      logError('preview', 'playback frame render failed', err);
      previewState.isPlaying = false;
      previewState.cancelFrame = null;
      return;
    }

    if (video.requestVideoFrameCallback) {
      const id = video.requestVideoFrameCallback(tick);
      previewState.cancelFrame = () => {
        try { video.cancelVideoFrameCallback?.(id); } catch { /* ignore */ }
      };
    } else {
      const id = requestAnimationFrame(tick);
      previewState.cancelFrame = () => cancelAnimationFrame(id);
    }
  };

  tick();
}