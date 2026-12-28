//   js/core/permutation.js
//   Constants and helpers for the spatial permutation
//
// Terminology :
//   perm[source]       = target  ("where does this source tile end up?")
//   sourceAt[position] = source  ("which source tile is shown here?")
//
// These are inverses of each other. The interactive grid displays sourceAt;
// the clipboard JSON uses perm; the processors accept sourceAt

export const GRID_SIZE = 8;
export const TOTAL_CELLS = GRID_SIZE * GRID_SIZE; // 64

// Default permutation — identity (unshuffled 0–63)
export const DEFAULT_PERMUTATION = Array.from(
  { length: TOTAL_CELLS },
  (_, i) => i
);

/**
 * Invert a permutation array
 * perm[source] = target  →  inv[target] = source
 *
 * @param {number[]} perm
 * @returns {number[]}
 */
export function invertPermutation(perm) {
  const inv = new Array(perm.length);
  for (let i = 0; i < perm.length; i++) inv[perm[i]] = i;
  return inv;
}

/**
 * sourceAt[position] = which source tile is at that position in the
 * default grid. This is what the interactive grid displays.
 */
export const DEFAULT_SOURCE_AT = invertPermutation(DEFAULT_PERMUTATION);

/**
 * Element-wise array equality
 * 
 * @param {Array} a
 * @param {Array} b
 * @returns {boolean}
 */
export function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Validate that `arr` is a permutation of 0..TOTAL_CELLS-1.
 * Requires: array of exact length TOTAL_CELLS, unique integers, in range
 *
 * @param {unknown} arr
 * @returns {boolean}
 */
export function isValidPermutation(arr) {
  if (!Array.isArray(arr) || arr.length !== TOTAL_CELLS) return false;

  const seen = new Set();
  for (const v of arr) {
    if (!Number.isInteger(v) || v < 0 || v >= TOTAL_CELLS || seen.has(v)) {
      return false;
    }
    seen.add(v);
  }
  return true;
}

/**
 * Fisher–Yates shuffle. Returns a new, randomly permuted copy of arr
 * 
 * @param {Array} arr
 * @returns {Array}
 */
export function shuffleArray(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}