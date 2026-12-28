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
│   └── ToDo.md
│
├── js/
│   ├── app/
│   │   ├── pipeline/
│   │   │   ├── audio.js
│   │   │   ├── index.js
│   │   │   └── transcript.js
│   │   │
│   │   ├── download.js
│   │   ├── log.js
│   │   ├── modemClient.js
│   │   ├── preview.js
│   │   └── state.js
│   │
│   ├── core/
│   │   ├── distortion.js
│   │   ├── framing.js
│   │   ├── modem.js
│   │   ├── permutation.js
│   │   ├── wavDecoder.js
│   │   └── wavEncoder.js
│   │ 
│   ├── media/
│   │   ├── helpers.js
│   │   ├── imageProcessor.js
│   │   ├── transcript.js
│   │   └── videoProcessor.js
│   │
│   ├── ui/
│   │   ├── controls/
│   │   │   ├── compressControls.js
│   │   │   ├── distortionControls.js
│   │   │   ├── fileControls.js
│   │   │   ├── gridControls.js
│   │   │   └── modeControls.js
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