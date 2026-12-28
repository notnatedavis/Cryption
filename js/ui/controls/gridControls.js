//   js/ui/controls/gridControls.js
//   Wires grid action buttons (reset / copy / paste / shuffle / invert) and
//   installs the interactive grid. Any mutation invalidates the result AND
//   refreshes the preview so the canvas reflects the current state.
//
//   Clipboard format is `perm` (source → target). The grid displays `sourceAt`
//   (position → source) — the two are inverses, so copy/paste translate.

import { els, flashButton } from '@/ui/elements.js';
import { distortionNeedsAmount, isDistortionType } from '@/core/distortion.js';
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

  // — Value distortion — companion to Invert Colors
  els.distortionType.addEventListener('change', () => {
    const type = els.distortionType.value;
    state.distortion.type = type;
    syncDistortionAmountInput(type);
    state.invalidate();
    refreshPreviewFromState();
  });

  els.distortionAmount.addEventListener('input', () => {
    const amount = parseInt(els.distortionAmount.value, 10) || 0;
    state.distortion.amount = clampAmount(amount);
    els.distortionAmount.value = String(state.distortion.amount);
    state.invalidate();
    refreshPreviewFromState();
  });

  syncDistortionAmountInput(state.distortion.type);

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
      syncDistortionAmountInput('none');
      els.distortionType.value = 'none';
    }
    // v2: { perm, distortion }
    else if (data && typeof data === 'object' && isValidPermutation(data.perm)) {
      setFromPerm(data.perm);
      const d = data.distortion;
      if (d && isDistortionType(d.type)) {
        state.distortion = {
          type: d.type,
          amount: Number.isInteger(d.amount) ? clampAmount(d.amount) : 0,
        };
        els.distortionType.value = d.type;
        syncDistortionAmountInput(d.type);
      } else {
        state.distortion = { type: 'none', amount: 0 };
        els.distortionType.value = 'none';
        syncDistortionAmountInput('none');
      }
    } else {
      flashButton(els.pastePermBtn, 'Invalid payload');
      return;
    }

    gridInstance.clearSelection();
    gridInstance.render();
    state.invalidate();
    refreshResetBtn();
    refreshPreviewFromState();
    flashButton(els.pastePermBtn, 'Loaded');
  } catch {
    flashButton(els.pastePermBtn, 'Paste failed');
  }
}

function syncDistortionAmountInput(type) {
  const needs = distortionNeedsAmount(type);
  els.distortionAmount.style.display = needs ? '' : 'none';
  if (!needs) return;

  // mulMod requires an odd amount in 1..255 — constrain the widget
  if (type === 'mulMod') {
    els.distortionAmount.min = '1';
    els.distortionAmount.max = '255';
    els.distortionAmount.step = '2';
    if (state.distortion.amount === 0 || state.distortion.amount % 2 === 0) {
      state.distortion.amount = 3;          // safe default
      els.distortionAmount.value = '3';
    }
  } else {
    els.distortionAmount.min = '0';
    els.distortionAmount.max = '255';
    els.distortionAmount.step = '1';
  }
  els.distortionAmount.value = String(state.distortion.amount);
}

function clampAmount(n) {
  if (!Number.isInteger(n)) n = Math.round(n);
  return Math.max(0, Math.min(255, n));
}