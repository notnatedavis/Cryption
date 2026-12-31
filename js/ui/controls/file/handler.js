//   js/ui/controls/file/handler.js
//   File intake routing — composite detection, OPFS staging, single-file
//   load, and state reset.
//
//   Three paths converge on a readable source File for the pipeline:
//     1. Normal single-file — user-selected File, used as-is.
//     2. Manual multi-select of .cvl parts — wrapped in a CompositeBlob.
//     3. Large .cvl (size > LARGE_FILE_THRESHOLD) — staged into OPFS via
//        stageFile(), which writes chunks to disk and returns an OPFS-
//        backed File. This is what eliminates NotReadableError for files
//        the browser cannot keep readable in memory.
//
//   WHY OPFS (see js/core/opfs.js for the full rationale)
//   -----------------------------------------------------
//   Splitting a 13 GB source into in-memory Files keeps 13 GB of
//   ArrayBuffer backing stores alive simultaneously. Chrome evicts them
//   under memory pressure and reads throw NotReadableError. OPFS writes
//   chunks to disk and returns a File backed by OPFS storage. ArrayBuffers
//   are released per chunk, and OPFS reads never throw NotReadableError.
//
//   In-memory autoSplit (js/core/fileSplitter.js) is retained as a
//   fallback for browsers without OPFS.
//
//   OPFS CLEANUP
//   ------------
//   currentOpfsFileName is tracked at module level. It is deleted on
//   reset-file and on every new handleFiles() — so a new upload always
//   clears the previous staging. Tab-close without remove leaves the
//   entry behind, but the next upload of a file with the same name
//   overwrites it (createWritable() truncates by default), so it
//   self-clears without explicit cleanup.
//
//   State update contract:
//     state.file      — File (single / OPFS-backed / fallback split)
//                     — or CompositeBlob (manual multi-select / fallback)
//     state.fileType  — 'image' | 'video' | 'audio' | 'text'
//     preview         — refreshed from the new source
//     process button  — enabled
//     download button — disabled (invalidate())

import { state } from '@/app/state.js';
import { els, showError } from '@/ui/elements.js';
import { updatePreview, clearPreview } from '@/app/preview/index.js';
import { isPartGroup, CompositeBlob } from '@/core/compositeBlob.js';
import { autoSplit, LARGE_FILE_THRESHOLD } from '@/core/fileSplitter.js';
import { stageFile, deleteOPFSFile, isOPFSAvailable } from '@/core/opfs.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';
import { detectFileType, renderFileInfo } from './helpers.js';

/** OPFS entry name for the current staging, or null when none is active.
 *  Tracked so remove-file and the next upload can clean up. */
let currentOpfsFileName = null;

/**
 * Entry point for any file selection — picker or drop.
 *
 * @param {File[]} files
 */
export async function handleFiles(files) {
  showError('');

  // ── Clean up any previous OPFS staging ───────────────────────────────
  if (currentOpfsFileName) {
    deleteOPFSFile(currentOpfsFileName).catch(() => {});
    currentOpfsFileName = null;
  }

  // ── Manual multi-select of .cvl parts ────────────────────────────────
  if (files.length > 1) {
    if (isPartGroup(files)) {
      await loadComposite(files, 'video');
      return;
    }
    showError(
      `Multiple files selected (${files.length}). `
      + 'Only multiple .cvl parts are combined — using the first file.',
    );
  }

  const file = files[0];
  const fileType = detectFileType(file);
  if (!fileType) {
    showError(`Unsupported file type: ${file.name}`);
    return;
  }

  // ── Large .cvl — stage into OPFS ─────────────────────────────────────
  if (shouldAutoSplit(file)) {
    try {
      showProgress(0);

      if (isOPFSAvailable()) {
        const stagedFile = await stageFile(file, {
          onProgress: (p) => updateProgress(p),
        });
        updateProgress(100);
        currentOpfsFileName = file.name;
        await loadSingle(stagedFile);
      } else {
        // Fallback: in-memory composite — unreliable for multi-GB sources
        // but helps smaller files where the memory window is generous.
        const composite = await autoSplit(file, {
          onProgress: (p) => updateProgress(p),
        });
        updateProgress(100);
        await loadComposite(composite, fileType);
      }
      return;
    } catch (err) {
      showError(`Could not read ${file.name}: ${err.message}`);
      return;
    } finally {
      hideProgress();
    }
  }

  await loadSingle(file);
}

/**
 * Auto-split applies only to large .cvl archives — other large types
 * (mp4, webm, wav) go through URL.createObjectURL() and cannot be staged
 * into OPFS without a different read path
 *
 * @param {File} file
 * @returns {boolean}
 */
function shouldAutoSplit(file) {
  return file.size > LARGE_FILE_THRESHOLD && /\.cvl$/i.test(file.name || '');
}

/**
 * Load one file — the original single-file flow. Also used for OPFS-
 * staged Files (they behave identically to user-selected Files)
 *
 * @param {File} file
 */
async function loadSingle(file) {
  const fileType = detectFileType(file);
  if (!fileType) {
    showError(`Unsupported file type: ${file.name}`);
    return;
  }

  state.file = file;
  state.fileType = fileType;
  state.invalidate();

  renderFileInfo(file);
  els.processBtn.disabled = false;
  els.removeFileBtn?.classList.add('visible');

  await updatePreview(file, fileType);
}

/**
 * Load a composite — accepts either a CompositeBlob (fallback in-memory
 * split or manual multi-select) or an array of File parts
 *
 * @param {CompositeBlob|File[]} input
 * @param {'video'|'image'|'audio'|'text'} [fileType='video']
 */
async function loadComposite(input, fileType = 'video') {
  let composite;
  if (input instanceof CompositeBlob) {
    composite = input;
  } else {
    try {
      composite = new CompositeBlob(input);
    } catch (err) {
      showError(`Could not combine parts: ${err.message}`);
      return;
    }
  }

  state.file = composite;
  state.fileType = fileType;
  state.invalidate();

  renderFileInfo(composite, { partCount: composite.partCount });
  els.processBtn.disabled = false;
  els.removeFileBtn?.classList.add('visible');

  await updatePreview(composite, fileType);
}

/**
 * Reset state + preview to the no-file condition, including OPFS cleanup
 */
export function resetFile() {
  if (currentOpfsFileName) {
    deleteOPFSFile(currentOpfsFileName).catch(() => {});
    currentOpfsFileName = null;
  }

  state.file = null;
  state.fileType = null;
  state.invalidate();
  clearPreview();
  els.processBtn.disabled = true;
  els.removeFileBtn?.classList.remove('visible');
  if (els.fileInfo) els.fileInfo.style.display = 'none';
  showError('');
}