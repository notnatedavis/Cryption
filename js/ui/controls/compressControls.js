//   js/ui/controls/compressControls.js
//   Wires the compress-mode quality slider. Updates the displayed value and
//   the estimated output size. State.quality drives the JPEG encoder.

import { els } from '@/ui/elements.js';
import { state } from '@/app/state.js';

export function initCompressControls() {
  els.compressQuality.addEventListener('input', () => {
    const q = Number(els.compressQuality.value);
    state.quality = q;
    els.qualityValue.textContent = String(q);
    refreshEstimate();
    state.invalidate();
  });
  els.qualityValue.textContent = String(state.quality);
  els.compressQuality.value = String(state.quality);
}

/**
 * Rough estimate — quality% of the original size. Real output varies with
 * content; this gives the user a directional signal.
 */
export function refreshEstimate() {
  if (!els.estSize) return;
  if (!state.file) {
    els.estSize.textContent = '—';
    return;
  }
  els.estSize.textContent = formatSize(state.file.size * (state.quality / 100));
}

function formatSize(bytes) {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}