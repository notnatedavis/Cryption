//   js/ui/controls/gridControls.js
//   Wires grid action buttons (reset / copy / paste / shuffle / invert) and
//   installs the interactive grid. Any mutation invalidates the result AND
//   refreshes the preview so the canvas reflects the current state.
//
//   Clipboard format is `perm` (source → target). The grid displays `sourceAt`
//   (position → source) — the two are inverses, so copy/paste translate.
//
//   Distortion UI (type toggle group + amount slider) lives in
//   distortionControls.js. Paste can load a distortion payload alongside the
//   permutation, so this module calls `refreshDistortionControls()` after
//   applying a paste to keep the distortion controls in sync.

import { els, flashButton } from '@/ui/elements.js';
import { isDistortionType } from '@/core/distortion.js';
import { state } from '@/app/state.js';
import {
  DEFAULT_SOURCE_AT,
  arraysEqual,
  isValidPermutation,
  invertPermutation,
  shuffleArray,
} from '@/core/permutation.js';
import { Grid } from '@/ui/grid.js';
import { refreshPreviewFromState } from '@/app/preview.js';
import {
  refreshDistortionControls,
  clampDistortionAmount,
} from './distortionControls.js';

let gridInstance = null;

export function initGridControls() {
  gridInstance = new Grid(els.grid, () => state.grid, () => {
    state.invalidate();
    refreshResetBtn();
    refreshPreviewFromState();
  });

  els.resetGridBtn.addEventListener('click', () => {
    state.grid = DEFAULT_SOURCE_AT.slice();
    gridInstance.clearSelection();
    gridInstance.render();
    state.invalidate();
    refreshResetBtn();
    refreshPreviewFromState();
  });

  els.shuffleGridBtn.addEventListener('click', () => {
    state.grid = shuffleArray(state.grid);
    gridInstance.clearSelection();
    gridInstance.render();
    state.invalidate();
    refreshResetBtn();
    refreshPreviewFromState();
  });

  els.invertColorsBtn.addEventListener('click', () => {
    state.invertColors = !state.invertColors;
    els.invertColorsBtn.classList.toggle('active', state.invertColors);
    state.invalidate();
    refreshPreviewFromState();
  });

  els.copyPermBtn.addEventListener('click', onCopy);
  els.pastePermBtn.addEventListener('click', onPaste);

  refreshResetBtn();
}

// Clipboard uses `perm`, the inverse of `sourceAt`.
function getPerm() {
  return invertPermutation(state.grid);
}

function setFromPerm(perm) {
  state.grid = invertPermutation(perm);
}

function refreshResetBtn() {
  els.resetGridBtn.disabled = arraysEqual(state.grid, DEFAULT_SOURCE_AT);
}

async function onCopy() {
  const perm = getPerm();
  const payload = state.distortion.type === 'none'
    ? perm                                                       // legacy shape
    : { perm, distortion: { ...state.distortion } };
  try {
    await navigator.clipboard.writeText(JSON.stringify(payload));
    flashButton(els.copyPermBtn, 'Copied!');
  } catch {
    flashButton(els.copyPermBtn, 'Copy failed');
  }
}

async function onPaste() {
  try {
    const text = await navigator.clipboard.readText();
    const data = JSON.parse(text);

    // Legacy: bare array → perm only, distortion reset
    if (Array.isArray(data)) {
      if (!isValidPermutation(data)) {
        flashButton(els.pastePermBtn, 'Invalid permutation');
        return;
      }
      setFromPerm(data);
      state.distortion = { type: 'none', amount: 0 };
    }
    // v2: { perm, distortion }
    else if (data && typeof data === 'object' && isValidPermutation(data.perm)) {
      setFromPerm(data.perm);
      const d = data.distortion;
      if (d && isDistortionType(d.type)) {
        state.distortion = {
          type: d.type,
          amount: Number.isInteger(d.amount) ? clampDistortionAmount(d.amount) : 0,
        };
      } else {
        state.distortion = { type: 'none', amount: 0 };
      }
    } else {
      flashButton(els.pastePermBtn, 'Invalid payload');
      return;
    }

    gridInstance.clearSelection();
    gridInstance.render();
    state.invalidate();
    refreshResetBtn();
    refreshDistortionControls();
    refreshPreviewFromState();
    flashButton(els.pastePermBtn, 'Loaded');
  } catch {
    flashButton(els.pastePermBtn, 'Paste failed');
  }
}