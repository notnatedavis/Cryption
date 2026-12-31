//   js/app/state.js
//   Central app state — plain object + methods (no class ceremony).
//
//   Shape:
//     mode         — 'encrypt' | 'decrypt' | 'compress' | 'transcript'
//     outputFormat — 'image' | 'video' | 'audio' | 'text'
//     grid         — sourceAt array (64 entries). Displayed by the grid,
//                    consumed by every processor.
//     invertColors — boolean toggle
//     distortion   — { type, amount } — validated via core/distortion
//     quality      — compress-mode JPEG quality (0–100)
//     fps          — video processing frame rate (5–60)
//     file         — current File | null
//     fileType     — 'image' | 'video' | 'audio' | 'text' | null
//     result       — { blob, filename } | { saved, filename } | null
//
//   state.invalidate() clears `result` and disables the download button.
//   Called by every control that mutates a pipeline input.
//
//   initState() resets the singleton to defaults — invoked once at boot
//   by main.js. The reference to `state` stays stable (fields mutate in
//   place) so module-level imports remain valid.

import { TOTAL_CELLS, DEFAULT_SOURCE_AT } from '@/core/permutation.js';
import { DISTORTION_NONE } from '@/core/distortion.js';

export const state = {
  mode: 'encrypt',
  outputFormat: 'image',
  grid: Array.from({ length: TOTAL_CELLS }, (_, i) => i),
  invertColors: false,
  distortion: { type: DISTORTION_NONE, amount: 0 },
  quality: 85,
  fps: 30,
  file: null,
  fileType: null,
  result: null,

  /**
   * Clear the last result and disable the download button.
   * Call whenever a pipeline input changes (mode, grid, file, format, …).
   * Looks up the button lazily so state.js has no UI import dependency.
   */
  invalidate() {
    this.result = null;
    const btn = document.getElementById('download-btn');
    if (btn) btn.disabled = true;
  },
};

/**
 * Reset state to defaults. Called once at boot from main.js.
 * Fields are mutated in place — `state` stays the same object identity.
 */
export function initState() {
  state.mode = 'encrypt';
  state.outputFormat = 'image';
  state.grid = DEFAULT_SOURCE_AT.slice();
  state.invertColors = false;
  state.distortion = { type: DISTORTION_NONE, amount: 0 };
  state.quality = 85;
  state.fps = 30;
  state.file = null;
  state.fileType = null;
  state.result = null;
}