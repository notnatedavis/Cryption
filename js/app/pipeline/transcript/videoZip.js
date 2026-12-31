//   js/app/pipeline/transcript/videoZip.js
//   Video → ZIP of per-frame .txt files

import { ZipWriter64 } from '@/core/zipWriter.js';
import { decodeLosslessVideo, isLosslessVideo } from '@/core/losslessVideo.js';
import { loadVideo, seekVideo } from '@/media/helpers.js';
import { canvasToTranscript } from '@/media/transcript.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';
import { logDebug } from '@/app/log.js';
import { state } from '@/app/state.js';
import { DEFAULT_TRANSCRIPT_FPS } from './shared.js';

/**
 * Convert a video file to a ZIP of per-frame .txt files
 *
 * @param {File} file
 * @returns {Promise<Blob>}
 */
export async function videoToTranscriptZip(file) {
  const fps = state.fps || DEFAULT_TRANSCRIPT_FPS;
  logDebug('transcript', 'video → zip started', { name: file.name, fps });

  showProgress(0);
  try {
    const zip = new ZipWriter64();
    const encoder = new TextEncoder();
    let i = 0;

    for await (const imageData of extractVideoFrames(file, fps, updateProgress)) {
      const canvas = document.createElement('canvas');
      canvas.width = imageData.width;
      canvas.height = imageData.height;
      canvas.getContext('2d').putImageData(imageData, 0, 0);

      const text = canvasToTranscript(canvas, fps);
      await zip.addEntry(
        `frame_${String(i).padStart(4, '0')}.txt`,
        encoder.encode(text),
        { compress: true },
      );
      i++;
    }

    const blob = await zip.finish();
    logDebug('transcript', 'video → zip complete', { frames: i });
    return blob;
  } finally {
    hideProgress();
  }
}

/**
 * Yield frames from any supported video source as ImageData, reporting
 * 0–100 progress via `report` (optional)
 *
 * The .cvl branch is a defensive fallback — direct .cvl uploads are
 * routed by outputFormat at the top of runTranscript(), so this branch
 * is not reached for .cvl input. Retained for future folder/zip paths
 *
 * @param {Blob} blob
 * @param {number} fps
 * @param {(percent: number) => void} [report]
 * @returns {AsyncGenerator<ImageData>}
 */
async function* extractVideoFrames(blob, fps, report) {
  if (isLosslessVideo(blob.name || '')) {
    for await (const { imageData, index, total } of decodeLosslessVideo(blob)) {
      if (report && total > 0) {
        report(((index + 1) / total) * 100);
      }
      yield imageData;
    }
    return;
  }

  const video = await loadVideo(blob);
  try {
    await seekVideo(video, 0);
    const interval = 1 / fps;
    const duration = video.duration;
    const totalFrames = Math.max(1, Math.ceil(duration * fps));
    let frameIdx = 0;

    for (let t = 0; t <= duration + 1e-6; t += interval) {
      await seekVideo(video, Math.min(t, duration));
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0);
      yield ctx.getImageData(0, 0, canvas.width, canvas.height);

      frameIdx++;
      if (report) report(Math.min(100, (frameIdx / totalFrames) * 100));
    }
  } finally {
    video.src = '';
  }
}