//   js/media/video/index.js
//   Public API — re-exports the video pipeline + .cvl → .webm transcoder

export { processVideo, stillFrameVideo } from './process.js';
export { cvlToWebm } from './webm.js';