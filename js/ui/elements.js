//   js/ui/elements.js
//   Centralised DOM element references — queried once at module load.

export const els = {
  modeEncrypt:    document.getElementById('mode-encrypt'),
  modeDecrypt:    document.getElementById('mode-decrypt'),
  modeCompress:   document.getElementById('mode-compress'),
  modeTranscript: document.getElementById('mode-transcript'),

  gridPanel: document.getElementById('grid-panel'),
  grid:      document.getElementById('grid'),
  gridHint:  document.getElementById('grid-hint'),

  resetGridBtn:    document.getElementById('reset-grid-btn'),
  copyPermBtn:     document.getElementById('copy-perm-btn'),
  pastePermBtn:    document.getElementById('paste-perm-btn'),
  shuffleGridBtn:  document.getElementById('shuffle-grid-btn'),
  invertColorsBtn: document.getElementById('invert-colors-btn'),

  distortionControls:    document.getElementById('distortion-controls'),
  distortionTypes:       document.getElementById('distortion-types'),
  distortionTypeBtns:    Array.from(
    document.querySelectorAll('#distortion-types [data-distortion]'),
  ),
  distortionAmountRow:   document.getElementById('distortion-amount-row'),
  distortionAmount:      document.getElementById('distortion-amount'),
  distortionAmountValue: document.getElementById('distortion-amount-value'),

  dropZone:  document.getElementById('drop-zone'),
  fileInput: document.getElementById('file-input'),

  compressControls: document.getElementById('compress-controls'),
  compressQuality:  document.getElementById('compress-quality'),
  qualityValue:     document.getElementById('quality-value'),
  sizeEstimate:     document.getElementById('size-estimate'),
  origSize:         document.getElementById('orig-size'),
  estSize:          document.getElementById('est-size'),

  videoControls: document.getElementById('video-controls'),
  videoFps:      document.getElementById('video-fps'),
  videoFpsValue: document.getElementById('video-fps-value'),

  transcriptControls:    document.getElementById('transcript-controls'),
  transcriptFolderBtn:   document.getElementById('transcript-folder-btn'),
  transcriptFolderInput: document.getElementById('transcript-folder-input'),
  transcriptHint:        document.getElementById('transcript-hint'),

  // Preview + remove
  fileInfo:      document.getElementById('file-info'),
  previewCanvas: document.getElementById('preview-canvas'),
  errorMessage:  document.getElementById('error-message'),
  removeFileBtn: document.getElementById('remove-file-btn'),

  outputFormat: document.getElementById('output-format'),
  outputImage:  document.getElementById('output-image'),
  outputVideo:  document.getElementById('output-video'),
  outputAudio:  document.getElementById('output-audio'),

  processBtn:  document.getElementById('process-btn'),
  downloadBtn: document.getElementById('download-btn'),

  progress:      document.getElementById('progress'),
  progressFill:  document.getElementById('progress-fill'),
  progressLabel: document.getElementById('progress-label'),
};

export function showError(msg) {
  if (!els.errorMessage) return;
  els.errorMessage.textContent = msg || '';
}

export function flashButton(btn, label) {
  const original = btn.textContent;
  btn.textContent = label;
  setTimeout(() => { btn.textContent = original; }, 1200);
}