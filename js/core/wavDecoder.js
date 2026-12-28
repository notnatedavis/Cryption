//   js/core/wavDecoder.js
//   Parse a 16-bit mono PCM WAV → Int16Array of samples

/**
 * @param {ArrayBuffer} buffer
 * @returns {{samples: Int16Array, sampleRate: number}}
 */
export function decodeWav(buffer) {
  const view = new DataView(buffer);
  const u8 = new Uint8Array(buffer);
  const str = (off, len) => String.fromCharCode(...u8.subarray(off, off + len));

  if (str(0, 4) !== 'RIFF') throw new Error('Not a RIFF file');
  if (str(8, 4) !== 'WAVE') throw new Error('Not a WAVE file');

  let offset = 12;
  let fmt = null;
  let data = null;

  while (offset + 8 <= buffer.byteLength) {
    const id = str(offset, 4);
    const size = view.getUint32(offset + 4, true);

    if (id === 'fmt ') {
      fmt = {
        format:        view.getUint16(offset + 8, true),
        channels:      view.getUint16(offset + 10, true),
        sampleRate:    view.getUint32(offset + 12, true),
        bitsPerSample: view.getUint16(offset + 22, true),
      };
    } else if (id === 'data') {
      data = { offset: offset + 8, size };
    }

    offset += 8 + size + (size % 2); // 2-byte alignment padding
  }

  if (!fmt) throw new Error('Missing fmt chunk');
  if (!data) throw new Error('Missing data chunk');
  if (fmt.format !== 1) throw new Error(`Unsupported format ${fmt.format} (need PCM)`);
  if (fmt.channels !== 1) throw new Error(`Unsupported channels ${fmt.channels} (need mono)`);
  if (fmt.bitsPerSample !== 16) throw new Error(`Unsupported bit depth ${fmt.bitsPerSample} (need 16)`);

  const numSamples = data.size / 2;
  const samples = new Int16Array(numSamples);
  const dv = new DataView(buffer, data.offset, data.size);
  for (let i = 0; i < numSamples; i++) {
    samples[i] = dv.getInt16(i * 2, true);
  }

  return { samples, sampleRate: fmt.sampleRate };
}