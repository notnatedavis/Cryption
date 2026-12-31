//   js/app/pipeline/transcript/cvlZip.js
//   .cvl → ZIP of per-frame .txt files.
//
//   Three output paths, chosen by source size and available FS Access APIs:
//     - Multi-part (directory picker) → N independent ZIPs in one folder
//     - Streamed   (save-file picker) → single ZIP written frame-by-frame
//     - Blob       (no FS Access)     → single in-memory ZIP
//
//   Parts are independently extractable ZIPs of contiguous frame ranges
//   (FRAMES_PER_PART per part). Extracting every part and merging the
//   frame_*.txt files yields the complete transcription.
//
//   FS Access pickers require a user gesture — they are called from the
//   Process click handler (inside the gesture window). The picker is
//   invoked before the heavy frame loop so the gesture stays fresh.

import { ZipWriter64 } from '@/core/zipWriter.js';
import { decodeLosslessVideo, readLosslessVideoMeta } from '@/core/losslessVideo.js';
import { canvasToTranscript } from '@/media/transcript.js';
import { LARGE_FILE_THRESHOLD } from '@/core/fileSplitter.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';
import { logDebug } from '@/app/log.js';
import { state } from '@/app/state.js';
import { DEFAULT_TRANSCRIPT_FPS, FRAMES_PER_PART } from './shared.js';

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
export async function cvlToTranscriptZip(file) {
  const isLarge = file.size > LARGE_FILE_THRESHOLD;

  if (isLarge) {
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
 * frame_*.txt files to recover the complete transcription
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
 * Blob-mode transcription — one ZIP in memory. Used for small sources
 * (≤ LARGE_FILE_THRESHOLD) and as a fallback when FS Access APIs are
 * unavailable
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