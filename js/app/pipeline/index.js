//   js/app/pipeline/index.js
//   Wires the Process button. Routes based on (mode, fileType, outputFormat).
//
//   Route table:
//     transcript mode                           → runTranscript
//     input is WAV (audio)                      → runAudioDecode
//     outputFormat = audio (image/video input)  → runAudioEncode
//     image input + video output                → stillFrameVideo → WebM
//     image input + image output                → processImage → PNG / JPEG
//     video input + image or video output       → processVideo → WebM
//
//   Video processing shows the footer progress bar; the bar is hidden in a
//   finally block so it never lingers after an error.

import { state } from '@/app/state.js';
import { els, showError } from '@/ui/elements.js';
import { processImage } from '@/media/imageProcessor.js';
import { processVideo, stillFrameVideo } from '@/media/videoProcessor.js';
import { runAudioEncode, runAudioDecode } from './audio.js';
import { runTranscript } from './transcript.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';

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
    showError(err.message || String(err));
  } finally {
    els.processBtn.disabled = false;
  }
}

async function route() {
  // 1. Transcript mode takes precedence
  if (state.mode === 'transcript') {
    await runTranscript();
    return;
  }

  // 2. WAV input → decode path (output format ignored)
  if (state.fileType === 'audio') {
    await runAudioDecode();
    return;
  }

  // 3. Audio output → encode path
  if (state.outputFormat === 'audio') {
    await runAudioEncode();
    return;
  }

  // 4. Image / video processing
  if (state.fileType === 'image') {
    await processImageInput();
  } else if (state.fileType === 'video') {
    await processVideoInput();
  } else {
    throw new Error(`No processor for input type "${state.fileType}"`);
  }
}

async function processImageInput() {
  if (state.outputFormat === 'video') {
    // Image → single-frame WebM
    const still = await processImage(state.file, {
      sourceAt: state.grid,
      mode: state.mode,
      invertColors: state.invertColors,
      distortion: state.distortion,
      quality: state.quality,
      asJpeg: false,
    });
    const video = await stillFrameVideo(still);
    setResult(video, 'webm');
    return;
  }

  // Image → PNG (or JPEG in compress)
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
  showProgress(0);
  try {
    const blob = await processVideo(state.file, {
      sourceAt: state.grid,
      mode: state.mode,
      invertColors: state.invertColors,
      distortion: state.distortion,
      onProgress: updateProgress,
    });
    setResult(blob, 'webm');
  } finally {
    hideProgress();
  }
}

function setResult(blob, ext) {
  const base = (state.file?.name || 'output').replace(/\.[^.]+$/, '');
  state.result = { blob, filename: `${base}.${ext}` };
  els.downloadBtn.disabled = false;
}