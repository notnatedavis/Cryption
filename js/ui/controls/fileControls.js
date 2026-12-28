//   js/ui/controls/fileControls.js
//   Wires the drop zone, file input, and the transcript folder input. On a
//   file selection it updates state, refreshes file info, enables Process,
//   and renders the preview.
//
//   The onFile callback is awaited by nothing — it is fire-and-forget from
//   FileHandler — so it wraps its own body in try/catch and surfaces errors
//   through showError() instead of letting them become unhandled rejections.

import { els, showError } from '@/ui/elements.js';
import { state } from '@/app/state.js';
import { FileHandler } from '@/ui/fileHandler.js';
import { updatePreview } from '@/app/preview.js';
import { refreshEstimate } from './compressControls.js';
import { runFolderToVideo } from '@/app/pipeline/transcript.js';

export function initFileControls() {
  new FileHandler(async (file, fileType) => {
    try {
      showError('');
      state.file = file;
      state.fileType = fileType;
      state.invalidate();

      renderFileInfo(file, fileType);
      els.processBtn.disabled = false;

      refreshEstimate();
      await updatePreview(file, fileType);
    } catch (err) {
      console.error('[fileControls] file handling failed:', err);
      showError(`Failed to load file: ${err.message || err}`);
    }
  });

  // Transcript folder input — bypasses the Process button entirely.
  els.transcriptFolderBtn.addEventListener('click', () => {
    els.transcriptFolderInput.click();
  });
  els.transcriptFolderInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []).filter((f) => f.name.endsWith('.txt'));
    if (!files.length) return;
    showError('');
    try {
      await runFolderToVideo(files);
    } catch (err) {
      console.error('[fileControls] folder processing failed:', err);
      showError(err.message || String(err));
    }
    e.target.value = '';
  });
}

function renderFileInfo(file, fileType) {
  const sizeStr = formatSize(file.size);
  els.fileInfo.textContent = `${file.name} — ${sizeStr} (${fileType})`;
  els.fileInfo.style.display = '';
  if (els.origSize) els.origSize.textContent = sizeStr;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}