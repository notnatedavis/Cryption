//   js/app/preview/state.js
//   Shared mutable state for the preview pipeline
//
//   Extracted from index.js so playback.js and render.js can read the
//   cached source and work canvases without a circular dependency on the
//   public API module

export const previewState = {
  cachedSource:   null,
  cachedFileType: null,

  workSrcCanvas: null,
  workDstCanvas: null,

  isPlaying:   false,
  cancelFrame: null,
  clickBound:  false,
};