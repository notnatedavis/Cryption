//   js/fileHandler.js
//   Drag-and-drop and click-to-upload handling for image & video files
//
//   FileHandler owns no persistent state,  normalises the user's input into
//   a single `{ file, type }` or `{ error }` payload and hands it off through
//   `onFile`. Type detection is done via the MIME prefix (`image/` / `video/`)

export class FileHandler {
  /**
   * @param {object}            opts
   * @param {HTMLElement}       opts.dropZone   Clickable / droppable area.
   * @param {HTMLInputElement}  opts.fileInput  Hidden <input type="file">.
   * @param {(payload: {file?: File, type?: 'image'|'video', error?: string}) => void} opts.onFile
   *        Called once per accepted or rejected file.
   */
  constructor({ dropZone, fileInput, onFile }) {
    this.dropZone = dropZone;
    this.fileInput = fileInput;
    this.onFile = onFile;
    this._bind();
  }

  /**
   * Wire up click + drag/drop listeners
   * 
   * @private
   */
  _bind() {
    // --- click-to-upload : drop zone proxies the hidden file input ---
    this.dropZone.addEventListener('click', () => this.fileInput.click());

    this.fileInput.addEventListener('change', (e) => {
      if (e.target.files.length) this._handle(e.target.files[0]);
    });

    // --- Drag enter / over : add highlight class ---
    ['dragenter', 'dragover'].forEach((evt) =>
      this.dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        this.dropZone.classList.add('dragover');
      })
    );

    // --- drag leave / drop : remove highlight class ---
    ['dragleave', 'drop'].forEach((evt) =>
      this.dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        this.dropZone.classList.remove('dragover');
      })
    );

    // --- drop : forward the first file ---
    this.dropZone.addEventListener('drop', (e) => {
      const files = e.dataTransfer.files;
      if (files.length) this._handle(files[0]);
    });
  }

  /**
   * Validate a File and forward it to the consumer
   * 
   * @private
   * @param {File} file
   */
  _handle(file) {
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    const isAudio =
      file.type === 'audio/wav' ||
      file.type === 'audio/x-wav' ||
      file.type === 'audio/wave' ||
      file.name.toLowerCase().endsWith('.wav');

    if (!isImage && !isVideo && !isAudio) {
      this.onFile({
        error: 'Unsupported file type. Upload an image, video, or Cryption WAV.',
      });
      return;
    }

    let type;
    if (isImage) type = 'image';
    else if (isVideo) type = 'video';
    else type = 'audio';

    this.onFile({ file, type });
  }
}