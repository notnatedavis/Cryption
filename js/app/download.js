//   js/app/download.js
//   Download button → save state.result as a file.
//
//   state.result is one of:
//     { blob, filename }  — trigger a browser download via a blob URL
//     { saved: true, filename }  — already written to disk via FS Access
//       (streaming mode); the button is disabled and this is a no-op.

import { els } from '@/ui/elements.js';
import { state } from '@/app/state.js';

export function initDownload() {
  els.downloadBtn.addEventListener('click', () => {
    if (!state.result || state.result.saved) return;
    const { blob, filename } = state.result;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'output.bin';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
}