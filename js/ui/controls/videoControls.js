//   js/ui/controls/videoControls.js
//   Wires the video FPS slider. Drives:
//     - transcript frame extraction rate (video → .txt ZIP)
//     - .cvl recompile rate (folder → .cvl)
//     - .cvl output frame rate (encrypt / decrypt of video input)

import { els } from '@/ui/elements.js';
import { state } from '@/app/state.js';

export function initVideoControls() {
  if (!els.videoFps) return;

  els.videoFps.addEventListener('input', () => {
    const fps = Number(els.videoFps.value);
    state.fps = fps;
    els.videoFpsValue.textContent = String(fps);
    state.invalidate();
  });

  els.videoFpsValue.textContent = String(state.fps);
  els.videoFps.value = String(state.fps);
}