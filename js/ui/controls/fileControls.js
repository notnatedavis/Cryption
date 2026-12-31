//   js/ui/controls/fileControls.js
//   File input + drag-and-drop + composite detection + large-file staging.
//
//   Three paths converge on a readable source File for the pipeline:
//     1. Normal single-file — user-selected File, used as-is.
//     2. Manual multi-select of .cvl parts — wrapped in a CompositeBlob.
//     3. Large .cvl (size > LARGE_FILE_THRESHOLD) — staged into OPFS via
//        stageFile(), which writes chunks to disk and returns an OPFS-
//        backed File. This is what eliminates NotReadableError for files
//        the browser cannot keep readable in memory.
//
//   CLICK-TO-UPLOAD
//   ---------------
//   The drop zone is a click target. Clicking it (or pressing Enter /
//   Space while it is focused) opens the hidden <input type="file">.
//   Two details keep this robust:
//     - `e.target === els.fileInput` guard breaks the click-bubbling loop
//       — fileInput.click() dispatches a synthetic click that bubbles back
//       to the drop zone and would otherwise re-fire the handler.
//     - `fileInput.value = ''` before .click() lets the user re-select the
//       same file — otherwise change only fires when the value changes.
//
//   WHY OPFS (see js/core/opfs.js for the full rationale)
//   -----------------------------------------------------
//   An earlier revision split large .cvl inputs into in-memory Files
//   (new File([arrayBuffer])). That looked safe but kept ~13 GB of
//   ArrayBuffer backing stores alive; Chrome evicted them under memory
//   pressure and reads threw NotReadableError — in preview first, then in
//   the pipeline. OPFS writes chunks to disk and returns a File backed by
//   OPFS storage. ArrayBuffers are released per chunk, and OPFS reads
//   never throw NotReadableError.
//
//   In-memory autoSplit (js/core/fileSplitter.js) is retained as a
//   fallback for browsers without OPFS. It still helps smaller files
//   (a few GB) where the memory-pressure window is generous.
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
import { updatePreview, clearPreview } from '@/app/preview.js';
import { isPartGroup, CompositeBlob } from '@/core/compositeBlob.js';
import { autoSplit, LARGE_FILE_THRESHOLD } from '@/core/fileSplitter.js';
import { stageFile, deleteOPFSFile, isOPFSAvailable } from '@/core/opfs.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';

/** OPFS entry name for the current staging, or null when none is active.
 *  Tracked so remove-file and the next upload can clean up. */
let currentOpfsFileName = null;

export function initFileControls() {
  // ── File picker ────────────────────────────────────────────────────────
  els.fileInput.addEventListener('change', () => {
    const files = Array.from(els.fileInput.files || []);
    if (files.length) handleFiles(files);
  });

  // ── Drop zone — click to open the file picker ─────────────────────────
  // The synthetic click from fileInput.click() bubbles back to the drop
  // zone — the target guard breaks that recursion. Clearing .value first
  // lets the user re-select the same file.
  els.dropZone.addEventListener('click', (e) => {
    if (e.target === els.fileInput) return;
    els.fileInput.value = '';
    els.fileInput.click();
  });

  // Keyboard equivalent — Enter / Space on the focused drop zone.
  els.dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.value = '';
      els.fileInput.click();
    }
  });

  // ── Drop zone — drag-and-drop ──────────────────────────────────────────
  els.dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropZone.classList.add('drag-over');
  });

  els.dropZone.addEventListener('dragleave', () => {
    els.dropZone.classList.remove('drag-over');
  });

  els.dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropZone.classList.remove('drag-over');
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length) handleFiles(files);
  });

  // ── Remove-file button ─────────────────────────────────────────────────
  els.removeFileBtn?.addEventListener('click', () => {
    resetFile();
    els.fileInput.value = '';
  });

  // ── Folder picker for transcript mode ──────────────────────────────────
  els.transcriptFolderBtn?.addEventListener('click', () => {
    els.transcriptFolderInput?.click();
  });
}

/**
 * Entry point for any file selection — picker or drop.
 *
 * @param {File[]} files
 */
async function handleFiles(files) {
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
 * into OPFS without a different read path.
 *
 * @param {File} file
 * @returns {boolean}
 */
function shouldAutoSplit(file) {
  return file.size > LARGE_FILE_THRESHOLD && /\.cvl$/i.test(file.name || '');
}

/**
 * Load one file — the original single-file flow. Also used for OPFS-
 * staged Files (they behave identically to user-selected Files).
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
 * split or manual multi-select) or an array of File parts.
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
 * Reset state + preview to the no-file condition, including OPFS cleanup.
 */
function resetFile() {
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

/**
 * Classify a file by name and MIME.
 *
 * @param {File|CompositeBlob} file
 * @returns {'image'|'video'|'audio'|'text'|null}
 */
function detectFileType(file) {
  const name = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase();

  if (/\.cvl$/i.test(name)) return 'video';
  if (/\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(name)) return 'image';
  if (/\.(mp4|webm|mkv|mov|avi|m4v)$/i.test(name)) return 'video';
  if (/\.wav$/i.test(name)) return 'audio';
  if (/\.txt$/i.test(name)) return 'text';

  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type === 'audio/wav' || type === 'audio/x-wav') return 'audio';
  if (type === 'text/plain') return 'text';

  return null;
}

/**
 * Render the file-info block. Composites additionally show part count.
 *
 * @param {File|CompositeBlob} file
 * @param {object} [opts]
 * @param {number} [opts.partCount]
 */
function renderFileInfo(file, opts = {}) {
  if (!els.fileInfo) return;
  els.fileInfo.style.display = 'block';

  const size = formatBytes(file.size);
  const name = file.name || 'file';
  const partSuffix = opts.partCount
    ? ` <span style="opacity:0.7;">(${opts.partCount} parts)</span>`
    : '';

  els.fileInfo.innerHTML = `<strong>${escapeHtml(name)}</strong>${partSuffix} — ${size}`;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}