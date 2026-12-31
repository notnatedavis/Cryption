//   js/app/pipeline/transcript/cvlMedia.js
//   .cvl → playable media artifacts (.webm, .wav)
//
//   .cvl → .webm is the ONLY transcode path in the app. Encrypt / Decrypt
//   always output .cvl (lossless) and never materialise a .webm — Transcript
//   mode is the sole file-upload consumer of .cvl input
//
//   .cvl → .wav wraps the .cvl bytes in a v2 frame (no additional encryption
//   — the .cvl is already a container) and runs them through the FSK modem
//   worker. Progress is reported from the worker during encode / decode

import { readLosslessVideoMeta } from '@/core/losslessVideo.js';
import { cvlToWebm } from '@/media/videoProcessor.js';
import { packFrame } from '@/core/framing.js';
import { modemEncode } from '@/app/modemClient.js';
import { encodeWav } from '@/core/wavEncoder.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';
import { logDebug } from '@/app/log.js';
import { state } from '@/app/state.js';
import { AUDIO_PAYLOAD_LIMIT } from '../audio.js';
import { DEFAULT_TRANSCRIPT_FPS } from './shared.js';

/**
 * Convert a .cvl file into a .wav audio transport via the FSK modem
 *
 * The .cvl bytes are packed into a v2 frame as-is (no additional
 * encryption — the .cvl is already a container). The frame is FSK-
 * modulated and wrapped in a WAV. On decode, the .cvl bytes are extracted
 * and output directly
 *
 * Payload size is checked against AUDIO_PAYLOAD_LIMIT — the resulting WAV
 * is ~80× the payload size (10 samples/symbol × 4 symbols/byte × 2
 * bytes/sample at 48 kHz), so the limit keeps memory bounded
 *
 * @param {File} file
 * @returns {Promise<Blob>}
 */
export async function cvlToWav(file) {
  const meta = await readLosslessVideoMeta(file);
  logDebug('transcript', '.cvl → .wav started', {
    name: file.name,
    frameCount: meta.frameCount,
    width: meta.width,
    height: meta.height,
  });

  const cvlBytes = new Uint8Array(await file.arrayBuffer());

  if (cvlBytes.length > AUDIO_PAYLOAD_LIMIT) {
    throw new Error(
      `.cvl is ${(cvlBytes.length / (1024 * 1024)).toFixed(1)} MB — `
      + `exceeds the ${AUDIO_PAYLOAD_LIMIT / (1024 * 1024)} MB WAV transport limit`,
    );
  }

  showProgress(0);
  try {
    const frame = packFrame(cvlBytes, {
      invertColors: false,
      distortion: { type: 'none', amount: 0 },
    });

    const samples = await modemEncode(frame, (p) => updateProgress(p * 0.8));

    const wav = encodeWav(samples, 48000);
    updateProgress(100);

    logDebug('transcript', '.cvl → .wav complete', {
      cvlBytes: cvlBytes.length,
      wavBytes: wav.size,
    });

    return wav;
  } finally {
    hideProgress();
  }
}

/**
 * Convert a .cvl file into a playable .webm
 *
 * FPS comes from the .cvl manifest when present (preserving the timing
 * baked in by the encoder), falling back to the current UI fps then the
 * transcript default. The .webm is lossy (MediaRecorder) — this is a
 * viewing/convenience artifact, not a lossless round-trip container
 *
 * @param {File} file
 * @returns {Promise<Blob>}
 */
export async function cvlFileToWebm(file) {
  logDebug('transcript', '.cvl → .webm started', { name: file.name });

  let fps;
  try {
    const meta = await readLosslessVideoMeta(file);
    fps = meta.fps || state.fps || DEFAULT_TRANSCRIPT_FPS;
  } catch {
    fps = state.fps || DEFAULT_TRANSCRIPT_FPS;
  }

  showProgress(0);
  try {
    const webm = await cvlToWebm(file, fps, updateProgress);
    logDebug('transcript', '.cvl → .webm complete', { bytes: webm.size });
    return webm;
  } finally {
    hideProgress();
  }
}