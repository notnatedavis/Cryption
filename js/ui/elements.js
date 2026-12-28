//   js/ui/elements.js
//   Centralised DOM element references — queried once at module load.
//   Every UI module imports from here rather than re-querying the DOM.
//
//   Naming mirrors index.html ids (camelCased). The `.mode-btn` class is
//   shared between mode toggles, output-format toggles, and distortion-type
//   toggles, so individual ids / data-attributes are referenced rather than
//   a single class selector.

export const els = {
  // Mode toggles (header)
  modeEncrypt:    document.getElementById('mode-encrypt'),
  modeDecrypt:    document.getElementById('mode-decrypt'),
  modeCompress:   document.getElementById('mode-compress'),
  modeTranscript: document.getElementById('mode-transcript'),

  // Grid panel
  gridPanel: document.getElementById('grid-panel'),
  grid:      document.getElementById('grid'),
  gridHint:  document.getElementById('grid-hint'),

  // Grid actions
  resetGridBtn:    document.getElementById('reset-grid-btn'),
  copyPermBtn:     document.getElementById('copy-perm-btn'),
  pastePermBtn:    document.getElementById('paste-perm-btn'),
  shuffleGridBtn:  document.getElementById('shuffle-grid-btn'),
  invertColorsBtn: document.getElementById('invert-colors-btn'),

  // Distortion controls
  distortionControls:    document.getElementById('distortion-controls'),
  distortionTypes:       document.getElementById('distortion-types'),
  distortionTypeBtns:    Array.from(
    document.querySelectorAll('#distortion-types [data-distortion]'),
  ),
  distortionAmountRow:   document.getElementById('distortion-amount-row'),
  distortionAmount:      document.getElementById('distortion-amount'),
  distortionAmountValue: document.getElementById('distortion-amount-value'),

  // File input
  dropZone:  document.getElementById('drop-zone'),
  fileInput: document.getElementById('file-input'),

  // Compress controls
  compressControls: document.getElementById('compress-controls'),
  compressQuality:  document.getElementById('compress-quality'),
  qualityValue:     document.getElementById('quality-value'),
  sizeEstimate:     document.getElementById('size-estimate'),
  origSize:         document.getElementById('orig-size'),
  estSize:          document.getElementById('est-size'),

  // Transcript controls
  transcriptControls:    document.getElementById('transcript-controls'),
  transcriptFolderBtn:   document.getElementById('transcript-folder-btn'),
  transcriptFolderInput: document.getElementById('transcript-folder-input'),
  transcriptHint:        document.getElementById('transcript-hint'),

  // Preview
  fileInfo:      document.getElementById('file-info'),
  previewCanvas: document.getElementById('preview-canvas'),
  errorMessage:  document.getElementById('error-message'),

  // Output format
  outputFormat: document.getElementById('output-format'),
  outputImage:  document.getElementById('output-image'),
  outputVideo:  document.getElementById('output-video'),
  outputAudio:  document.getElementById('output-audio'),

  // Footer
  processBtn:  document.getElementById('process-btn'),
  downloadBtn: document.getElementById('download-btn'),

  // Video processing progress
  progress:      document.getElementById('progress'),
  progressFill:  document.getElementById('progress-fill'),
  progressLabel: document.getElementById('progress-label'),
};

/**
 * Display an error message. Pass an empty string to clear
 *
 * @param {string} msg
 */
export function showError(msg) {
  if (!els.errorMessage) return;
  els.errorMessage.textContent = msg || '';
}

/**
 * Display a transient status message on a button without losing its label
 *
 * @param {HTMLElement} btn
 * @param {string} label
 */
export function flashButton(btn, label) {
  const original = btn.textContent;
  btn.textContent = label;
  setTimeout(() => { btn.textContent = original; }, 1200);
}