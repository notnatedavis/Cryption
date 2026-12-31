//   js/app/pipeline/transcript/imageText.js
//   Image ↔ text transcript conversion

import { loadImage } from '@/media/helpers.js';
import { canvasToTranscript, transcriptToCanvas } from '@/media/transcript.js';

/**
 * Convert an image file to a text transcript
 *
 * @param {File} file
 * @returns {Promise<Blob>}
 */
export async function imageToTranscript(file) {
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d').drawImage(img, 0, 0);
  return new Blob([canvasToTranscript(canvas)], { type: 'text/plain' });
}

/**
 * Convert a text transcript back to a PNG image
 *
 * @param {File} file
 * @returns {Promise<Blob>}
 */
export async function textToImage(file) {
  const text = await file.text();
  const canvas = transcriptToCanvas(text);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Encode failed'))),
      'image/png',
    );
  });
}