//   js/app/download.js
//   Download button → save state.result as a file
//
//   state.result is { blob, filename }. The filename is chosen by the
//   pipeline that produced the blob (mode + format aware).

import { els } from '@/ui/elements.js';
import { state } from '@/app/state.js';

export function initDownload() {
  els.downloadBtn.addEventListener('click', () => {
    if (!state.result) return;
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