//   js/main.js
//   Entry point — imports and wires every init function
//
//   Each init is wrapped in `safeInit` so a failure in one module cannot
//   abort the boot sequence of the others. Errors are logged to the
//   console and surfaced through the UI error banner when possible.
//
//   Module responsibilities (in execution order) :
//     state              — reset the singleton to defaults
//     modemClient        — spin up the FSK modem Web Worker
//     modeControls       — mode + output-format toggles, panel visibility
//     gridControls       — interactive 8×8 grid + copy/paste/shuffle/invert
//     distortionControls — distortion type toggle group + amount slider
//     fileControls       — drop-zone, file input, preview, folder input
//     compressControls   — quality slider + size estimate
//     download           — download button → blob save
//     process            — Process button → pipeline dispatch
//     preview            — bind click-to-play on the preview canvas
//
//   All modules import the state singleton from `@/app/state.js`; this file
//   never touches state directly.

import { initState } from '@/app/state.js';
import { initModemClient } from '@/app/modemClient.js';
import { initModeControls } from '@/ui/controls/modeControls.js';
import { initGridControls } from '@/ui/controls/gridControls.js';
import { initDistortionControls } from '@/ui/controls/distortionControls.js';
import { initFileControls } from '@/ui/controls/fileControls.js';
import { initCompressControls } from '@/ui/controls/compressControls.js';
import { initVideoControls } from '@/ui/controls/videoControls.js';
import { initDownload } from '@/app/download.js';
import { initProcess } from '@/app/pipeline/index.js';
import { initPreview, loadExampleImage } from '@/app/preview.js';
import { showError } from '@/ui/elements.js';

/**
 * Run an init function, logging and displaying any error it throws
 * Isolates failures so one broken module cannot abort the whole boot
 *
 * @param {string} name  Human-readable label for the log + banner
 * @param {() => void} fn
 */
function safeInit(name, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`[main] init "${name}" failed:`, err);
    try {
      showError(`Init failed (${name}): ${err.message || err}`);
    } catch {
      /* showError itself failed — console output is enough */
    }
  }
}

safeInit('state',              initState);
safeInit('modemClient',        initModemClient);
safeInit('modeControls',       initModeControls);
safeInit('gridControls',       initGridControls);
safeInit('distortionControls', initDistortionControls);
safeInit('fileControls',       initFileControls);
safeInit('compressControls',   initCompressControls);
safeInit('videoControls',      initVideoControls);
safeInit('download',           initDownload);
safeInit('process',            initProcess);
safeInit('preview',            initPreview);

// Async — its own try/catch lives inside loadExampleImage
loadExampleImage();