//   js/media/video/webm.js
//   .cvl → playable .webm via MediaRecorder
//
//   Decodes frames from a .cvl container one at a time and pipes them
//   through a canvas-backed MediaRecorder. The output plays in any modern
//   browser — the trade-off is that MediaRecorder encodes VP8/VP9 lossily,
//   so the result is not bit-identical to the .cvl source. Use the .cvl
//   itself when losslessness is required

import { decodeLosslessVideo } from '@/core/losslessVideo.js';
import { logDebug } from '@/app/log.js';

/**
 * Convert a .cvl lossless archive to a .webm video (lossy)
 *
 * @param {Blob} cvlBlob
 * @param {number} fps
 * @param {(percent: number) => void} [onProgress]  0–100
 * @returns {Promise<Blob>}
 */
export async function cvlToWebm(cvlBlob, fps, onProgress) {
  logDebug('video', 'cvlToWebm started', { fps });

  let canvas = null, ctx = null;
  let stream = null, recorder = null;
  let mime = null;
  const chunks = [];
  let doneResolve;
  const done = new Promise((r) => { doneResolve = r; });

  let total = 0;

  for await (const { imageData, index, total: t } of decodeLosslessVideo(cvlBlob)) {
    if (!canvas) {
      total = t;
      canvas = document.createElement('canvas');
      canvas.width = imageData.width;
      canvas.height = imageData.height;
      ctx = canvas.getContext('2d');
      stream = canvas.captureStream(fps);
      mime = pickMime();
      recorder = new MediaRecorder(stream, { mimeType: mime });
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => doneResolve(new Blob(chunks, { type: mime }));
      recorder.start();
      logDebug('video', 'cvlToWebm recorder started', {
        width: canvas.width, height: canvas.height, mime,
      });
    }

    ctx.putImageData(imageData, 0, 0);

    if (onProgress && total) {
      try { onProgress(((index + 1) / total) * 100); } catch { /* best-effort */ }
    }

    await new Promise((r) => setTimeout(r, 1000 / fps));
  }

  // Flush final frame
  await new Promise((r) => setTimeout(r, 1000 / fps));

  if (recorder) recorder.stop();
  const blob = await done;
  if (stream) stream.getTracks().forEach((t) => t.stop());

  logDebug('video', 'cvlToWebm complete', { bytes: blob.size });
  return blob;
}

/**
 * Pick the highest-quality WebM codec the browser's MediaRecorder
 * supports, falling back to the base `video/webm` MIME
 *
 * @returns {string}
 */
function pickMime() {
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return 'video/webm';
}