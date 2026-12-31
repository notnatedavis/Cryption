# To Do :
- Log all valid existing file types (imgs,vids,audio,txt)
- log which ones are worth the effort to include
- Update ProjStructLOC
- Encrypt & Decrypt (should allow .cvl input -> .cvl output) and only Transcript allows .cvl input -> .webm output
- .cvl to .wav regardless of processing times (encode/decode) & wav duration

---
### Issues To Fix :
- P0-1 — Compress + Audio output is semantically broken
mode: 'compress' skips permutation and distortion and re-encodes for size. If outputFormat === 'audio', the pipeline routes to runAudioEncode, which wraps the JPEG/WebM in a WAV — the file is now larger than the original, the exact opposite of the goal. Compress mode should never offer Audio output.

Fix — in modeControls.setMode (modeControls.js):

javascript
function setMode(mode, { silent = false } = {}) {
  state.mode = mode;
  if (!silent) state.invalidate();

  for (const el of [els.modeEncrypt, els.modeDecrypt, els.modeCompress, els.modeTranscript]) {
    el.classList.toggle('active', el.dataset.mode === mode);
  }

  const showGrid       = mode === 'encrypt' || mode === 'decrypt';
  const showCompress   = mode === 'compress';
  const showTranscript = mode === 'transcript';

  els.gridPanel.style.display          = showGrid       ? '' : 'none';
  els.compressControls.style.display   = showCompress   ? '' : 'none';
  els.transcriptControls.style.display = showTranscript ? '' : 'none';

  // Output-format group: hidden entirely in transcript mode (it has its own
  // output type); audio button disabled in compress mode (defeats the purpose).
  els.outputFormat.style.display = showTranscript ? 'none' : 'inline-flex';
  els.outputAudio.disabled = mode === 'compress';

  // If the current output format is no longer valid, coerce to image.
  if (mode === 'compress' && state.outputFormat === 'audio') {
    setOutputFormat('image');
  }
}

- P0-2 — mulMod with amount 0 silently zeroes every pixel
(v * 0) & 0xFF === 0 on encrypt and (v * MUL_INV_TABLE[0]) & 0xFF === 0 on decrypt — the round-trip looks valid but the image is all black. validateDistortion correctly rejects even amounts (including 0) for mulMod, but nothing calls it. A user who picks Multiply and leaves the amount at 0 produces an unrecoverable image.

Fix — add the guard from §2.3 to imageProcessor.js and videoProcessor.js. This also catches out-of-range amounts (> 255) and unknown types that bypass the UI.

- P1-3 — Video preview renders a black frame
loadVideo resolves on loadedmetadata, but drawImage(video, …) on an element that has only fired metadata (no decoded frame yet) draws black in Chrome, Firefox, and Safari. The user sees a black square in #preview-canvas for every video they upload until they click Process.

Fix — in media/helpers.js, wait for loadeddata (fires after the first frame is decoded) instead of loadedmetadata:

javascript
export function loadVideo(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;

    // loadeddata fires after the first frame is decoded — drawImage on a
    // video that has only fired loadedmetadata paints black.
    video.onloadeddata = () => resolve(video);
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode video'));
    };

    video.src = url;
  });
}
loadVideoMeta (which only needs dimensions) can keep loadedmetadata — it's the right event there. (This also benefits processVideo, which draws a frame immediately after loadVideo.)

- P1-4 — stillFrameVideo uses a dynamic import for no reason
media/videoProcessor.js has import { loadVideo, seekVideo } from './helpers.js' at the top, then stillFrameVideo does const { loadImage } = await import('./helpers.js'). No circular dependency exists — helpers.js never imports from videoProcessor.js.

Fix — collapse to a single static import:

javascript
import { loadImage, loadVideo, seekVideo } from './helpers.js';
…and delete the await import(...) line inside stillFrameVideo. This also removes one async hop from the image→video path.

- P1-5 — Transcript folder upload bypasses state.invalidate()
runFolderToVideo writes state.result directly and enables the download button. If a previous state.result exists (e.g., from a prior transcript-image run), the user briefly sees a stale download button state until the next action. Worse: nothing sets state.file after a folder upload, so a subsequent Process click silently no-ops (which is correct but surprising).

Fix — invalidate at the top of the function so the download button clears immediately and any prior result is discarded:

javascript
export async function runFolderToVideo(files) {
  if (!files.length) return;
  state.invalidate();                     // clear any prior result
  // …rest unchanged…
}
Optionally add a toast/flash on the folder button to confirm the action started — right now the user gets no feedback until the WebM lands.

- P2-6 — Clipboard doesn't carry invertColors
The clipboard payload was specified as perm alone when distortion is none, and { perm, distortion } otherwise. invertColors is not included. That means sharing a "key" over the clipboard silently loses the invert flag; the recipient must remember to toggle it. Round-trip via WAV does preserve it (v1/v2 header bit), so the two transports disagree.

This is a design choice, not a bug — but the asymmetry will confuse users. Two options:

Match WAV: always emit { perm, invertColors, distortion } in v2, keep bare-array as the legacy read path. One boolean, negligible size.

Document the gap: leave as-is and note in the grid hint that invert is per-session.

If you pick the first, the v2 paste path already validates data.distortion — just add state.invertColors = !!data.invertColors and sync els.invertColorsBtn.classList. Half a line.

- P2-7 — initState and initModeControls are order-coupled
main.js currently runs initState() then initModeControls(), and initModeControls calls setMode(state.mode, { silent: true }) to sync panels. This works at boot, but if initState() is ever called again post-boot (e.g., a reset button), state.mode snaps back to 'encrypt' while #grid-panel / #compress-controls / #transcript-controls keep their old visibility — the panel and state diverge.

Fix — either (a) have initState also fire setMode(state.mode, { silent: true }) after resetting (requires importing setMode, which is currently module-private — export it), or (b) accept the constraint and document it. Since there's no reset button today, this is latent — flag it so it doesn't bite when one is added.

