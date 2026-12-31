//   js/ui/fileHandler.js
//   File selection via click or drag-drop. The callback receives (file, type)
//   where type is 'image' | 'video' | 'audio' | 'text'.
//
//   .cvl files (Cryption Lossless Video) are categorised as 'video'.
//
//   Clicks on the drop-zone open the hidden file input. The change handler
//   clears the input value after firing so re-picking the same file re-fires.

import { els, showError } from './elements.js';

export class FileHandler {
  constructor(onFile) {
    this.onFile = onFile;
    this._bind();
  }

  _bind() {
    els.fileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this._accept(file);
      e.target.value = '';
    });

    ['dragenter', 'dragover'].forEach((ev) => {
      els.dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        els.dropZone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      els.dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        els.dropZone.classList.remove('dragover');
      });
    });
    els.dropZone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) this._accept(file);
    });

    els.dropZone.addEventListener('click', (e) => {
      if (e.target === els.fileInput) return;
      els.fileInput.click();
    });
  }

  _accept(file) {
    const fileType = detectFileType(file);
    if (!fileType) {
      showError(`Unsupported file: ${file.name}`);
      return;
    }
    this.onFile?.(file, fileType);
  }
}

export function detectFileType(file) {
  const name = (file.name || '').toLowerCase();
  const mime = file.type || '';

  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi|cvl)$/.test(name)) return 'video';
  if (mime === 'audio/wav' || mime === 'audio/x-wav' || name.endsWith('.wav')) return 'audio';
  if (mime === 'text/plain' || name.endsWith('.txt')) return 'text';
  return null;
}