//   js/core/modem.js
//   4-FSK modem for audio transport of byte payloads
//
//   Parameters:
//     Sample rate       48000 Hz
//     Symbols/sec       4800    (10 samples per symbol)
//     Modulation        4-FSK   (2 bits/symbol → 9600 bps)
//     Tones             2400, 7200, 12000, 16800 Hz
//                       — spaced exactly fs/N → perfectly orthogonal
//     Preamble          64 symbols of alternating tone 0 / tone 1
//
//   Detection uses Goertzel at arbitrary frequency (not restricted to
//   DFT bins), but because spacing is exactly fs/N the response to the
//   adjacent tone is zero.
//
//   Progress reporting: bytesToSamples / samplesToBytes accept an optional
//   onProgress(percent) callback. It fires ~100 times over the payload
//   (preamble is fast and not reported). The worker forwards these to the
//   main thread so the footer bar tracks large payloads.

export const SAMPLE_RATE       = 48000;
export const SAMPLES_PER_SYMBOL = 10;
export const SYMBOLS_PER_BYTE   = 4;
export const PREAMBLE_SYMBOLS   = 64;

const TONE_FREQS = [2400, 7200, 12000, 16800];
const AMPLITUDE  = 26000; // ~0.8 × 32767

const TONES = TONE_FREQS.map((freq) => {
  const out = new Int16Array(SAMPLES_PER_SYMBOL);
  const w = (2 * Math.PI * freq) / SAMPLE_RATE;
  for (let i = 0; i < SAMPLES_PER_SYMBOL; i++) {
    out[i] = Math.round(AMPLITUDE * Math.sin(w * i));
  }
  return out;
});

/**
 * Convert bytes → Int16 PCM samples (with preamble prepended)
 *
 * @param {Uint8Array} bytes
 * @param {(percent: number) => void} [onProgress]
 * @returns {Int16Array}
 */
export function bytesToSamples(bytes, onProgress) {
  const totalSymbols = PREAMBLE_SYMBOLS + bytes.length * SYMBOLS_PER_BYTE;
  const out = new Int16Array(totalSymbols * SAMPLES_PER_SYMBOL);
  let off = 0;

  // Preamble: alternating tone 0 / tone 1
  for (let i = 0; i < PREAMBLE_SYMBOLS; i++) {
    out.set(TONES[i % 2], off);
    off += SAMPLES_PER_SYMBOL;
  }

  // Payload: 4 symbols per byte, 2 bits each
  const reportEvery = Math.max(1, Math.floor(bytes.length / 100));
  for (let b = 0; b < bytes.length; b++) {
    const byte = bytes[b];
    for (let s = 0; s < SYMBOLS_PER_BYTE; s++) {
      out.set(TONES[(byte >> (s * 2)) & 0x3], off);
      off += SAMPLES_PER_SYMBOL;
    }
    if (onProgress && (b % reportEvery) === 0) {
      onProgress((b / bytes.length) * 100);
    }
  }
  if (onProgress) onProgress(100);

  return out;
}

function goertzel(samples, start, length, freq) {
  const w = (2 * Math.PI * freq) / SAMPLE_RATE;
  const coeff = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < length; i++) {
    const s0 = samples[start + i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
}

function detectSymbol(samples, start) {
  let bestIdx = 0, bestEnergy = -Infinity;
  for (let i = 0; i < TONE_FREQS.length; i++) {
    const e = goertzel(samples, start, SAMPLES_PER_SYMBOL, TONE_FREQS[i]);
    if (e > bestEnergy) { bestEnergy = e; bestIdx = i; }
  }
  return bestIdx;
}

function findPreamble(samples) {
  const preambleLen = PREAMBLE_SYMBOLS * SAMPLES_PER_SYMBOL;
  const maxStart    = Math.min(samples.length - preambleLen, SAMPLE_RATE);
  if (maxStart < 0) return -1;

  const threshold = Math.floor(PREAMBLE_SYMBOLS * 0.9);

  for (let offset = 0; offset <= maxStart; offset += SAMPLES_PER_SYMBOL) {
    let score = 0;
    for (let i = 0; i < PREAMBLE_SYMBOLS; i++) {
      if (detectSymbol(samples, offset + i * SAMPLES_PER_SYMBOL) === (i % 2)) {
        score++;
      }
      // early exit if even perfect remaining symbols can't reach threshold
      if (score + (PREAMBLE_SYMBOLS - i - 1) < threshold) break;
    }
    if (score >= threshold) return offset;
  }
  return -1;
}

/**
 * Convert Int16 PCM samples → bytes
 *
 * @param {Int16Array} samples
 * @param {(percent: number) => void} [onProgress]
 * @returns {Uint8Array}
 */
export function samplesToBytes(samples, onProgress) {
  const start = findPreamble(samples);
  if (start < 0) {
    throw new Error('Preamble not found — not a valid Cryption audio file');
  }

  const dataStart = start + PREAMBLE_SYMBOLS * SAMPLES_PER_SYMBOL;
  const availableSymbols = Math.floor((samples.length - dataStart) / SAMPLES_PER_SYMBOL);
  const numBytes = Math.floor(availableSymbols / SYMBOLS_PER_BYTE);

  const out = new Uint8Array(numBytes);
  const reportEvery = Math.max(1, Math.floor(numBytes / 100));
  for (let b = 0; b < numBytes; b++) {
    let byte = 0;
    for (let s = 0; s < SYMBOLS_PER_BYTE; s++) {
      const pos = dataStart + (b * SYMBOLS_PER_BYTE + s) * SAMPLES_PER_SYMBOL;
      byte |= detectSymbol(samples, pos) << (s * 2);
    }
    out[b] = byte;
    if (onProgress && (b % reportEvery) === 0) {
      onProgress((b / numBytes) * 100);
    }
  }
  if (onProgress) onProgress(100);

  return out;
}