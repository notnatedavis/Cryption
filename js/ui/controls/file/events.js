//   js/ui/controls/file/events.js
//   Event wiring for the file drop zone + picker buttons.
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

import { els } from '@/ui/elements.js';
import { handleFiles, resetFile } from './handler.js';

/**
 * Bind all file-input / drop-zone / button event handlers.
 * Called once at app boot.
 */
export function initFileControls() {
  // ── File picker ────────────────────────────────────────────────────────
  els.fileInput.addEventListener('change', () => {
    const files = Array.from(els.fileInput.files || []);
    if (files.length) handleFiles(files);
  });

  // ── Drop zone — click to open the file picker ─────────────────────────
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