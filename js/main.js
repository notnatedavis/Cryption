//   js/main.js
//   Entry point — wires together grid, file handler and processors
//
//   On load the example image at `public/assets/Example1.jpg` is fetched and
//   treated as if the user had uploaded it, so the tool is immediately usable
//   A user upload before the fetch completes takes precedence

// ----- Imports -----
import { Grid } from './grid.js';
import { FileHandler } from './fileHandler.js';
import { processImage } from './imageProcessor.js';
import { processVideo } from './videoProcessor.js';
import { invertPermutation, isValidPermutation } from './permutation.js';

// ----- DOM references -----
const $ = (id) => document.getElementById(id);

const els = {
  grid:             $('grid'),
  dropZone:         $('drop-zone'),
  fileInput:        $('file-input'),
  fileInfo:         $('file-info'),
  previewCanvas:    $('preview-canvas'),
  errorMessage:     $('error-message'),
  processBtn:       $('process-btn'),
  downloadBtn:      $('download-btn'),
  resetGridBtn:     $('reset-grid-btn'),
  copyPermBtn:      $('copy-perm-btn'),
  pastePermBtn:     $('paste-perm-btn'),
  shuffleGridBtn:   $('shuffle-grid-btn'),
  invertColorsBtn:  $('invert-colors-btn'),
  gridHint:         $('grid-hint'),
  modeEncrypt:      $('mode-encrypt'),
  modeDecrypt:      $('mode-decrypt'),
};

// ----- Runtime state -----
let mode = 'encrypt';              // 'encrypt' | 'decrypt'
let currentFile = null;            // File | null
let currentFileType = null;        // 'image' | 'video' | null
let processedResult = null;        // { type, canvas? , blob? } | null
let videoPreviewEl = null;         // <video> element in preview area, if any
let invertColors = false;          // mirror of the Invert Colors toggle

// ----- GRID -----

const grid = new Grid(els.grid, {
  onChange: () => {
    updateGridControls();
    invalidateResult();
  },
});

els.resetGridBtn.addEventListener('click', () => {
  grid.reset();
  updateGridControls();
  invalidateResult();
});

els.copyPermBtn.addEventListener('click', async () => {
  // Clipboard format is "perm" (source→target), which is the inverse of
  // the grid's internal sourceAt array
  const perm = invertPermutation(grid.getSourceAt());

  try {
    await navigator.clipboard.writeText(JSON.stringify(perm));
    els.copyPermBtn.textContent = 'Copied ✓';
    setTimeout(() => (els.copyPermBtn.textContent = 'Copy Permutation'), 1200);
  } catch {
    els.errorMessage.textContent =
      'Clipboard unavailable — copy manually from the code block.';
  }
});

els.pastePermBtn.addEventListener('click', () => {
  const input = window.prompt(
    'Paste permutation JSON (array of 64 source→target indices):'
  );
  if (input === null || input.trim() === '') return;

  try {
    const parsed = JSON.parse(input);

    if (!isValidPermutation(parsed)) {
      els.errorMessage.textContent =
        'Invalid permutation — must be 64 unique integers 0–63.';
      return;
    }

    els.errorMessage.textContent = '';

    // Clipboard copy uses perm format (source→target); grid state is
    // sourceAt (the inverse)
    grid.setSourceAt(invertPermutation(parsed));
  } catch (err) {
    els.errorMessage.textContent = `Could not parse permutation: ${err.message}`;
  }
});

els.shuffleGridBtn.addEventListener('click', () => {
  grid.shuffle();
});

els.invertColorsBtn.addEventListener('click', () => {
  invertColors = !invertColors;
  els.invertColorsBtn.classList.toggle('active', invertColors);
  invalidateResult();
});

// ----- FILE HANDLER -----

const fileHandler = new FileHandler({
  dropZone: els.dropZone,
  fileInput: els.fileInput,
  onFile: async ({ file, type, error }) => {
    if (error) {
      els.errorMessage.textContent = error;
      return;
    }

    currentFile = file;
    currentFileType = type;
    els.errorMessage.textContent = '';
    invalidateResult();
    els.processBtn.disabled = false;

    await showFilePreview(file, type);
  },
});

// ----- MODE TOGGLE -----

els.modeEncrypt.addEventListener('click', () => setMode('encrypt'));
els.modeDecrypt.addEventListener('click', () => setMode('decrypt'));

/**
 * Switch encryption mode and refresh UI hints
 * 
 * @param {'encrypt'|'decrypt'} newMode
 */
function setMode(newMode) {
  mode = newMode;

  els.modeEncrypt.classList.toggle('active', mode === 'encrypt');
  els.modeDecrypt.classList.toggle('active', mode === 'decrypt');

  els.gridHint.textContent =
    mode === 'encrypt'
      ? 'Each cell shows which source tile lands here after the shuffle. Click two cells to swap them.'
      : 'Set the grid to the same pattern used for encryption. Click two cells to swap them.';

  invalidateResult();
}

// ----- PROCESS -----

els.processBtn.addEventListener('click', async () => {
  if (!currentFile) return;

  els.processBtn.disabled = true;
  els.processBtn.textContent = 'Processing…';
  els.errorMessage.textContent = '';
  invalidateResult();

  try {
    const sourceAt = grid.getSourceAt();

    if (currentFileType === 'image') {
      const result = await processImage(currentFile, sourceAt, mode, invertColors);
      showProcessedImage(result);
      processedResult = { type: 'image', canvas: result.canvas };
    } else {
      const result = await processVideo(
        currentFile,
        sourceAt,
        mode,
        (p) => {
          els.processBtn.textContent = `Processing… ${Math.round(p * 100)}%`;
        },
        invertColors
      );
      showProcessedVideo(result.blob);
      processedResult = { type: 'video', blob: result.blob };
    }

    els.downloadBtn.disabled = false;
  } catch (err) {
    els.errorMessage.textContent = `Processing failed: ${err.message}`;
  } finally {
    els.processBtn.disabled = false;
    els.processBtn.textContent = 'Process';
  }
});

// ----- DOWNLOAD -----

els.downloadBtn.addEventListener('click', () => {
  if (!processedResult) return;

  const prefix = mode === 'encrypt' ? 'encrypted_' : 'decrypted_';
  const baseName = currentFile.name.replace(/\.[^.]+$/, '');

  if (processedResult.type === 'image') {
    processedResult.canvas.toBlob((blob) => {
      downloadBlob(blob, `${prefix}${baseName}.png`);
    }, 'image/png');
  } else {
    downloadBlob(processedResult.blob, `${prefix}${baseName}.webm`);
  }
});

/**
 * Trigger a browser download for a Blob
 * 
 * @param {Blob} blob
 * @param {string} filename
 */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ----- PREVIEW -----                                                             

/**
 * Show a preview of a chosen file (image → canvas, video → <video>)
 * 
 * @param {File} file
 * @param {'image'|'video'} type
 */
async function showFilePreview(file, type) {
  els.previewCanvas.style.display = 'none';
  if (videoPreviewEl) {
    videoPreviewEl.remove();
    videoPreviewEl = null;
  }

  if (type === 'image') {
    const img = await loadImageFromFile(file);
    displayImageOnCanvas(img);
    els.fileInfo.textContent = `${file.name} · ${img.naturalWidth}×${img.naturalHeight}`;
    els.fileInfo.style.display = 'block';
  } else {
    videoPreviewEl = document.createElement('video');
    videoPreviewEl.src = URL.createObjectURL(file);
    videoPreviewEl.controls = true;
    videoPreviewEl.muted = true;
    els.previewCanvas.parentElement.appendChild(videoPreviewEl);

    await new Promise((r) => (videoPreviewEl.onloadedmetadata = r));

    els.fileInfo.textContent =
      `${file.name} · ${videoPreviewEl.videoWidth}×${videoPreviewEl.videoHeight} · ` +
      `${videoPreviewEl.duration.toFixed(1)}s`;
    els.fileInfo.style.display = 'block';
  }
}

/**
 * Draw an image into the preview canvas, scaled to fit
 * 
 * @param {HTMLImageElement} img
 */
function displayImageOnCanvas(img) {
  const c = els.previewCanvas;
  const scale = Math.min(1, 800 / img.naturalWidth, 600 / img.naturalHeight);
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.style.display = 'block';
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
}

/**
 * Replace the preview area with the processed image canvas.
 * @param {{canvas: HTMLCanvasElement, width: number, height: number}} result
 */
function showProcessedImage(result) {
  if (videoPreviewEl) {
    videoPreviewEl.remove();
    videoPreviewEl = null;
  }

  const c = els.previewCanvas;
  c.width = result.width;
  c.height = result.height;
  c.style.display = 'block';
  c.getContext('2d').drawImage(result.canvas, 0, 0);
}

/**
 * Replace the preview area with a <video> showing the processed blob
 * 
 * @param {Blob} blob
 */
function showProcessedVideo(blob) {
  els.previewCanvas.style.display = 'none';
  if (videoPreviewEl) videoPreviewEl.remove();

  videoPreviewEl = document.createElement('video');
  videoPreviewEl.src = URL.createObjectURL(blob);
  videoPreviewEl.controls = true;
  videoPreviewEl.muted = true;
  els.previewCanvas.parentElement.appendChild(videoPreviewEl);
}

/**
 * Load a File into an HTMLImageElement
 * 
 * @param {File} file
 * @returns {Promise<HTMLImageElement>}
 */
function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = URL.createObjectURL(file);
  });
}

// ----- EXAMPLE IMAGE -----

/**
 * Fetch the bundled example image and present it as if the user had uploaded
 * it. Uses `import.meta.env.BASE_URL` so it resolves correctly under the
 * configured Vite base (e.g. `/Cryption/` in production)
 *
 * Notes:
 *  - Skipped if the user has already selected a file
 *  - Non-fatal on failure — user can still upload their own file
 */
async function loadExampleImage() {
  if (currentFile) return;

  try {
    const url = `${import.meta.env.BASE_URL}assets/Example1.jpg`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const blob = await response.blob();

    // User might have dropped a file while fetching — don't clobber
    if (currentFile) return;

    const file = new File([blob], 'Example1.jpg', {
      type: blob.type || 'image/jpeg',
    });

    currentFile = file;
    currentFileType = 'image';
    els.errorMessage.textContent = '';
    invalidateResult();
    els.processBtn.disabled = false;
    await showFilePreview(file, 'image');
  } catch (err) {
    els.errorMessage.textContent = `Could not load example image: ${err.message}`;
  }
}

// ----- MISC -----

// Drop the currently processed result so Download becomes disabled again
function invalidateResult() {
  processedResult = null;
  els.downloadBtn.disabled = true;
}

// Reflect grid state in the Reset button (label + disabled)
function updateGridControls() {
  const isDefault = grid.isDefault();
  els.resetGridBtn.disabled = isDefault;
  els.resetGridBtn.textContent = isDefault ? 'Default Grid' : 'Reset to Default';
}

// ----- INIT -----

updateGridControls();
loadExampleImage();