//   js/core/safeReader.js
//   Robust read helper: try Blob.arrayBuffer() first, fall back to
//   FileReader.readAsArrayBuffer() on NotReadableError.
//
//   WHY
//   ---
//   Chrome may throw NotReadableError from Blob.arrayBuffer() for very
//   large File handles where FileReader — a different code path inside
//   Chromium — succeeds. Auto-split uses safeRead to materialise every
//   chunk regardless of which path works for the source file.
//
//   ERROR CONTRACT
//   --------------
//   Non-NotReadableError exceptions propagate untouched. A second failure
//   (FileReader also throws) propagates the FileReader error — callers
//   interpret this as "the source cannot be read at all".

/**
 * Read a byte range via arrayBuffer(), falling back to FileReader on
 * NotReadableError.
 *
 * @param {Blob} blob
 * @param {number} [start=0]
 * @param {number} [end=blob.size]
 * @returns {Promise<ArrayBuffer>}
 */
export async function safeRead(blob, start = 0, end = blob.size) {
  const slice = blob.slice(start, end);
  try {
    return await slice.arrayBuffer();
  } catch (err) {
    if (err && err.name !== 'NotReadableError') throw err;
  }
  return fileReaderRead(slice);
}

/**
 * FileReader.readAsArrayBuffer() as a promise.
 *
 * @param {Blob} blob
 * @returns {Promise<ArrayBuffer>}
 */
export function fileReaderRead(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsArrayBuffer(blob);
  });
}