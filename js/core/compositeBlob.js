//   js/core/compositeBlob.js
//   A Blob-compatible composite over multiple part files.
//
//   WHY
//   ---
//   Browsers can become unable to read very large File references (≥ ~4 GB,
//   empirically ~13 GB in Chrome) under memory pressure — every
//   Blob.slice().arrayBuffer() throws NotReadableError. Splitting the
//   archive into ≤ 1 GB parts and reading through a CompositeBlob keeps
//   every underlying File small enough to read reliably, while presenting
//   one unified byte stream to ZipReader64 and the rest of the pipeline.
//
//   TRANSPARENCY
//   ------------
//   ZipReader64 reads via blob.slice(...).arrayBuffer() at small offsets
//   (EOCD 64 KB, central directory, one frame at a time). CompositeBlob
//   implements exactly that subset of the Blob interface — .size, .type,
//   .name, .slice(), .arrayBuffer(), .text() — so decodeLosslessVideo,
//   readLosslessVideoMeta, processCvlVideo, cvlToWebm, cvlToTranscriptZip
//   and cvlToWav all work on a composite with ZERO changes.
//
//   SORT ORDER
//   ----------
//   Parts are sorted by filename, ascending (localeCompare). This matches
//   the natural output of external splitters — `split -b 1G movie.cvl
//   movie.cvl.part.` yields movie.cvl.part.aa, .ab, .ac, … which sort
//   correctly; zero-padded numbering (part001, part002, …) also sorts
//   correctly.
//
//   READ EFFICIENCY
//   ---------------
//   Reads are lazy: only parts overlapping the requested range are
//   materialised, and each underlying read is itself a Blob.slice — so a
//   13 GB composite never loads its parts whole. Offsets are precomputed
//   once in the constructor so slice() is O(1).

/**
 * Sort parts into their logical concatenation order.
 * By filename, ascending. Case-sensitive — matches typical splitter output.
 *
 * @param {Blob[]} parts
 * @returns {Blob[]}
 */
function sortParts(parts) {
  return [...parts].sort((a, b) =>
    (a.name || '').localeCompare(b.name || ''),
  );
}

/**
 * Heuristic: are these files parts of a single composite?
 *
 * True when more than one file is provided and every file ends in `.cvl`
 * or a part suffix (`.cvl.part.XX`, `.partNNN.cvl`). A single file, or a
 * mixed selection (e.g. a .cvl plus a .png), returns false — those go
 * through the normal single-file flow.
 *
 * @param {File[]} files
 * @returns {boolean}
 */
export function isPartGroup(files) {
  if (!files || files.length < 2) return false;
  return files.every((f) =>
    /\.cvl(\.part(\.?[0-9a-z]+)?)?$/i.test(f.name || ''),
  );
}

/**
 * Derive a display name for the composite from the first part.
 * Strips the part suffix so the UI shows "movie.cvl", not "movie.part.aa".
 *
 * @param {File[]} files
 * @returns {string}
 */
export function compositeName(files) {
  const first = files[0]?.name || 'composite.cvl';
  return first
    .replace(/\.part(\.?[0-9a-z]+)?$/i, '')        // movie.cvl.part.aa → movie.cvl
    .replace(/\.part[0-9a-z]+\.cvl$/i, '.cvl')     // movie.part001.cvl → movie.cvl
    || 'composite.cvl';
}

/**
 * Blob-compatible composite of N part files.
 *
 * Exposes the subset of the Blob interface the codebase uses:
 *   .name        — display name (from compositeName)
 *   .size        — total byte length
 *   .type        — MIME type (from the first part)
 *   .partCount   — number of parts (for UI / diagnostics)
 *   .slice()     — CompositeSlice (itself Blob-like)
 *   .arrayBuffer() — whole composite as ArrayBuffer (rare — only if a
 *                    consumer ignores .slice(); ZipReader64 never does)
 *   .text()      — UTF-8 decode of the whole composite (rare)
 */
export class CompositeBlob {
  /**
   * @param {Blob[]} parts  Parts in logical concatenation order
   */
  constructor(parts) {
    if (!parts || parts.length === 0) {
      throw new Error('CompositeBlob requires at least one part');
    }

    this.parts = sortParts(parts);
    this.partCount = this.parts.length;
    this.name = compositeName(this.parts);
    this.type = this.parts[0].type || 'application/octet-stream';

    // Precompute cumulative offsets — slice() is O(1), not O(N).
    this._offsets = new Array(this.parts.length);
    let off = 0;
    for (let i = 0; i < this.parts.length; i++) {
      this._offsets[i] = off;
      off += this.parts[i].size;
    }
    this.size = off;
  }

  /**
   * Slice [start, end). Mirrors Blob.slice semantics — negatives and
   * out-of-range values are clamped.
   *
   * @param {number} [start=0]
   * @param {number} [end=this.size]
   * @returns {CompositeSlice}
   */
  slice(start = 0, end = this.size) {
    const s = Math.max(0, Math.min(start, this.size));
    const e = Math.max(s, Math.min(end, this.size));
    return new CompositeSlice(this, s, e);
  }

  /** @returns {Promise<ArrayBuffer>} */
  async arrayBuffer() {
    return this.slice(0, this.size).arrayBuffer();
  }

  /** @returns {Promise<string>} */
  async text() {
    const buf = await this.arrayBuffer();
    return new TextDecoder().decode(buf);
  }
}

/**
 * A contiguous range within a CompositeBlob.
 *
 * Implements the same subset of the Blob interface as CompositeBlob, so
 * slices of slices compose arbitrarily (ZipReader64 may slice a slice).
 */
export class CompositeSlice {
  /**
   * @param {CompositeBlob} composite
   * @param {number} start  Absolute byte offset in the composite
   * @param {number} end    Absolute byte offset (exclusive)
   */
  constructor(composite, start, end) {
    this.composite = composite;
    this.start = start;
    this.end = end;
    this.size = end - start;
    this.type = composite.type;
  }

  /**
   * @param {number} [start=0]
   * @param {number} [end=this.size]
   * @returns {CompositeSlice}
   */
  slice(start = 0, end = this.size) {
    const s = Math.max(0, Math.min(start, this.size));
    const e = Math.max(s, Math.min(end, this.size));
    // Map local coords back to composite coords
    return new CompositeSlice(
      this.composite,
      this.start + s,
      this.start + e,
    );
  }

  /**
   * Materialise the slice as an ArrayBuffer by reading only the underlying
   * parts that overlap [start, end). Each part's read is itself a
   * Blob.slice — so large parts never load whole into memory.
   *
   * @returns {Promise<ArrayBuffer>}
   */
  async arrayBuffer() {
    if (this.size === 0) return new ArrayBuffer(0);

    const out = new ArrayBuffer(this.size);
    const view = new Uint8Array(out);
    let dstOff = 0;

    const { parts, _offsets: offsets } = this.composite;

    for (let i = 0; i < parts.length; i++) {
      const partStart = offsets[i];
      const partEnd = partStart + parts[i].size;

      // Skip parts entirely outside [this.start, this.end)
      if (partEnd <= this.start) continue;
      if (partStart >= this.end) break;

      const overlapStart = Math.max(this.start, partStart);
      const overlapEnd = Math.min(this.end, partEnd);
      const localStart = overlapStart - partStart;
      const localEnd = overlapEnd - partStart;

      const partBuf = await parts[i].slice(localStart, localEnd).arrayBuffer();
      view.set(new Uint8Array(partBuf), dstOff);
      dstOff += partBuf.byteLength;
    }

    return out;
  }

  /** @returns {Promise<string>} */
  async text() {
    const buf = await this.arrayBuffer();
    return new TextDecoder().decode(buf);
  }
}