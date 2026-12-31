//   js/app/pipeline/transcript.js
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
//
//   LARGE-FILE STREAMING (.cvl → Text)
//   ----------------------------------
//   For large sources (> LARGE_FILE_THRESHOLD) the text transcript is
//   produced in parts during processing so the browser never holds the
//   whole archive in memory:
//     - showDirectoryPicker   → multi-part ZIPs written to the chosen
//                               folder (`movie.part-00.zip` …)
//     - showSaveFilePicker    → single ZIP streamed to disk via
//                               ZipWriter64.attachWritable()
//     - neither available     → Blob fallback (single in-memory ZIP)
//   Parts are independently extractable ZIPs of contiguous frame ranges
//   (FRAMES_PER_PART per part). Extracting every part and merging the
//   frame_*.txt files yields the complete transcription.
//
//   FS Access pickers require a user gesture — they are called from the
//   Process click handler (inside the gesture window). The picker is
//   invoked before the heavy frame loop so the gesture stays fresh.
//
//   The routeCvlTranscript contract is unchanged for callers — a Blob is
//   returned for the blob path, `null` when the output was streamed to
//   disk (result.saved = true → Download button stays disabled).
//
//   .cvl → .webm is the ONLY transcode path in the app. Encrypt / Decrypt
//   always output .cvl (lossless) and never materialise a .webm — Transcript
//   mode is the sole file-upload consumer of .cvl input.
//
//   .cvl → .wav wraps the .cvl bytes in a v2 frame (no additional encryption
//   — the .cvl is already a container) and runs them through the FSK modem
//   worker. Progress is reported from the worker during encode / decode.

import { state } from '@/app/state.js';
import { els } from '@/ui/elements.js';
import { loadImage, loadVideo, seekVideo } from '@/media/helpers.js';
import {
  canvasToTranscript,
  transcriptToCanvas,
  parseTranscriptFps,
} from '@/media/transcript.js';
import { ZipWriter64 } from '@/core/zipWriter.js';
import {
  decodeLosslessVideo,
  encodeLosslessVideo,
  isLosslessVideo,
  readLosslessVideoMeta,
} from '@/core/losslessVideo.js';
import { cvlToWebm } from '@/media/videoProcessor.js';
import { packFrame } from '@/core/framing.js';
import { modemEncode } from '@/app/modemClient.js';
import { encodeWav } from '@/core/wavEncoder.js';
import { LARGE_FILE_THRESHOLD } from '@/core/fileSplitter.js';
import { AUDIO_PAYLOAD_LIMIT } from './audio.js';
import {
  showProgress,
  updateProgress,
  hideProgress,
} from '@/ui/progress.js';
import { logDebug } from '@/app/log.js';

const DEFAULT_TRANSCRIPT_FPS = 10;

/** Frames per output part for the multi-part streaming path. Each part is
 *  an independently extractable ZIP; extracting all parts and merging the
 *  frame_*.txt files yields the complete transcription. 200 frames per
 *  part keeps each part's ZIP size modest (~hundreds of KB) so downloads
 *  feel responsive and a single part never grows large enough to matter. */
const FRAMES_PER_PART = 200;

export async function runTranscript() {
  // .cvl input — routes based on the user's output selection:
  //   text  → ZIP of per-frame .txt files
  //   video → playable .webm
  //   audio → FSK-modulated .wav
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
 * Route .cvl input in Transcript mode by the user's Output selection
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
 * Dispatch a .cvl → ZIP transcription based on source size and available
 * FS Access APIs
 *
 * Returns a Blob (small source or no FS Access) or `null` when the output
 * was streamed to disk
 *
 * @param {File} file
 * @returns {Promise<Blob|null>}
 */
async function cvlToTranscriptZip(file) {
  const isLarge = file.size > LARGE_FILE_THRESHOLD;

  if (isLarge) {
    // Preferred: directory picker → N independent part ZIPs in one folder.
    // Falls back to save-file picker → single streamed ZIP.
    if ('showDirectoryPicker' in window) {
      return cvlToTranscriptZipParts(file);
    }
    if ('showSaveFilePicker' in window) {
      return cvlToTranscriptZipStreamed(file);
    }
    logDebug('transcript', 'FS Access unavailable — falling back to blob');
  }

  return cvlToTranscriptZipBlob(file);
}

/**
 * Multi-part streaming: ask the user for an output folder, then write
 * `movie.part-00.zip`, `movie.part-01.zip`, … as frame ranges complete.
 * Each part is a valid standalone ZIP — extract all parts and merge the
 * frame_*.txt files to recover the complete transcription.
 *
 * Memory peaks at one part's worth of frames (~200 × a few KB of text)
 *
 * @param {File} file
 * @returns {Promise<null>}
 */
async function cvlToTranscriptZipParts(file) {
  let dirHandle;
  try {
    dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch (err) {
    if (err.name === 'AbortError') return null;
    throw err;
  }

  const meta = await readLosslessVideoMeta(file);
  const fps = meta.fps || state.fps || DEFAULT_TRANSCRIPT_FPS;
  const baseName = (file.name || 'transcript').replace(/\.[^.]+$/, '');
  const encoder = new TextEncoder();

  logDebug('transcript', '.cvl → zip parts started', { name: file.name, fps });

  showProgress(0);
  try {
    let zip = new ZipWriter64();
    let partIndex = 0;
    let frameInPart = 0;
    let globalFrame = 0;

    for await (const { imageData, index, total } of decodeLosslessVideo(file)) {
      const canvas = document.createElement('canvas');
      canvas.width = imageData.width;
      canvas.height = imageData.height;
      canvas.getContext('2d').putImageData(imageData, 0, 0);

      const text = canvasToTranscript(canvas, fps);
      await zip.addEntry(
        `frame_${String(globalFrame).padStart(4, '0')}.txt`,
        encoder.encode(text),
        { compress: true },
      );

      globalFrame++;
      frameInPart++;

      if (frameInPart >= FRAMES_PER_PART) {
        const blob = await zip.finish();
        const partName = `${baseName}.part-${String(partIndex).padStart(2, '0')}.zip`;
        await writeBlobToDir(dirHandle, partName, blob);
        logDebug('transcript', 'part written', { partName, frames: frameInPart });
        partIndex++;
        frameInPart = 0;
        zip = new ZipWriter64();
      }

      updateProgress(((index + 1) / total) * 100);
    }

    if (frameInPart > 0) {
      const blob = await zip.finish();
      const partName = `${baseName}.part-${String(partIndex).padStart(2, '0')}.zip`;
      await writeBlobToDir(dirHandle, partName, blob);
      logDebug('transcript', 'final part written', { partName, frames: frameInPart });
      partIndex++;
    }

    logDebug('transcript', '.cvl → zip parts complete', {
      parts: partIndex,
      frames: globalFrame,
    });
    return null;
  } finally {
    hideProgress();
  }
}

/**
 * Write one Blob to a directory handle under `name`. Existing files are
 * overwritten (createWritable() truncates by default)
 *
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} name
 * @param {Blob} blob
 */
async function writeBlobToDir(dirHandle, name, blob) {
  const fileHandle = await dirHandle.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

/**
 * Single streamed ZIP: ask the user for a save location, then stream the
 * ZIP to disk frame-by-frame via ZipWriter64.attachWritable(). The archive
 * never accumulates in memory
 *
 * @param {File} file
 * @returns {Promise<null>}
 */
async function cvlToTranscriptZipStreamed(file) {
  const baseName = (file.name || 'transcript').replace(/\.[^.]+$/, '');
  let fileHandle;
  try {
    fileHandle = await window.showSaveFilePicker({
      suggestedName: `${baseName}.zip`,
      types: [{
        description: 'ZIP archive',
        accept: { 'application/zip': ['.zip'] },
      }],
    });
  } catch (err) {
    if (err.name === 'AbortError') return null;
    throw err;
  }

  const meta = await readLosslessVideoMeta(file);
  const fps = meta.fps || state.fps || DEFAULT_TRANSCRIPT_FPS;
  const encoder = new TextEncoder();
  const writable = await fileHandle.createWritable();
  const zip = new ZipWriter64();
  await zip.attachWritable(writable);

  logDebug('transcript', '.cvl → zip streamed started', { name: file.name, fps });

  showProgress(0);
  try {
    let globalFrame = 0;

    for await (const { imageData, index, total } of decodeLosslessVideo(file)) {
      const canvas = document.createElement('canvas');
      canvas.width = imageData.width;
      canvas.height = imageData.height;
      canvas.getContext('2d').putImageData(imageData, 0, 0);

      const text = canvasToTranscript(canvas, fps);
      await zip.addEntry(
        `frame_${String(globalFrame).padStart(4, '0')}.txt`,
        encoder.encode(text),
        { compress: true },
      );

      globalFrame++;
      updateProgress(((index + 1) / total) * 100);
    }

    await zip.finish(); // Closes the writable stream
    logDebug('transcript', '.cvl → zip streamed complete', { frames: globalFrame });
    return null;
  } catch (err) {
    try { await writable.abort(); } catch { /* ignore */ }
    throw err;
  } finally {
    hideProgress();
  }
}

/**
 * Original blob-mode transcription — one ZIP in memory. Used for small
 * sources (≤ LARGE_FILE_THRESHOLD) and as a fallback when FS Access APIs
 * are unavailable
 *
 * @param {File} file
 * @returns {Promise<Blob>}
 */
async function cvlToTranscriptZipBlob(file) {
  const meta = await readLosslessVideoMeta(file);
  const fps = meta.fps || state.fps || DEFAULT_TRANSCRIPT_FPS;

  logDebug('transcript', '.cvl → zip started', { name: file.name, fps });

  showProgress(0);
  try {
    const zip = new ZipWriter64();
    const encoder = new TextEncoder();
    let i = 0;

    for await (const { imageData, index, total } of decodeLosslessVideo(file)) {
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
      updateProgress(((index + 1) / total) * 100);
    }

    const blob = await zip.finish();
    logDebug('transcript', '.cvl → zip complete', { frames: i });
    return blob;
  } finally {
    hideProgress();
  }
}

/**
 * Convert a .cvl file into a .wav audio transport via the FSK modem.
 *
 * The .cvl bytes are packed into a v2 frame as-is (no additional
 * encryption — the .cvl is already a container). The frame is FSK-
 * modulated and wrapped in a WAV. On decode, the .cvl bytes are extracted
 * and output directly.
 *
 * Payload size is checked against AUDIO_PAYLOAD_LIMIT — the resulting WAV
 * is ~80× the payload size (10 samples/symbol × 4 symbols/byte × 2
 * bytes/sample at 48 kHz), so the limit keeps memory bounded.
 */
async function cvlToWav(file) {
  const meta = await readLosslessVideoMeta(file);
  logDebug('transcript', '.cvl → .wav started', {
    name: file.name,
    frameCount: meta.frameCount,
    width: meta.width,
    height: meta.height,
  });

  const cvlBytes = new Uint8Array(await file.arrayBuffer());

  if (cvlBytes.length > AUDIO_PAYLOAD_LIMIT) {
    throw new Error(
      `.cvl is ${(cvlBytes.length / (1024 * 1024)).toFixed(1)} MB — `
      + `exceeds the ${AUDIO_PAYLOAD_LIMIT / (1024 * 1024)} MB WAV transport limit`,
    );
  }

  showProgress(0);
  try {
    const frame = packFrame(cvlBytes, {
      invertColors: false,
      distortion: { type: 'none', amount: 0 },
    });

    const samples = await modemEncode(frame, (p) => updateProgress(p * 0.8));

    const wav = encodeWav(samples, 48000);
    updateProgress(100);

    logDebug('transcript', '.cvl → .wav complete', {
      cvlBytes: cvlBytes.length,
      wavBytes: wav.size,
    });

    return wav;
  } finally {
    hideProgress();
  }
}

/**
 * Convert a .cvl file into a playable .webm
 *
 * FPS comes from the .cvl manifest when present (preserving the timing
 * baked in by the encoder), falling back to the current UI fps then the
 * transcript default. The .webm is lossy (MediaRecorder) — this is a
 * viewing/convenience artifact, not a lossless round-trip container.
 */
async function cvlFileToWebm(file) {
  logDebug('transcript', '.cvl → .webm started', { name: file.name });

  let fps;
  try {
    const meta = await readLosslessVideoMeta(file);
    fps = meta.fps || state.fps || DEFAULT_TRANSCRIPT_FPS;
  } catch {
    fps = state.fps || DEFAULT_TRANSCRIPT_FPS;
  }

  showProgress(0);
  try {
    const webm = await cvlToWebm(file, fps, updateProgress);
    logDebug('transcript', '.cvl → .webm complete', { bytes: webm.size });
    return webm;
  } finally {
    hideProgress();
  }
}

/**
 * Convert a folder of .txt frame files into a .webm video.
 * Called from the transcript folder input handler (bypasses Process).
 *
 * Pipeline: .txt frames → .cvl (lossless) → .webm (playable).
 * Progress bar spans the full flow (0–50% .cvl encode, 50–100% .webm encode).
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

async function imageToTranscript(file) {
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d').drawImage(img, 0, 0);
  return new Blob([canvasToTranscript(canvas)], { type: 'text/plain' });
}

async function textToImage(file) {
  const text = await file.text();
  const canvas = transcriptToCanvas(text);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Encode failed'))),
      'image/png',
    );
  });
}

/**
 * Video → ZIP of per-frame .txt files with footer progress
 */
async function videoToTranscriptZip(file) {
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
 * The .cvl branch below is a defensive fallback — direct .cvl uploads are
 * routed by outputFormat at the top of runTranscript(), so this branch is
 * not reached for .cvl input. Retained for future folder/zip paths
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

function makeName(ext) {
  const base = (state.file?.name || 'output').replace(/\.[^.]+$/, '');
  return `${base}.${ext}`;
}