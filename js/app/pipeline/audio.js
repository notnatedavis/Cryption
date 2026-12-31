//   js/app/pipeline/audio.js
//   Audio transport — WAV in / out via the FSK modem
//
//   Encode (input = image/video, outputFormat = audio) :
//     1. Encrypt the input (processImage/processVideo, mode = encrypt)
//     2. Pack the result into a v2 frame — invert + distortion in the header
//     3. Encode frame bytes → PCM samples via the modem worker
//     4. Wrap samples in a WAV blob
//
//   Decode (input = WAV) :
//     1. Parse WAV → samples → bytes via the modem worker
//     2. Unpack the frame — header invert / distortion are authoritative
//     3. Route the payload (image / video / .cvl) through the matching handler
//     4. Output the processed image / video / .cvl
//
//   Audio encode ALWAYS encrypts; audio decode ALWAYS decrypts. The audio
//   transport is a symmetric wrapper — direction is determined by the input,
//   not by the user's mode toggle.
//
//   .cvl payloads (from Transcript mode's .cvl → .wav) are packed as-is
//   with no additional encryption — the .cvl is already a container. The
//   decode path recognises ZIP magic and outputs the .cvl untouched.
//
//   PAYLOAD LIMIT
//   -------------
//   20 MB. The FSK modem expands a payload by 80× (4 symbols/byte ×
//   10 samples/symbol × 2 bytes/sample = 80 bytes of Int16Array per
//   payload byte), so 20 MB → 1.6 GB of samples and a ~4.85-hour WAV.
//   That is the practical ceiling for an in-memory Int16Array: the
//   theoretical max is ~26.8 MB (V8's 2 GB ArrayBuffer cap ÷ 80), but
//   a 2 GB allocation is fragile under memory pressure. 20 MB leaves
//   ~400 MB of headroom and is comfortable on any 64-bit system with
//   ≥4 GB RAM. Do not raise without switching to a streaming WAV writer.

import { state } from '@/app/state.js';
import { els } from '@/ui/elements.js';
import { decodeWav } from '@/core/wavDecoder.js';
import { encodeWav } from '@/core/wavEncoder.js';
import { packFrame, unpackFrame, detectPayloadType } from '@/core/framing.js';
import { modemEncode, modemDecode } from '@/app/modemClient.js';
import { processImage } from '@/media/imageProcessor.js';
import { processVideo } from '@/media/videoProcessor.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';

export const AUDIO_PAYLOAD_LIMIT = 60 * 1024 * 1024; // 60 MB

/**
 * Encode an image/video into WAV transport
 */
export async function runAudioEncode() {
  // 1. Produce the payload — always encrypt
  let payload;
  if (state.fileType === 'image') {
    payload = await processImage(state.file, {
      sourceAt: state.grid,
      mode: 'encrypt',
      invertColors: state.invertColors,
      distortion: state.distortion,
      quality: state.quality,
      asJpeg: false,
    });
  } else if (state.fileType === 'video') {
    showProgress(0);
    try {
      payload = await processVideo(state.file, {
        sourceAt: state.grid,
        mode: 'encrypt',
        invertColors: state.invertColors,
        distortion: state.distortion,
        onProgress: updateProgress,
      });
    } finally {
      hideProgress();
    }
  } else {
    throw new Error(`Audio output requires an image or video input (got ${state.fileType})`);
  }

  if (payload.size > AUDIO_PAYLOAD_LIMIT) {
    throw new Error(
      `Payload is ${(payload.size / (1024 * 1024)).toFixed(1)} MB — `
      + `exceeds the ${AUDIO_PAYLOAD_LIMIT / (1024 * 1024)} MB WAV transport limit`,
    );
  }

  // 2. Pack into frame
  const payloadBytes = new Uint8Array(await payload.arrayBuffer());
  const frame = packFrame(payloadBytes, {
    invertColors: state.invertColors,
    distortion: state.distortion,
  });

  // 3. Encode via modem (progress 0–80%)
  showProgress(0);
  try {
    const samples = await modemEncode(frame, (p) => updateProgress(p * 0.8));

    // 4. Wrap in WAV (80–100%)
    const wav = encodeWav(samples, 48000);
    updateProgress(100);

    state.result = { blob: wav, filename: makeName('wav') };
    els.downloadBtn.disabled = false;
  } finally {
    hideProgress();
  }
}

/**
 * Decode a WAV transport file into the wrapped image / video / .cvl
 */
export async function runAudioDecode() {
  showProgress(0);
  try {
    // 1. WAV → samples → bytes (progress 0–70%)
    const buf = await state.file.arrayBuffer();
    const { samples } = decodeWav(buf);
    const bytes = await modemDecode(samples, (p) => updateProgress(p * 0.7));

    // 2. Unpack frame
    const frame = unpackFrame(bytes);
    if (!frame.valid) throw new Error(frame.error);

    // 3. Detect payload type
    const payloadType = detectPayloadType(frame.payload);
    if (payloadType === 'unknown') {
      throw new Error('Unrecognised payload inside WAV');
    }

    // 4. Route through the matching handler
    const payloadBlob = new Blob([frame.payload]);
    const opts = {
      sourceAt: state.grid,
      mode: 'decrypt',
      invertColors: frame.invertColors,
      distortion: frame.distortion,
      quality: state.quality,
    };

    let outBlob, ext;
    if (payloadType === 'cvl') {
      // .cvl payload — output as-is. The .cvl was packed with no additional
      // encryption (Transcript .cvl → .wav), so no decryption is needed.
      outBlob = payloadBlob;
      ext = 'cvl';
      updateProgress(100);
    } else if (payloadType === 'image') {
      outBlob = await processImage(payloadBlob, opts);
      ext = 'png';
      updateProgress(100);
    } else {
      outBlob = await processVideo(payloadBlob, {
        ...opts,
        onProgress: (p) => updateProgress(70 + p * 0.3),
      });
      ext = 'webm';
    }

    state.result = { blob: outBlob, filename: makeName(ext) };
    els.downloadBtn.disabled = false;
  } finally {
    hideProgress();
  }
}

function makeName(ext) {
  const base = (state.file?.name || 'output').replace(/\.[^.]+$/, '');
  return `${base}.${ext}`;
}