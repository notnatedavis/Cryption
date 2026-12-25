//   js/grid.js
//   Interactive 8×8 permutation grid
//
//   State is stored as `sourceAt`, where `sourceAt[position] = source tile`
//   currently shown at that position. This is the inverse of the "perm"
//   array used by the image/video processors, so main.js inverts it when
//   copying / pasting permutations.

// Clicking :
//   - first click selects a cell,
//   - second click swaps it with the previously selected cell

import {
  GRID_SIZE,
  TOTAL_CELLS,
  DEFAULT_SOURCE_AT,
  arraysEqual,
  shuffleArray,
} from './permutation.js';

export class Grid {
  /**
   * @param {HTMLElement} container  Element to render the grid into
   * @param {object}     [opts]
   * @param {(sourceAt: number[]) => void} [opts.onChange]
   * Fired whenever the grid state changes (swap, reset, shuffle, set)
   */
  constructor(container, { onChange } = {}) {
    this.container = container;
    this.onChange = onChange;

    // Start from the identity grid.
    this.sourceAt = [...DEFAULT_SOURCE_AT];

    // Index of the currently selected cell, or null.
    this.selected = null;

    this._render();
  }

  /** @returns {number[]} A copy of the current sourceAt array. */
  getSourceAt() {
    return [...this.sourceAt];
  }

  /** @returns {boolean} True when the grid matches the identity layout. */
  isDefault() {
    return arraysEqual(this.sourceAt, DEFAULT_SOURCE_AT);
  }

  /** Restore identity layout and clear selection. */
  reset() {
    this.sourceAt = [...DEFAULT_SOURCE_AT];
    this.selected = null;
    this._render();
    this._emit();
  }

  /**
   * Replace grid state with a provided sourceAt array
   * The caller is expected to have validated it
   * @param {number[]} sourceAt
   */
  setSourceAt(sourceAt) {
    this.sourceAt = [...sourceAt];
    this.selected = null;
    this._render();
    this._emit();
  }

  // Randomly shuffle the currently displayed grid
  shuffle() {
    this.sourceAt = shuffleArray(this.sourceAt);
    this.selected = null;
    this._render();
    this._emit();
  }

  /**
   * Notify the consumer of a state change
   * 
   * @private
   */
  _emit() {
    if (this.onChange) this.onChange(this.sourceAt);
  }

  /**
   * Full re-render of the grid. Called whenever state changes
   * 
   * @private
   */
  _render() {
    this.container.innerHTML = '';

    for (let pos = 0; pos < TOTAL_CELLS; pos++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'grid-cell';
      cell.dataset.position = pos;
      cell.dataset.source = this.sourceAt[pos];

      if (this.selected === pos) cell.classList.add('selected');

      // small top-left label : destination position index.
      const posLabel = document.createElement('span');
      posLabel.className = 'pos-label';
      posLabel.textContent = pos;

      // large centre label : source tile index
      const srcLabel = document.createElement('span');
      srcLabel.className = 'source-label';
      srcLabel.textContent = this.sourceAt[pos];

      cell.append(posLabel, srcLabel);
      cell.addEventListener('click', () => this._handleClick(pos));
      this.container.appendChild(cell);
    }
  }

  /**
   * Click handler: select → swap → deselect
   * 
   * @private
   * @param {number} pos
   */
  _handleClick(pos) {
    // First click : select this cell
    if (this.selected === null) {
      this.selected = pos;
      this._render();
      return;
    }

    // Second click on the same cell : deselect
    if (this.selected === pos) {
      this.selected = null;
      this._render();
      return;
    }

    // Second click on a different cell : swap the two
    const a = this.selected;
    const b = pos;
    [this.sourceAt[a], this.sourceAt[b]] = [
      this.sourceAt[b],
      this.sourceAt[a],
    ];
    this.selected = null;
    this._render();
    this._emit();
  }
}