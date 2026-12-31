//   js/app/pipeline/index.js
//   Wires the Process button. Routes based on (mode, fileType, outputFormat).
//
//   .cvl input is accepted in Encrypt / Decrypt (re-encrypted as .cvl) and
//   in Transcript (routed by outputFormat: Text → ZIP of frame .txt,
//   Video → .webm, Audio → .wav). Compress rejects .cvl — there is no
//   meaningful "recompress a lossless container" operation.
//
//   Video processing uses the File System Access API when available:
//   showSaveFilePicker is called from the Process click handler (inside the
//   user gesture), frames stream directly to disk, and no Blob is ever
//   materialised.
//
//   NotReadableError handling
//   -------------------------
//   A source File whose OS handle has been invalidated (or a very large
//   file that exceeds Chrome's handle budget) throws NotReadableError on
//   any read. Auto-split (js/core/fileSplitter.js) handles the common
//   case up front; if a NotReadableError still escapes to this wrapper
//   the user gets an actionable message pointing at the split workaround.

import { state } from '@/app/state.js';
import { els, showError } from '@/ui/elements.js';
import { processImage } from '@/media/imageProcessor.js';
import { processVideo, stillFrameVideo } from '@/media/videoProcessor.js';
import { processCvlVideo } from '@/media/cvlProcessor.js';
import { runAudioEncode, runAudioDecode } from './audio.js';
import { runTranscript } from './transcript.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';
import { isLosslessVideo } from '@/core/losslessVideo.js';
import { logDebug } from '@/app/log.js';

export function initProcess() {
  els.processBtn.addEventListener('click', onProcess);
}

async function onProcess() {
  if (!state.file || !state.fileType) return;
  showError('');
  els.processBtn.disabled = true;

  try {
    await route();
  } catch (err) {
    if (err && err.name === 'NotReadableError') {
      showError(
        'The file could not be read — it may be too large or the source '
        + 'handle was invalidated. If the file exceeds ~2 GB, split it into '
        + '≤ 1 GB parts and select them together.',
      );
    } else {
      showError(err.message || String(err));
    }
  } finally {
    els.processBtn.disabled = false;
  }
}

async function route() {
  if (state.mode === 'transcript') {
    await runTranscript();
    return;
  }

  // .cvl input in Encrypt / Decrypt — decode frames, transform, re-encode.
  // Checked before fileType because .cvl may be classified as 'video' by
  // the file handler but must not go through the <video> pipeline.
  if (isLosslessVideo(state.file?.name || '')) {
    await processCvlInput();
    return;
  }

  if (state.fileType === 'audio') {
    await runAudioDecode();
    return;
  }
  if (state.outputFormat === 'audio') {
    await runAudioEncode();
    return;
  }
  if (state.fileType === 'image') {
    await processImageInput();
  } else if (state.fileType === 'video') {
    await processVideoInput();
  } else {
    throw new Error(`No processor for input type "${state.fileType}"`);
  }
}

async function processCvlInput() {
  if (state.mode !== 'encrypt' && state.mode !== 'decrypt') {
    throw new Error(
      '.cvl input only supports Encrypt / Decrypt modes — '
      + 'use Transcript mode for .cvl → .webm / .zip / .wav',
    );
  }

  const filename = makeName('cvl');
  let writable = null;

  if ('showSaveFilePicker' in window) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{
          description: 'Cryption Lossless Video',
          accept: { 'application/octet-stream': ['.cvl'] },
        }],
      });
      writable = await handle.createWritable();
      logDebug('pipeline', 'FS writable acquired (.cvl)');
    } catch (err) {
      if (err.name === 'AbortError') {
        logDebug('pipeline', 'user cancelled save picker (.cvl)');
        return;
      }
      logDebug('pipeline', 'FS picker failed — falling back to Blob (.cvl)', {
        error: err.message,
      });
      writable = null;
    }
  }

  showProgress(0);
  try {
    const blob = await processCvlVideo(state.file, {
      sourceAt: state.grid,
      mode: state.mode,
      invertColors: state.invertColors,
      distortion: state.distortion,
      writable,
      onProgress: updateProgress,
    });

    if (writable) {
      state.result = { saved: true, filename };
      els.downloadBtn.disabled = true;
    } else {
      state.result = { blob, filename };
      els.downloadBtn.disabled = false;
    }
  } finally {
    hideProgress();
  }
}

async function processImageInput() {
  if (state.outputFormat === 'video') {
    const still = await processImage(state.file, {
      sourceAt: state.grid,
      mode: state.mode,
      invertColors: state.invertColors,
      distortion: state.distortion,
      quality: state.quality,
      asJpeg: false,
    });
    const video = await stillFrameVideo(still);
    setResult(video, 'cvl');
    return;
  }

  const asJpeg = state.mode === 'compress';
  const blob = await processImage(state.file, {
    sourceAt: state.grid,
    mode: state.mode,
    invertColors: state.invertColors,
    distortion: state.distortion,
    quality: state.quality,
    asJpeg,
  });
  setResult(blob, asJpeg ? 'jpg' : 'png');
}

async function processVideoInput() {
  const t0 = performance.now();
  const filename = makeName('cvl');

  logDebug('pipeline', 'processVideoInput entry', {
    name: state.file?.name,
    mode: state.mode,
    fps: state.fps,
    hasFS: 'showSaveFilePicker' in window,
  });

  showProgress(0);

  let writable = null;
  if ('showSaveFilePicker' in window) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{
          description: 'Cryption Lossless Video',
          accept: { 'application/octet-stream': ['.cvl'] },
        }],
      });
      writable = await handle.createWritable();
      logDebug('pipeline', 'FS writable acquired');
    } catch (err) {
      if (err.name === 'AbortError') {
        logDebug('pipeline', 'user cancelled save picker');
        hideProgress();
        return;
      }
      logDebug('pipeline', 'FS picker failed — falling back to Blob', {
        error: err.message,
      });
      writable = null;
    }
  }

  try {
    const blob = await processVideo(state.file, {
      sourceAt: state.grid,
      mode: state.mode,
      invertColors: state.invertColors,
      distortion: state.distortion,
      fps: state.fps,
      writable,
      onProgress: updateProgress,
    });

    if (writable) {
      state.result = { saved: true, filename };
      els.downloadBtn.disabled = true;
      logDebug('pipeline', 'processVideoInput complete (streaming)', {
        elapsedMs: Math.round(performance.now() - t0),
      });
    } else {
      state.result = { blob, filename };
      els.downloadBtn.disabled = false;
      logDebug('pipeline', 'processVideoInput complete (blob)', {
        sizeBytes: blob.size,
        elapsedMs: Math.round(performance.now() - t0),
      });
    }
  } finally {
    hideProgress();
  }
}

function setResult(blob, ext) {
  const base = (state.file?.name || 'output').replace(/\.[^.]+$/, '');
  state.result = { blob, filename: `${base}.${ext}` };
  els.downloadBtn.disabled = false;
}

function makeName(ext) {
  const base = (state.file?.name || 'output').replace(/\.[^.]+$/, '');
  return `${base}.${ext}`;
}