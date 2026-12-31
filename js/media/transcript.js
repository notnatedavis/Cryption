//   js/media/transcript.js
//   Pixel ↔ text transcription format.
//
//   Transcript format:
//     line 1   — "W H" or "W H FPS" (dimensions + optional frame rate)
//     line 2+  — one pixel per line, 8 hex digits (RRGGBBAA)
//
//   canvasToTranscript(canvas, fps?)  → string
//   transcriptToCanvas(text)          → HTMLCanvasElement
//   parseTranscriptFps(text)          → number
//
//   ZIP archive writing lives in core/zipWriter.js (ZipWriter64) — this
//   module is format-only, keeping the media layer free of archive concerns.

/**
 * Convert a canvas to a transcript string.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {number} [fps]  Optional frame rate — stored in the header so the
 *                        recompile step can preserve timing
 * @returns {string}
 */
export function canvasToTranscript(canvas, fps) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const { data } = ctx.getImageData(0, 0, width, height);

  const header = fps ? `${width} ${height} ${fps}` : `${width} ${height}`;
  const lines = [header];
  for (let i = 0; i < data.length; i += 4) {
    const hex = (
      (data[i]     << 24) |
      (data[i + 1] << 16) |
      (data[i + 2] <<  8) |
       data[i + 3]
    ) >>> 0;
    lines.push(hex.toString(16).padStart(8, '0').toUpperCase());
  }
  return lines.join('\n');
}

/**
 * Parse a transcript string into a canvas.
 *
 * @param {string} text
 * @returns {HTMLCanvasElement}
 */
export function transcriptToCanvas(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 1) throw new Error('Empty transcript');

  const parts = lines[0].trim().split(/\s+/);
  const width  = parseInt(parts[0], 10);
  const height = parseInt(parts[1], 10);
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error('Invalid transcript header — expected "W H" or "W H FPS"');
  }

  const pixelLines = lines.slice(1).filter((l) => l.trim().length > 0);
  if (pixelLines.length !== width * height) {
    throw new Error(`Expected ${width * height} pixel lines, got ${pixelLines.length}`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(width, height);
  const d = imgData.data;

  for (let i = 0; i < pixelLines.length; i++) {
    const v = parseInt(pixelLines[i].trim(), 16);
    if (Number.isNaN(v)) throw new Error(`Invalid pixel at line ${i + 2}`);
    d[i * 4]     = (v >>> 24) & 0xFF;
    d[i * 4 + 1] = (v >>> 16) & 0xFF;
    d[i * 4 + 2] = (v >>>  8) & 0xFF;
    d[i * 4 + 3] =  v         & 0xFF;
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Read the optional FPS field from a transcript header. Returns the default
 * (10) when absent.
 *
 * @param {string} text
 * @returns {number}
 */
export function parseTranscriptFps(text) {
  const firstLine = text.trim().split(/\r?\n/)[0].trim();
  const parts = firstLine.split(/\s+/);
  if (parts.length >= 3) {
    const fps = parseFloat(parts[2]);
    if (Number.isFinite(fps) && fps > 0) return fps;
  }
  return 10;
}