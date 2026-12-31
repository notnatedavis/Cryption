//   js/core/wavEncoder.js
//   Int16 PCM samples → RIFF/WAVE Blob (mono, 16-bit)
//
//   The 44-byte header is written into its own ArrayBuffer and the sample
//   data is referenced via a Uint8Array view of the Int16Array's underlying
//   buffer. Blob concatenation holds references — it does not duplicate the
//   sample bytes. For a 20 MB payload the samples are ~1.6 GB; the previous
//   implementation copied that entire buffer into a fresh ArrayBuffer via
//   `new Int16Array(buffer, 44).set(samples)`, doubling peak memory during
//   WAV creation.

/**
 * @param {Int16Array} samples
 * @param {number} [sampleRate=48000]
 * @returns {Blob}
 */
export function encodeWav(samples, sampleRate = 48000) {
  const dataSize = samples.length * 2;

  // Header only — 44 bytes.
  const headerBuf = new ArrayBuffer(44);
  const view = new DataView(headerBuf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);             // fmt chunk size
  view.setUint16(20, 1, true);              // PCM
  view.setUint16(22, 1, true);              // mono
  view.setUint32(24, sampleRate, true);     // sample rate
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true);              // block align
  view.setUint16(34, 16, true);             // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  // Sample bytes as a Uint8Array view — references the samples' buffer
  // (zero-copy; Blob concatenation does not duplicate it).
  const sampleBytes = new Uint8Array(
    samples.buffer,
    samples.byteOffset,
    samples.byteLength,
  );

  return new Blob([headerBuf, sampleBytes], { type: 'audio/wav' });
}