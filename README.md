# Cryption

(live @ [notnatedavis.github.io/Cryption](https://notnatedavis.github.io/Cryption/))  

A browser-based spatial grid permutation tool for **images** and **video**.

## Table of Contents
- [Introduction](#introduction)
- [Features](#features)
- [Usage](#usage)
- [Project-Structure](#Project-Structure)
- [Additional-Information](#Additional-Info)

## Introduction
A browser-based tool for applying spatial grid permutations to **images** and **video**. Useful as a lightweight obfuscation layer.

Everything runs client-side — no file ever leaves your browser. The core mechanic is a reversible 8×8 permutation applied at the tile level: the same grid that encrypts can decrypt, provided you keep the permutation (and the optional color-invert flag). 

## Features
- **Encrypt / Decrypt** mode toggle
- Image support (PNG, JPG, WebP, etc.) — output as PNG
- Video support (MP4, WebM, MOV, etc.) — output as WebM
- Client-side only — no file ever leaves your browser
- Default grid is identity (unshuffled 0–63); **Reset to Default** restores it
- **Shuffle Grid** applies a random Fisher–Yates shuffle to the current grid
- **Copy Permutation** to clipboard as JSON for sharing / round-trip decryption
- **Paste Permutation** to load a shared permutation from JSON

## Usage 
1. Upload an image or video via drag-and-drop or click.
2. Build a permutation:
   - Click **Shuffle Grid** for a random permutation, or
   - Click two cells to swap their contents manually, or
   - Click **Paste Permutation** and paste a shared JSON array.
3. Click **Process** to apply the permutation in the current mode (Encrypt or Decrypt).
4. Click **Download Result** to save the processed output.
5. Use **Copy Permutation** to share the key; **Paste Permutation** to load it back.

## Project-Structure

```bash
Cryption/
├── .github/
│   └── workflows/
│       └── deploy.yml
│
├── css/
│   └── style.css
│
├── docs/
│   ├── Notes.md
│   ├── ProjectStructure.md
│   ├── ProjStructLOC.md
│   └── ToDo.md
│
│
├── js/
│   ├── app/
│   │   ├── pipeline/
│   │   │   ├── transcript/
│   │   │   │   ├── cvlMedia.js
│   │   │   │   ├── cvlZip.js
│   │   │   │   ├── imageText.js
│   │   │   │   ├── index.js
│   │   │   │   ├── shared.js
│   │   │   │   └── videoZip.js
│   │   │   │
│   │   │   │   └── audio.js
│   │   │   │
│   │   ├── preview/
│   │   │   ├── index.js
│   │   │   ├── playback.js
│   │   │   ├── render.js
│   │   │   └── state.js
│   │   │
│   │   ├── download.js
│   │   ├── log.js
│   │   ├── modemClient.js
│   │   └── state.js
│   │
│   ├── core/
│   │   ├── zip/
│   │   │   ├── headers.js
│   │   │   ├── index.js
│   │   │   ├── reader.js
│   │   │   └── writer.js
│   │   │
│   │   ├── compositeBlob.js
│   │   ├── distortion.js
│   │   ├── fileSplitter.js
│   │   ├── framing.js
│   │   ├── losslessVideo.js
│   │   ├── modem.js
│   │   ├── opfs.js
│   │   ├── permutation.js
│   │   ├── pngCodec.js
│   │   ├── safeReader.js
│   │   ├── wavDecoder.js
│   │   └── wavEncoder.js
│   │
│   ├── media/
│   │   ├── video/
│   │   │   ├── index.js
│   │   │   ├── process.js
│   │   │   └── webm.js
│   │   │ 
│   │   ├── cvlProcessor.js
│   │   ├── helpers.js
│   │   ├── imageProcessor.js
│   │   └── transcript.js
│   │
│   ├── ui/
│   │   ├── controls/
│   │   │   ├── file/
│   │   │   │   ├── events.js
│   │   │   │   ├── handler.js
│   │   │   │   ├── helpers.js
│   │   │   │   └── index.js
│   │   │   │ 
│   │   │   ├── compressControls.js
│   │   │   ├── distortionControls.js
│   │   │   ├── gridControls.js
│   │   │   ├── modeControls.js
│   │   │   └── videoControls.js
│   │   │
│   │   ├── elements.js
│   │   ├── fileHandler.js
│   │   ├── grid.js
│   │   └── progress.js
│   │
│   ├── workers/
│   │   └── modem.worker.js
│   │
│   └── main.js
│   
├── public/
│   └── assets/
│       └── Example1.jpg
│
├── .gitignore
├── index.html
├── package.json
├── ReadMe.md
└── vite.config.js
```

## Additional-Info

This portion is for logging or storing notes relevent to the project and its scope