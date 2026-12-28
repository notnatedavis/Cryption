//   js/app/pipeline/transcript.js
//   Transcript pipeline — routes based on input type :
//     image     → .txt  (canvasToTranscript)
//     .txt      → image (transcriptToCanvas → PNG)
//     video     → .zip  (per-frame .txt files)
//     folder    → WebM  (per-file canvases → MediaRecorder)

import { state } from '@/app/state.js';
import { els } from '@/ui/elements.js';
import { loadImage, loadVideo, seekVideo } from '@/media/helpers.js';
import {
  canvasToTranscript,
  transcriptToCanvas,
  makeZip,
} from '@/media/transcript.js';

/**
 * Process the currently-loaded transcript-mode file
 */
export async function runTranscript() {
  if (state.fileType === 'image') {
    state.result = {
      blob: await imageToTranscript(state.file),
      filename: makeName('txt'),
    };
  } else if (state.fileType === 'text') {
    state.result = {
      blob: await textToImage(state.file),
      filename: makeName('png'),
    };
  } else if (state.fileType === 'video') {
    state.result = {
      blob: await videoToTranscriptZip(state.file),
      filename: makeName('zip'),
    };
  } else {
    throw new Error(
      `Transcript mode requires image, .txt, or video input (got ${state.fileType})`,
    );
  }
  els.downloadBtn.disabled = false;
}

/**
 * Convert a folder of .txt frame files into a WebM video
 * Called from the transcript folder input handler (bypasses Process)
 *
 * @param {File[]} files
 */
export async function runFolderToVideo(files) {
  if (!files.length) return;

  // 1. Parse each .txt into a canvas, in filename order
  files.sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name));
  const canvases = [];
  for (const f of files) {
    try {
      const text = await f.text();
      canvases.push(transcriptToCanvas(text));
    } catch {
      // Skip malformed frames — prefer partial output over total failure
    }
  }
  if (!canvases.length) throw new Error('No valid transcript frames in folder');

  const blob = await canvasesToVideo(canvases);
  state.result = { blob, filename: makeName('webm') };
  els.downloadBtn.disabled = false;
}

async function imageToTranscript(file) {
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d').drawImage(img, 0, 0);
  return new Blob([canvasToTranscript(canvas)], { type: 'text/plain' });
}

async function textToImage(file) {
  const text = await file.text();
  const canvas = transcriptToCanvas(text);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Encode failed'))),
      'image/png',
    );
  });
}

async function videoToTranscriptZip(file) {
  const frames = await extractVideoFrames(file, 10);
  const encoder = new TextEncoder();
  const entries = frames.map((canvas, i) => ({
    name: `frame_${String(i).padStart(4, '0')}.txt`,
    data: encoder.encode(canvasToTranscript(canvas)),
  }));
  return new Blob([makeZip(entries)], { type: 'application/zip' });
}

/**
 * Extract video frames at a fixed sampling rate via seeking
 * Each frame is drawn to a fresh canvas at the video's natural size
 *
 * @param {Blob} blob
 * @param {number} fps
 * @returns {Promise<HTMLCanvasElement[]>}
 */
async function extractVideoFrames(blob, fps) {
  const video = await loadVideo(blob);
  await seekVideo(video, 0);

  const interval = 1 / fps;
  const duration = video.duration;
  const frames = [];

  for (let t = 0; t <= duration; t += interval) {
    await seekVideo(video, Math.min(t, duration));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    frames.push(canvas);
  }

  video.src = '';
  return frames;
}

/**
 * Encode an array of canvases as a WebM video at a fixed frame rate
 * Uses MediaRecorder + captureStream; frames are paced with setTimeout
 *
 * @param {HTMLCanvasElement[]} canvases
 * @param {number} [fps=10]
 * @returns {Promise<Blob>}
 */
async function canvasesToVideo(canvases, fps = 10) {
  const { width, height } = canvases[0];
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');

  const stream = out.captureStream(fps);
  const mime = pickMime();
  const recorder = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((r) => {
    recorder.onstop = () => r(new Blob(chunks, { type: mime }));
  });

  recorder.start();
  const frameInterval = 1000 / fps;

  for (const frame of canvases) {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(frame, 0, 0);
    await new Promise((r) => setTimeout(r, frameInterval));
  }

  // Give the recorder one frame to flush before stopping
  await new Promise((r) => setTimeout(r, frameInterval));
  recorder.stop();

  const blob = await done;
  stream.getTracks().forEach((t) => t.stop());
  return blob;
}

function pickMime() {
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return 'video/webm';
}

function makeName(ext) {
  const base = (state.file?.name || 'output').replace(/\.[^.]+$/, '');
  return `${base}_cryption.${ext}`;
}