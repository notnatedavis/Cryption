//   js/app/pipeline/transcript/index.js
//   Transcript pipeline — routes based on input type :
//     image     → .txt   (canvasToTranscript)
//     .txt      → image  (transcriptToCanvas → PNG)
//     video     → .zip   (per-frame .txt files, streamed + compressed)
//     folder    → .cvl → .webm  (lossless intermediate + playable result)
//     .cvl      → Text  (ZIP of per-frame .txt) / Video (.webm) / Audio (.wav)
//
//   .cvl routing honours the user's Output selection (state.outputFormat):
//     Text  → ZIP64 of frame_NNNN.txt files
//     Video → playable .webm
//     Audio → FSK-modulated .wav
//   Image selection errors — .cvl is a video container and single-image
//   extraction is not meaningful in Transcript.

import { state } from '@/app/state.js';
import { els } from '@/ui/elements.js';
import { isLosslessVideo, encodeLosslessVideo } from '@/core/losslessVideo.js';
import { cvlToWebm } from '@/media/videoProcessor.js';
import { transcriptToCanvas, parseTranscriptFps } from '@/media/transcript.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';
import { logDebug } from '@/app/log.js';
import { DEFAULT_TRANSCRIPT_FPS, makeName } from './shared.js';
import { imageToTranscript, textToImage } from './imageText.js';
import { videoToTranscriptZip } from './videoZip.js';
import { cvlToTranscriptZip } from './cvlZip.js';
import { cvlToWav, cvlFileToWebm } from './cvlMedia.js';

/**
 * Run the transcript pipeline for the current file. Sets state.result and
 * updates the download button accordingly.
 *
 * @returns {Promise<void>}
 */
export async function runTranscript() {
  if (isLosslessVideo(state.file?.name || '')) {
    state.result = await routeCvlTranscript();
  } else if (state.fileType === 'image') {
    state.result = {
      blob: await imageToTranscript(state.file),
      filename: makeName('txt'),
    };
  } else if (state.fileType === 'text') {
    state.result = {
      blob: await textToImage(state.file),
      filename: makeName('png'),
    };
  } else if (state.fileType === 'video') {
    state.result = {
      blob: await videoToTranscriptZip(state.file),
      filename: makeName('zip'),
    };
  } else {
    throw new Error(
      `Transcript mode requires image, .txt, video, or .cvl input (got ${state.fileType})`,
    );
  }
  // Streamed outputs set { saved: true } and leave download disabled —
  // the result already lives on disk via the FS Access picker.
  els.downloadBtn.disabled = !!state.result?.saved;
}

/**
 * Route .cvl input in Transcript mode by the user's Output selection.
 *
 * @returns {Promise<{blob: Blob, filename: string}|{saved: true, filename: null}>}
 */
async function routeCvlTranscript() {
  if (state.outputFormat === 'text') {
    const result = await cvlToTranscriptZip(state.file);
    if (result === null) {
      // Output was streamed to disk (multi-part ZIPs or streamed single
      // ZIP) — nothing to download.
      return { saved: true, filename: null };
    }
    return { blob: result, filename: makeName('zip') };
  }
  if (state.outputFormat === 'video') {
    return {
      blob: await cvlFileToWebm(state.file),
      filename: makeName('webm'),
    };
  }
  if (state.outputFormat === 'audio') {
    return {
      blob: await cvlToWav(state.file),
      filename: makeName('wav'),
    };
  }
  throw new Error(
    `.cvl in Transcript mode supports Text (ZIP of frame .txt), Video (.webm), `
    + `or Audio (.wav) output — got output "${state.outputFormat}"`,
  );
}

/**
 * Convert a folder of .txt frame files into a .webm video.
 * Called from the transcript folder input handler (bypasses Process).
 *
 * Pipeline: .txt frames → .cvl (lossless) → .webm (playable).
 * Progress bar spans the full flow (0–50% .cvl encode, 50–100% .webm encode).
 *
 * @param {File[]} files
 * @returns {Promise<void>}
 */
export async function runFolderToVideo(files) {
  if (!files.length) return;

  files.sort((a, b) =>
    (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name),
  );

  logDebug('transcript', 'folder → webm started', { files: files.length });

  let firstCanvas;
  let fps = DEFAULT_TRANSCRIPT_FPS;
  try {
    const text = await files[0].text();
    fps = parseTranscriptFps(text);
    firstCanvas = transcriptToCanvas(text);
  } catch (err) {
    throw new Error(`Failed to parse first transcript frame: ${err.message}`);
  }

  const width = firstCanvas.width;
  const height = firstCanvas.height;

  showProgress(0);
  try {
    // ── Step 1: .txt frames → .cvl (lossless) ─────────────────────────────
    const cvlFrames = (async function* () {
      yield firstCanvas.getContext('2d').getImageData(0, 0, width, height);

      for (let i = 1; i < files.length; i++) {
        try {
          const text = await files[i].text();
          const canvas = transcriptToCanvas(text);
          if (canvas.width !== width || canvas.height !== height) continue;
          yield canvas.getContext('2d').getImageData(0, 0, width, height);
        } catch { /* skip malformed frames */ }
      }
    })();

    logDebug('transcript', 'encoding .cvl (lossless)');
    const cvlBlob = await encodeLosslessVideo(cvlFrames, {
      width, height, fps,
      totalFrames: files.length,
      onProgress: (p) => updateProgress(p * 0.5),   // 0–50%
    });
    logDebug('transcript', 'cvl encoded', { bytes: cvlBlob.size });

    // ── Step 2: .cvl → .webm (playable, lossy) ────────────────────────────
    logDebug('transcript', 'converting .cvl → .webm');
    const webmBlob = await cvlToWebm(
      cvlBlob,
      fps,
      (p) => updateProgress(50 + p * 0.5),          // 50–100%
    );
    logDebug('transcript', 'webm encoded', { bytes: webmBlob.size });

    state.result = { blob: webmBlob, filename: makeName('webm') };
    els.downloadBtn.disabled = false;
    logDebug('transcript', 'folder → webm complete', { width, height, fps });
  } finally {
    hideProgress();
  }
}