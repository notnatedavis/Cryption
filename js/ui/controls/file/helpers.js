//   js/ui/controls/file/helpers.js
//   File type detection + file-info rendering helpers — pure functions

import { els } from '@/ui/elements.js';

/**
 * Classify a file by name and MIME
 *
 * @param {File|CompositeBlob} file
 * @returns {'image'|'video'|'audio'|'text'|null}
 */
export function detectFileType(file) {
  const name = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase();

  if (/\.cvl$/i.test(name)) return 'video';
  if (/\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(name)) return 'image';
  if (/\.(mp4|webm|mkv|mov|avi|m4v)$/i.test(name)) return 'video';
  if (/\.wav$/i.test(name)) return 'audio';
  if (/\.txt$/i.test(name)) return 'text';

  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type === 'audio/wav' || type === 'audio/x-wav') return 'audio';
  if (type === 'text/plain') return 'text';

  return null;
}

/**
 * Render the file-info block. Composites additionally show part count
 *
 * @param {File|CompositeBlob} file
 * @param {object} [opts]
 * @param {number} [opts.partCount]
 */
export function renderFileInfo(file, opts = {}) {
  if (!els.fileInfo) return;
  els.fileInfo.style.display = 'block';

  const size = formatBytes(file.size);
  const name = file.name || 'file';
  const partSuffix = opts.partCount
    ? ` <span style="opacity:0.7;">(${opts.partCount} parts)</span>`
    : '';

  els.fileInfo.innerHTML = `<strong>${escapeHtml(name)}</strong>${partSuffix} — ${size}`;
}

/**
 * Format a byte count using binary units (B / KB / MB / GB)
 *
 * @param {number} n
 * @returns {string}
 */
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Escape HTML special characters for safe interpolation into innerHTML
 *
 * @param {string} s
 * @returns {string}
 */
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}