# Project Structure w/ LOC

```bash
Cryption/
├── .github/
│   └── workflows/
│       └── deploy.yml # 
│
├── css/
│   └── style.css # 
│
├── docs/
│   ├── Notes.md
│   ├── ProjectStructure.md
│   ├── ProjStructLOC.md
│   └── ToDo.md
│
├── js/
│   ├── app/
│   │   ├── pipeline/
│   │   │   ├── audio.js      # 
│   │   │   ├── index.js      # 
│   │   │   └── transcript.js # 
│   │   │
│   │   ├── download.js    # 
│   │   ├── log.js         # 
│   │   ├── modemClient.js #
│   │   ├── preview.js     # 
│   │   └── state.js       # 
│   │
│   ├── core/
│   │   ├── compositeBlob.js # 
│   │   ├── distortion.js    # 
│   │   ├── fileSplitter.js  # 
│   │   ├── framing.js       # 
│   │   ├── losslessVideo.js # 
│   │   ├── modem.js         # 
│   │   ├── opfs.js          # 
│   │   ├── permutation.js   # 
│   │   ├── pngCodec.js      # 
│   │   ├── safeReader.js    # 
│   │   ├── wavDecoder.js    # 
│   │   ├── wavEncoder.js    # 
│   │   ├── zipReader.js     # 
│   │   └── zipWriter.js     # 
│   │ 
│   ├── media/
│   │   ├── cvlProcessor.js   # 
│   │   ├── helpers.js        # 
│   │   ├── imageProcessor.js # 
│   │   ├── transcript.js     # 
│   │   └── videoProcessor.js # 
│   │
│   ├── ui/
│   │   ├── controls/
│   │   │   ├── compressControls.js   # 
│   │   │   ├── distortionControls.js # 
│   │   │   ├── fileControls.js       # 
│   │   │   ├── gridControls.js       # 
│   │   │   ├── modeControls.js       # 
│   │   │   └── videoControls.js      # 
│   │   │
│   │   ├── elements.js    # 
│   │   ├── fileHandler.js # 
│   │   ├── grid.js        # 
│   │   └── progress.js    # 
│   │
│   ├── workers/
│   │   └── modem.worker.js # 
│   │
│   └── main.js # 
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