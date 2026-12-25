//   js/modem.worker.js
//   Runs the FSK modem + framing + WAV codec off the main thread.

import { bytesToSamples, samplesToBytes } from './modem.js';
import { encodeWav }   from './wavEncoder.js';
import { decodeWav }   from './wavDecoder.js';
import { packFrame, unpackFrame } from './framing.js';

self.onmessage = (e) => {
  const { id, action, data } = e.data;
  try {
    if (action === 'encode') {
      const framed  = packFrame(data.payloadBytes, { invertColors: data.invertColors });
      const samples = bytesToSamples(framed);
      const blob    = encodeWav(samples, 48000);
      self.postMessage({ id, ok: true, blob });
    } else if (action === 'decode') {
      const { samples, sampleRate } = decodeWav(data.wavBuffer);
      if (sampleRate !== 48000) {
        throw new Error(`Unsupported sample rate ${sampleRate} (need 48000 Hz)`);
      }
      const bytes  = samplesToBytes(samples);
      const result = unpackFrame(bytes);
      if (!result.valid) throw new Error(result.error);
      const payload = result.payload;
      self.postMessage(
        { id, ok: true, payloadBytes: payload, invertColors: result.invertColors },
        [payload.buffer]
      );
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: err.message });
  }
};