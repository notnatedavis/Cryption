# Project Structure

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