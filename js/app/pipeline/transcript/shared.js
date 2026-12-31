//   js/app/pipeline/transcript/shared.js
//   Constants + helpers shared across the transcript sub-modules

import { state } from '@/app/state.js';

export const DEFAULT_TRANSCRIPT_FPS = 10;

/** Frames per output part for the multi-part streaming path. Each part is
 *  an independently extractable ZIP; extracting all parts and merging the
 *  frame_*.txt files yields the complete transcription. 200 frames per
 *  part keeps each part's ZIP size modest (~hundreds of KB) so downloads
 *  feel responsive and a single part never grows large enough to matter. */
export const FRAMES_PER_PART = 200;

/**
 * Derive an output filename from the current source file
 *
 * @param {string} ext  Extension without the leading dot
 * @returns {string}
 */
export function makeName(ext) {
  const base = (state.file?.name || 'output').replace(/\.[^.]+$/, '');
  return `${base}.${ext}`;
}