//   js/media/helpers.js
//   Shared loaders for images and videos, used by media processors and by
//   the preview / transcript / audio pipelines.
//
//   loadImage / loadVideo resolve to a decoded, ready-to-draw element.
//   loadVideoMeta resolves quickly (dimensions + duration only).
//   seekVideo resolves once a video element has seeked to the target time.
//
//   Note: loadVideo keeps its object URL alive while the element is in use —
//   callers should clear `video.src` and revoke when done if memory matters.
//   The pipeline does this at end of processing.

/**
 * Decode an image File/Blob into an HTMLImageElement
 * 
 * @param {Blob} blob
 * @returns {Promise<HTMLImageElement>}
 */
export function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image'));
    };
    img.src = url;
  });
}

/**
 * Decode a video File/Blob into an HTMLVideoElement ready to draw
 * Resolves once metadata is available; the first frame decodes after
 * the caller awaits `seekVideo(video, 0)`
 *
 * @param {Blob} blob
 * @returns {Promise<HTMLVideoElement>}
 */
export function loadVideo(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;

    video.onloadedmetadata = () => resolve(video);
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode video'));
    };

    video.src = url;
  });
}

/**
 * Lightweight metadata read — does not keep the object URL alive
 * 
 * @param {Blob} blob
 * @returns {Promise<{width: number, height: number, duration: number}>}
 */
export function loadVideoMeta(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;

    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve({
        width: video.videoWidth,
        height: video.videoHeight,
        duration: video.duration,
      });
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to read video metadata'));
    };

    video.src = url;
  });
}

/**
 * Seek a video element to `time` (seconds) and resolve once seeked
 * No-ops when the element already has a decoded frame at that time
 *
 * @param {HTMLVideoElement} video
 * @param {number} time
 * @returns {Promise<void>}
 */
export function seekVideo(video, time) {
  return new Promise((resolve) => {
    if (video.readyState >= 2 && Math.abs(video.currentTime - time) < 0.01) {
      resolve();
      return;
    }
    video.onseeked = () => resolve();
    video.currentTime = time;
  });
}