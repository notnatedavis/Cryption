//   js/main.js
//   Entry point — wires together grid, file handler, processors and the
//   audio transport (FSK modem in a Web Worker).
//
//   Modes:
//     encrypt  — permute + optional invert
//     decrypt  — un-permute + optional invert (header-invert authoritative for WAV input)
//     compress — no permutation, re-encode for smaller size (JPEG for images,
//                low-bitrate WebM for videos). Grid panel hidden.
//
//   Output formats (apply to the result of Process):
//     image — PNG (image input), WebM (video input), or JPEG (compress mode)
//     video — WebM video (single-frame for image input)
//     audio — WAV transport; payload is PNG/JPEG/WebM depending on input + mode
//
//   WAV input is decoded via the modem worker, then routed to the correct
//   processor based on magic-byte sniffing (PNG / JPEG / WebP / WebM).

import { Grid } from './grid.js';
import { FileHandler } from './fileHandler.js';
import { processImage } from './imageProcessor.js';
import { processVideo } from './videoProcessor.js';
import {
  invertPermutation,
  isValidPermutation,
  DEFAULT_SOURCE_AT,
} from './permutation.js';
import {
  detectPayloadType,
  detectImageMime,
} from './framing.js';
import fixWebmDuration from 'fix-webm-duration';
import ModemWorker from './modem.worker.js?worker';

const $ = (id) => document.getElementById(id);

const els = {
  grid:             $('grid'),
  gridPanel:        $('grid-panel'),
  dropZone:         $('drop-zone'),
  fileInput:        $('file-input'),
  fileInfo:         $('file-info'),
  previewCanvas:    $('preview-canvas'),
  errorMessage:     $('error-message'),
  processBtn:       $('process-btn'),
  downloadBtn:      $('download-btn'),
  resetGridBtn:     $('reset-grid-btn'),
  copyPermBtn:      $('copy-perm-btn'),
  pastePermBtn:     $('paste-perm-btn'),
  shuffleGridBtn:   $('shuffle-grid-btn'),
  invertColorsBtn:  $('invert-colors-btn'),
  gridHint:         $('grid-hint'),
  modeEncrypt:      $('mode-encrypt'),
  modeDecrypt:      $('mode-decrypt'),
  modeCompress:     $('mode-compress'),
  outputImage:      $('output-image'),
  outputVideo:      $('output-video'),
  outputAudio:      $('output-audio'),
  compressControls: $('compress-controls'),
  compressQuality:  $('compress-quality'),
  qualityValue:     $('quality-value'),
};

// ----- Runtime state -----
let mode = 'encrypt';             // 'encrypt' | 'decrypt' | 'compress'
let outputFormat = 'image';       // 'image' | 'video' | 'audio'
let currentFile = null;
let currentFileType = null;       // 'image' | 'video' | 'audio'
let processedResult = null;       // { type, canvas?, blob?, mime? }
let videoPreviewEl = null;
let invertColors = false;
let compressQuality = 0.85;

// Audio-transport safety caps
const AUDIO_MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;
const AUDIO_MAX_VIDEO_SECONDS = 60;
const AUDIO_VIDEO_BITRATE      = 500_000;
const COMPRESS_VIDEO_BITRATE   = 300_000;

// ----- AUDIO WORKER -----
const modemWorker = new ModemWorker();
let workerSeq = 0;
const workerPending = new Map();

modemWorker.onmessage = (e) => {
  const { id, ok, ...rest } = e.data;
  const pending = workerPending.get(id);
  if (!pending) return;
  workerPending.delete(id);
  if (ok) pending.resolve(rest);
  else pending.reject(new Error(rest.error));
};

function callModem(action, data) {
  return new Promise((resolve, reject) => {
    const id = ++workerSeq;
    workerPending.set(id, { resolve, reject });
    modemWorker.postMessage({ id, action, data });
  });
}

// ----- GRID -----
const grid = new Grid(els.grid, {
  onChange: () => {
    updateGridControls();
    invalidateResult();
  },
});

els.resetGridBtn.addEventListener('click', () => {
  grid.reset();
  updateGridControls();
  invalidateResult();
});

els.copyPermBtn.addEventListener('click', async () => {
  const perm = invertPermutation(grid.getSourceAt());
  try {
    await navigator.clipboard.writeText(JSON.stringify(perm));
    els.copyPermBtn.textContent = 'Copied ✓';
    setTimeout(() => (els.copyPermBtn.textContent = 'Copy Permutation'), 1200);
  } catch {
    els.errorMessage.textContent =
      'Clipboard unavailable — copy manually from the code block.';
  }
});

els.pastePermBtn.addEventListener('click', () => {
  const input = window.prompt(
    'Paste permutation JSON (array of 64 source→target indices):'
  );
  if (input === null || input.trim() === '') return;

  try {
    const parsed = JSON.parse(input);
    if (!isValidPermutation(parsed)) {
      els.errorMessage.textContent =
        'Invalid permutation — must be 64 unique integers 0–63.';
      return;
    }
    els.errorMessage.textContent = '';
    grid.setSourceAt(invertPermutation(parsed));
  } catch (err) {
    els.errorMessage.textContent = `Could not parse permutation: ${err.message}`;
  }
});

els.shuffleGridBtn.addEventListener('click', () => grid.shuffle());

els.invertColorsBtn.addEventListener('click', () => {
  invertColors = !invertColors;
  els.invertColorsBtn.classList.toggle('active', invertColors);
  invalidateResult();
});

els.compressQuality.addEventListener('input', () => {
  compressQuality = els.compressQuality.value / 100;
  els.qualityValue.textContent = els.compressQuality.value;
  invalidateResult();
});

// ----- FILE HANDLER -----
const fileHandler = new FileHandler({
  dropZone: els.dropZone,
  fileInput: els.fileInput,
  onFile: async ({ file, type, error }) => {
    if (error) {
      els.errorMessage.textContent = error;
      return;
    }

    currentFile = file;
    currentFileType = type;
    els.errorMessage.textContent = '';
    invalidateResult();
    els.processBtn.disabled = false;

    // Note: audio output is now available for all input types (video→audio
    // is capped at process time via the duration/size guards below).
    await showFilePreview(file, type);
  },
});

// ----- MODE TOGGLE -----
els.modeEncrypt.addEventListener('click', () => setMode('encrypt'));
els.modeDecrypt.addEventListener('click', () => setMode('decrypt'));
els.modeCompress.addEventListener('click', () => setMode('compress'));

function setMode(newMode) {
  mode = newMode;
  els.modeEncrypt.classList.toggle('active', mode === 'encrypt');
  els.modeDecrypt.classList.toggle('active', mode === 'decrypt');
  els.modeCompress.classList.toggle('active', mode === 'compress');

  // Show / hide grid panel and compress controls
  const isCompress = mode === 'compress';
  els.gridPanel.style.display = isCompress ? 'none' : '';
  els.compressControls.style.display = isCompress ? '' : 'none';

  els.gridHint.textContent =
    mode === 'encrypt'
      ? 'Each cell shows which source tile lands here after the shuffle. Click two cells to swap them.'
      : mode === 'decrypt'
      ? 'Set the grid to the same pattern used for encryption. Click two cells to swap them.'
      : '';

  invalidateResult();
}

// ----- OUTPUT FORMAT TOGGLE -----
els.outputImage.addEventListener('click', () => setOutputFormat('image'));
els.outputVideo.addEventListener('click', () => setOutputFormat('video'));
els.outputAudio.addEventListener('click', () => setOutputFormat('audio'));

function setOutputFormat(format) {
  outputFormat = format;
  els.outputImage.classList.toggle('active', outputFormat === 'image');
  els.outputVideo.classList.toggle('active', outputFormat === 'video');
  els.outputAudio.classList.toggle('active', outputFormat === 'audio');
  invalidateResult();
}

// ----- PROCESS -----
els.processBtn.addEventListener('click', async () => {
  if (!currentFile) return;

  els.processBtn.disabled = true;
  els.processBtn.textContent = 'Processing…';
  els.errorMessage.textContent = '';
  invalidateResult();

  try {
    const isCompress = mode === 'compress';
    const sourceAt = isCompress ? DEFAULT_SOURCE_AT : grid.getSourceAt();

    let effectiveInvert = invertColors;
    let inputFile = currentFile;
    let inputType = currentFileType;

    // ---- Decode WAV input first (works for both modes) ----
    if (currentFileType === 'audio') {
      els.processBtn.textContent = 'Decoding audio…';
      const wavBuffer = await currentFile.arrayBuffer();
      const { payloadBytes, invertColors: headerInvert } =
        await callModem('decode', { wavBuffer });

      const payloadType = detectPayloadType(payloadBytes);

      if (payloadType === 'video') {
        // Patch the WebM Duration header so <video>.duration is finite
        let fixedBlob;
        try {
          fixedBlob = await fixWebmDuration(
            new Blob([payloadBytes], { type: 'video/webm' })
          );
        } catch {
          // Non-fatal — processVideo uses `ended`, not `duration`, to terminate
          fixedBlob = new Blob([payloadBytes], { type: 'video/webm' });
        }
        inputFile = new File([fixedBlob], 'decoded.webm', { type: 'video/webm' });
        inputType = 'video';
      } else if (payloadType === 'image') {
        const mime = detectImageMime(payloadBytes);
        const ext = mime === 'image/jpeg' ? 'jpg'
                  : mime === 'image/webp' ? 'webp' : 'png';
        inputFile = new File([payloadBytes], `decoded.${ext}`, { type: mime });
        inputType = 'image';
      } else {
        throw new Error('WAV payload is not a recognized image or video format');
      }

      // Decrypt: header invert is authoritative (undoes the encrypt step)
      if (mode === 'decrypt') effectiveInvert = headerInvert;
    }

    // ---- Run the image / video pipeline ----
    let resultCanvas = null;
    let resultBlob = null;
    let resultMime = null;

    if (inputType === 'image') {
      els.processBtn.textContent = 'Processing image…';

      if (isCompress) {
        // Compress: no permutation, straight re-encode at quality
        const img = await loadImageFromFile(inputFile);
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        if (effectiveInvert) {
          const { invertCanvas } = await import('./imageProcessor.js');
          invertCanvas(ctx, canvas.width, canvas.height);
        }
        resultCanvas = canvas;
      } else {
        const result = await processImage(inputFile, sourceAt, mode, effectiveInvert);
        resultCanvas = result.canvas;
      }

      if (outputFormat === 'audio') {
        els.processBtn.textContent = 'Encoding audio…';
        const mime = isCompress ? 'image/jpeg' : 'image/png';
        const imgBlob = await new Promise((r) =>
          resultCanvas.toBlob(r, mime, isCompress ? compressQuality : undefined)
        );
        const bytes = new Uint8Array(await imgBlob.arrayBuffer());
        const { blob } = await callModem('encode', {
          payloadBytes: bytes,
          invertColors: effectiveInvert,
        });
        processedResult = { type: 'audio', blob };
        showProcessedAudio(blob);

      } else if (outputFormat === 'video') {
        els.processBtn.textContent = 'Encoding video…';
        const blob = await imageToVideo(resultCanvas);
        processedResult = { type: 'video', blob };
        showProcessedVideo(blob);

      } else {
        resultMime = isCompress ? 'image/jpeg' : 'image/png';
        processedResult = { type: 'image', canvas: resultCanvas, mime: resultMime };
        showProcessedImage({
          canvas: resultCanvas,
          width: resultCanvas.width,
          height: resultCanvas.height,
        });
      }

    } else if (inputType === 'video') {
      els.processBtn.textContent = 'Processing video…';

      // Build per-call options
      const opts = {};
      if (isCompress) {
        opts.skipPermutation = true;
        opts.noCrop = true;
        opts.videoBitsPerSecond = COMPRESS_VIDEO_BITRATE;
        if (outputFormat === 'audio') {
          opts.maxDuration = AUDIO_MAX_VIDEO_SECONDS;
        }
      } else if (outputFormat === 'audio') {
        opts.videoBitsPerSecond = AUDIO_VIDEO_BITRATE;
        opts.maxDuration = AUDIO_MAX_VIDEO_SECONDS;
      }

      const result = await processVideo(
        inputFile, sourceAt, mode,
        (p) => { els.processBtn.textContent = `Processing… ${Math.round(p * 100)}%`; },
        effectiveInvert,
        opts
      );

      if (outputFormat === 'audio') {
        els.processBtn.textContent = 'Encoding audio…';
        const webmBytes = new Uint8Array(await result.blob.arrayBuffer());
        if (webmBytes.length > AUDIO_MAX_PAYLOAD_BYTES) {
          throw new Error(
            `Encoded video is ${(webmBytes.length / 1048576).toFixed(1)} MB — ` +
            `too large for audio transport (${AUDIO_MAX_PAYLOAD_BYTES / 1048576} MB max). ` +
            `Shorten the clip or lower the bitrate.`
          );
        }
        const { blob } = await callModem('encode', {
          payloadBytes: webmBytes,
          invertColors: effectiveInvert,
        });
        processedResult = { type: 'audio', blob };
        showProcessedAudio(blob);

      } else {
        // Both 'image' and 'video' outputs for video input produce WebM
        processedResult = { type: 'video', blob: result.blob };
        showProcessedVideo(result.blob);
      }
    }

    els.downloadBtn.disabled = false;

  } catch (err) {
    els.errorMessage.textContent = `Processing failed: ${err.message}`;
  } finally {
    els.processBtn.disabled = false;
    els.processBtn.textContent = 'Process';
  }
});

// ----- DOWNLOAD -----
els.downloadBtn.addEventListener('click', () => {
  if (!processedResult) return;

  const baseName = currentFile.name.replace(/\.[^.]+$/, '');
  const prefix =
    mode === 'encrypt' ? 'encrypted_'
    : mode === 'decrypt' ? 'decrypted_'
    : 'compressed_';

  if (processedResult.type === 'image') {
    const mime = processedResult.mime || 'image/png';
    const ext = mime === 'image/jpeg' ? 'jpg'
              : mime === 'image/webp' ? 'webp' : 'png';
    processedResult.canvas.toBlob((blob) => {
      downloadBlob(blob, `${prefix}${baseName}.${ext}`);
    }, mime, mime === 'image/jpeg' ? compressQuality : undefined);

  } else if (processedResult.type === 'video') {
    downloadBlob(processedResult.blob, `${prefix}${baseName}.webm`);

  } else if (processedResult.type === 'audio') {
    downloadBlob(processedResult.blob, `${prefix}${baseName}.wav`);
  }
});

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ----- IMAGE → SINGLE-FRAME WEBM -----
async function imageToVideo(canvas, durationMs = 1000, bitrate = 2_000_000) {
  const stream = canvas.captureStream(30);
  const mimes = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = mimes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

  const recorderOpts = mimeType ? { mimeType } : {};
  recorderOpts.videoBitsPerSecond = bitrate;

  const recorder = new MediaRecorder(stream, recorderOpts);
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };

  const done = new Promise((r) => { recorder.onstop = r; });
  recorder.start();
  await new Promise((r) => setTimeout(r, durationMs));
  recorder.stop();
  await done;

  return new Blob(chunks, { type: 'video/webm' });
}

// ----- PREVIEW -----
async function showFilePreview(file, type) {
  els.previewCanvas.style.display = 'none';
  if (videoPreviewEl) {
    videoPreviewEl.remove();
    videoPreviewEl = null;
  }

  if (type === 'image') {
    const img = await loadImageFromFile(file);
    displayImageOnCanvas(img);
    els.fileInfo.textContent =
      `${file.name} · ${img.naturalWidth}×${img.naturalHeight} · ` +
      `${(file.size / 1024).toFixed(0)} KB`;
    els.fileInfo.style.display = 'block';
  } else if (type === 'video') {
    videoPreviewEl = document.createElement('video');
    videoPreviewEl.src = URL.createObjectURL(file);
    videoPreviewEl.controls = true;
    videoPreviewEl.muted = true;
    els.previewCanvas.parentElement.appendChild(videoPreviewEl);
    await new Promise((r) => (videoPreviewEl.onloadedmetadata = r));
    els.fileInfo.textContent =
      `${file.name} · ${videoPreviewEl.videoWidth}×${videoPreviewEl.videoHeight} · ` +
      `${videoPreviewEl.duration.toFixed(1)}s · ${(file.size / 1048576).toFixed(1)} MB`;
    els.fileInfo.style.display = 'block';
  } else if (type === 'audio') {
    const sizeMB = (file.size / 1048576).toFixed(1);
    els.fileInfo.textContent = `${file.name} · ${sizeMB} MB · Cryption WAV`;
    els.fileInfo.style.display = 'block';
  }
}

function displayImageOnCanvas(img) {
  const c = els.previewCanvas;
  const scale = Math.min(1, 800 / img.naturalWidth, 600 / img.naturalHeight);
  c.width  = Math.round(img.naturalWidth  * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.style.display = 'block';
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
}

function showProcessedImage(result) {
  if (videoPreviewEl) { videoPreviewEl.remove(); videoPreviewEl = null; }
  const c = els.previewCanvas;
  c.width  = result.width;
  c.height = result.height;
  c.style.display = 'block';
  c.getContext('2d').drawImage(result.canvas, 0, 0);
  els.fileInfo.textContent = `Processed image · ${result.width}×${result.height}`;
  els.fileInfo.style.display = 'block';
}

function showProcessedVideo(blob) {
  els.previewCanvas.style.display = 'none';
  if (videoPreviewEl) videoPreviewEl.remove();
  videoPreviewEl = document.createElement('video');
  videoPreviewEl.src = URL.createObjectURL(blob);
  videoPreviewEl.controls = true;
  videoPreviewEl.muted = true;
  els.previewCanvas.parentElement.appendChild(videoPreviewEl);
}

function showProcessedAudio(blob) {
  els.previewCanvas.style.display = 'none';
  if (videoPreviewEl) { videoPreviewEl.remove(); videoPreviewEl = null; }

  const numSamples = (blob.size - 44) / 2;
  const durationSec = numSamples / 48000;
  const mins = Math.floor(durationSec / 60);
  const secs = Math.floor(durationSec % 60);
  const sizeMB = (blob.size / 1048576).toFixed(1);
  const durStr = mins > 0 ? `${mins} min ${secs} s` : `${secs} s`;

  const label =
    mode === 'encrypt' ? 'Encrypted WAV'
    : mode === 'decrypt' ? 'Decrypted WAV'
    : 'Compressed WAV';

  els.fileInfo.textContent = `${label} · ${sizeMB} MB · ${durStr}`;
  els.fileInfo.style.display = 'block';
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload  = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = URL.createObjectURL(file);
  });
}

// ----- EXAMPLE IMAGE -----
async function loadExampleImage() {
  if (currentFile) return;

  try {
    const url = `${import.meta.env.BASE_URL}assets/Example1.jpg`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const blob = await response.blob();
    if (currentFile) return;

    const file = new File([blob], 'Example1.jpg', {
      type: blob.type || 'image/jpeg',
    });

    currentFile = file;
    currentFileType = 'image';
    els.errorMessage.textContent = '';
    invalidateResult();
    els.processBtn.disabled = false;
    await showFilePreview(file, 'image');
  } catch (err) {
    els.errorMessage.textContent = `Could not load example image: ${err.message}`;
  }
}

// ----- MISC -----
function invalidateResult() {
  processedResult = null;
  els.downloadBtn.disabled = true;
}

function updateGridControls() {
  const isDefault = grid.isDefault();
  els.resetGridBtn.disabled = isDefault;
  els.resetGridBtn.textContent = isDefault ? 'Default Grid' : 'Reset to Default';
}

// ----- INIT -----
updateGridControls();
loadExampleImage();