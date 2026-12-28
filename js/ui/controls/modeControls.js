//   js/ui/controls/modeControls.js
//   Wires mode (encrypt / decrypt / compress / transcript) and output-format
//   (image / video / audio) toggles.
//
//   Mode changes:
//     - update panel visibility (grid / compress / transcript controls)
//     - mirror the active button class
//     - invalidate the last result (unless `silent`)
//     - refresh the preview (mode changes affect whether permutation is applied)
//
//   Output-format changes invalidate the result and mirror `.active`.

import { els } from '@/ui/elements.js';
import { state } from '@/app/state.js';
import { refreshPreviewFromState } from '@/app/preview.js';

export function initModeControls() {
  els.modeEncrypt.addEventListener('click', () => setMode('encrypt'));
  els.modeDecrypt.addEventListener('click', () => setMode('decrypt'));
  els.modeCompress.addEventListener('click', () => setMode('compress'));
  els.modeTranscript.addEventListener('click', () => setMode('transcript'));

  els.outputImage.addEventListener('click', () => setOutputFormat('image'));
  els.outputVideo.addEventListener('click', () => setOutputFormat('video'));
  els.outputAudio.addEventListener('click', () => setOutputFormat('audio'));

  // Sync panel visibility to the initial button state.
  setMode(state.mode, { silent: true });
}

function setMode(mode, { silent = false } = {}) {
  state.mode = mode;
  if (!silent) state.invalidate();

  for (const el of [els.modeEncrypt, els.modeDecrypt, els.modeCompress, els.modeTranscript]) {
    el.classList.toggle('active', el.dataset.mode === mode);
  }

  const showGrid       = mode === 'encrypt' || mode === 'decrypt';
  const showCompress   = mode === 'compress';
  const showTranscript = mode === 'transcript';

  els.gridPanel.style.display          = showGrid       ? '' : 'none';
  els.compressControls.style.display   = showCompress   ? '' : 'none';
  els.transcriptControls.style.display = showTranscript ? '' : 'none';

  // Preview reflects whether permutation is applied — refresh so switching
  // between encrypt/decrypt (permuted) and compress/transcript (raw) is
  // visible immediately. Safe to call at init: refresh early-returns when no
  // source has been cached yet.
  refreshPreviewFromState();
}

function setOutputFormat(fmt) {
  state.outputFormat = fmt;
  state.invalidate();
  for (const el of [els.outputImage, els.outputVideo, els.outputAudio]) {
    el.classList.toggle('active', el.dataset.format === fmt);
  }
}