//   js/ui/grid.js
//   Interactive 8×8 permutation grid.
//
//   Each cell displays `sourceAt[i]` — the source tile that lands at
//   position i in the current permutation. Click one cell then a second
//   to swap their contents (mutates `sourceAt` in place). Selected cells
//   get the `.selected` class.
//
//   The grid only reads/writes the array returned by `getSourceAt()`; it
//   does not own the array. Callers pass `() => state.grid`.
//
//   Construction + rendering are wrapped in try/catch so a missing
//   container or malformed grid array is loud (console + rethrow) instead
//   of a silent empty matrix.

import { TOTAL_CELLS } from '@/core/permutation.js';

export class Grid {
  /**
   * @param {HTMLElement} container
   * @param {() => number[]} getSourceAt
   * @param {() => void} [onChange]
   */
  constructor(container, getSourceAt, onChange) {
    if (!container) {
      throw new Error('Grid: container element is required');
    }
    if (typeof getSourceAt !== 'function') {
      throw new Error('Grid: getSourceAt must be a function');
    }
    this.container = container;
    this.getSourceAt = getSourceAt;
    this.onChange = onChange;
    this.selected = null;
    this.cells = [];
    this._build();
  }

  _build() {
    try {
      this.container.innerHTML = '';
      this.cells = [];
      for (let i = 0; i < TOTAL_CELLS; i++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'grid-cell';
        cell.addEventListener('click', () => this._onCellClick(i));
        this.container.appendChild(cell);
        this.cells.push(cell);
      }
      this.render();
    } catch (err) {
      console.error('[grid] build failed:', err);
      throw err;
    }
  }

  _onCellClick(i) {
    try {
      if (this.selected === null) {
        this.selected = i;
        this.cells[i].classList.add('selected');
        return;
      }
      if (this.selected === i) {
        this.cells[i].classList.remove('selected');
        this.selected = null;
        return;
      }
      const arr = this.getSourceAt();
      const j = this.selected;
      [arr[j], arr[i]] = [arr[i], arr[j]];
      this.cells[j].classList.remove('selected');
      this.selected = null;
      this.render();
      this.onChange?.();
    } catch (err) {
      console.error('[grid] cell click failed:', err);
    }
  }

  /** Redraw cell text from the current `sourceAt` array. */
  render() {
    try {
      const arr = this.getSourceAt();
      if (!Array.isArray(arr)) {
        console.error('[grid] getSourceAt returned non-array:', arr);
        return;
      }
      for (let i = 0; i < TOTAL_CELLS; i++) {
        this.cells[i].textContent = String(arr[i] ?? '');
        this.cells[i].classList.toggle('selected', i === this.selected);
      }
    } catch (err) {
      console.error('[grid] render failed:', err);
    }
  }

  /** Cancel any pending selection. */
  clearSelection() {
    if (this.selected !== null) {
      this.cells[this.selected].classList.remove('selected');
      this.selected = null;
    }
  }
}