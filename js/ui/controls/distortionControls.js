//   js/ui/controls/distortionControls.js
//   Wires the distortion type toggle group + amount slider.
//
//   The distortion type is presented as a button group (matching the
//   `.mode-btn` pattern used elsewhere) rather than a <select>, so the
//   control stays visually consistent with the mode and output-format
//   toggles.
//
//   Amount visibility and constraints are derived from the selected type
//   via core/distortion.js helpers — the UI never hard-codes which types
//   need an amount or what range is valid.
//
//   state.distortion is the single source of truth. The UI mirrors state
//   on every change; paste can mutate state directly and then call
//   `refreshDistortionControls()` to resync.

import { els } from '@/ui/elements.js';
import { state } from '@/app/state.js';
import { distortionNeedsAmount, isDistortionType } from '@/core/distortion.js';
import { refreshPreviewFromState } from '@/app/preview.js';

// mulMod slider cap — odd values 1..49 are reachable (step 2 from min 1)
const MULMOD_MAX = 50;

/**
 * Wire the distortion UI. Call once at boot after `els` has been populated
 * (elements.js queries the DOM at module load)
 */
export function initDistortionControls() {
  for (const btn of els.distortionTypeBtns) {
    btn.addEventListener('click', () => {
      const type = btn.dataset.distortion;
      if (!isDistortionType(type)) return;
      setType(type);
    });
  }

  els.distortionAmount.addEventListener('input', () => {
    const amount = clampDistortionAmount(parseInt(els.distortionAmount.value, 10) || 0);
    state.distortion.amount = amount;
    els.distortionAmountValue.textContent = String(amount);
    state.invalidate();
    refreshPreviewFromState();
  });

  syncFromState();
}

/**
 * Apply a distortion type to state and refresh the UI. No-op when the
 * type is unchanged
 *
 * @param {string} type  one of DISTORTION_TYPES
 */
function setType(type) {
  if (type === state.distortion.type) return;
  state.distortion.type = type;
  state.invalidate();
  syncTypeButtons();
  syncAmountInput(type);
  refreshPreviewFromState();
}

/** Mirror state.distortion.type onto the toggle buttons */
function syncTypeButtons() {
  for (const btn of els.distortionTypeBtns) {
    btn.classList.toggle('active', btn.dataset.distortion === state.distortion.type);
  }
}

/**
 * Sync the amount slider's range/step and current value to a distortion
 * type. Types that don't use an amount hide the slider row entirely
 *
 * @param {string} type
 */
function syncAmountInput(type) {
  const needs = distortionNeedsAmount(type);
  els.distortionAmountRow.style.display = needs ? '' : 'none';
  if (!needs) return;

  // mulMod needs an odd amount (an even amount has no inverse mod 256).
  // The slider yields odd values 1..49 within the 0–50 cap. Coerce any
  // out-of-range or even amount — e.g. from a paste of an older payload
  // — into that set so the slider and state stay in sync
  if (type === 'mulMod') {
    els.distortionAmount.min = '1';
    els.distortionAmount.max = String(MULMOD_MAX);
    els.distortionAmount.step = '2';

    let a = state.distortion.amount;
    if (!Number.isInteger(a)) a = 3;
    if (a < 1) a = 1;
    else if (a > MULMOD_MAX) a = MULMOD_MAX - 1;   // 49 — highest odd ≤ 50
    else if (a % 2 === 0) a -= 1;
    state.distortion.amount = a;
  } else {
    els.distortionAmount.min = '0';
    els.distortionAmount.max = '255';
    els.distortionAmount.step = '1';
  }

  els.distortionAmount.value = String(state.distortion.amount);
  els.distortionAmountValue.textContent = String(state.distortion.amount);
}

/** Full state → UI sync (type buttons + amount slider) */
function syncFromState() {
  syncTypeButtons();
  syncAmountInput(state.distortion.type);
}

/**
 * Public — resync the distortion UI from current state. Used by callers
 * that mutate state.distortion directly (e.g. paste)
 */
export function refreshDistortionControls() {
  syncFromState();
}

/**
 * Clamp an arbitrary numeric value into the 0..255 range, coercing
 * non-integers via rounding
 *
 * @param {number} n
 * @returns {number}
 */
export function clampDistortionAmount(n) {
  if (!Number.isInteger(n)) n = Math.round(n);
  return Math.max(0, Math.min(255, n));
}