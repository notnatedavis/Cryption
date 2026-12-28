//   js/ui/progress.js
//   Video processing progress indicator.
//
//   Wraps DOM updates for the progress bar + percentage label in the footer
//   so pipeline code stays free of DOM concerns. The bar is hidden by
//   default; showProgress reveals it, updateProgress drives the fill width,
//   hideProgress resets and hides.
//
//   All functions are no-ops when the progress elements are missing — callers
//   never need to null-check.

import { els } from '@/ui/elements.js';

/**
 * Reveal the progress bar and set it to `percent`
 *
 * @param {number} [percent=0]  0–100
 */
export function showProgress(percent = 0) {
  if (!els.progress) return;
  els.progress.style.display = 'inline-flex';
  updateProgress(percent);
}

/**
 * Update the progress bar fill + label. Clamps to 0–100
 *
 * @param {number} percent  0–100
 */
export function updateProgress(percent) {
  if (!els.progressFill || !els.progressLabel) return;
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  els.progressFill.style.width = `${clamped}%`;
  els.progressLabel.textContent = `${Math.round(clamped)}%`;
}

/**
 * Hide the progress bar and reset it to 0
 */
export function hideProgress() {
  if (!els.progress) return;
  els.progress.style.display = 'none';
  updateProgress(0);
}