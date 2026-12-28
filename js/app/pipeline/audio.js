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
//     3. Route the payload (image / video) through the matching processor
//     4. Output the processed image / video
//
//   Audio encode ALWAYS encrypts; audio decode ALWAYS decrypts. The audio
//   transport is a symmetric wrapper — direction is determined by the input,
//   not by the user's mode toggle
//
//   Video paths show the footer progress bar (via processVideo's onProgress).

import { state } from '@/app/state.js';
import { els } from '@/ui/elements.js';
import { decodeWav } from '@/core/wavDecoder.js';
import { encodeWav } from '@/core/wavEncoder.js';
import { packFrame, unpackFrame, detectPayloadType } from '@/core/framing.js';
import { modemEncode, modemDecode } from '@/app/modemClient.js';
import { processImage } from '@/media/imageProcessor.js';
import { processVideo } from '@/media/videoProcessor.js';
import { showProgress, updateProgress, hideProgress } from '@/ui/progress.js';

const AUDIO_PAYLOAD_LIMIT = 5 * 1024 * 1024; // 5 MB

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
      `Payload is ${(payload.size / (1024 * 1024)).toFixed(1)} MB — ` +
      `exceeds the ${AUDIO_PAYLOAD_LIMIT / (1024 * 1024)} MB WAV transport limit`,
    );
  }

  // 2. Pack into frame
  const payloadBytes = new Uint8Array(await payload.arrayBuffer());
  const frame = packFrame(payloadBytes, {
    invertColors: state.invertColors,
    distortion: state.distortion,
  });

  // 3. Encode via modem
  const samples = await modemEncode(frame);

  // 4. Wrap in WAV
  const wav = encodeWav(samples, 48000);
  state.result = { blob: wav, filename: makeName('wav') };
  els.downloadBtn.disabled = false;
}

/**
 * Decode a WAV transport file into the wrapped image / video
 */
export async function runAudioDecode() {
  // 1. WAV → samples → bytes
  const buf = await state.file.arrayBuffer();
  const { samples } = decodeWav(buf);
  const bytes = await modemDecode(samples);

  // 2. Unpack frame
  const frame = unpackFrame(bytes);
  if (!frame.valid) throw new Error(frame.error);

  // 3. Detect payload type
  const payloadType = detectPayloadType(frame.payload);
  if (payloadType === 'unknown') {
    throw new Error('Unrecognised payload inside WAV');
  }

  // 4. Route through the matching processor in decrypt mode
  const payloadBlob = new Blob([frame.payload]);
  const opts = {
    sourceAt: state.grid,
    mode: 'decrypt',
    invertColors: frame.invertColors,
    distortion: frame.distortion,
    quality: state.quality,
  };

  let outBlob, ext;
  if (payloadType === 'image') {
    outBlob = await processImage(payloadBlob, opts);
    ext = 'png';
  } else {
    showProgress(0);
    try {
      outBlob = await processVideo(payloadBlob, { ...opts, onProgress: updateProgress });
    } finally {
      hideProgress();
    }
    ext = 'webm';
  }

  state.result = { blob: outBlob, filename: makeName(ext) };
  els.downloadBtn.disabled = false;
}

function makeName(ext) {
  const base = (state.file?.name || 'output').replace(/\.[^.]+$/, '');
  return `${base}.${ext}`;
}