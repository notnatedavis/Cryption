# Project Structure w/ LOC

should be noted that some files have 10-30 LOC Header + Function Comments ~ 4 x LOC outside of actual code

```bash
Cryption/
├── .github/
│   └── workflows/
│       └── deploy.yml # 41
│
├── css/
│   └── style.css # 330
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
│   │   │   ├── transcript/
│   │   │   │   ├── cvlMedia.js  # 109
│   │   │   │   ├── cvlZip.js    # 255 !
│   │   │   │   ├── imageText.js # 37
│   │   │   │   ├── index.js     # 167
│   │   │   │   ├── shared.js    # 24
│   │   │   │   └── videoZip.js  # 100
│   │   │   │
│   │   │   └── audio.js # 170
│   │   │   
│   │   ├── preview/
│   │   │   ├── index.js    # 183
│   │   │   ├── playback.js # 85
│   │   │   ├── render.js   # 190
│   │   │   └── state.js    # 18
│   │   │
│   │   ├── download.js    # 25
│   │   ├── log.js         # 38
│   │   ├── modemClient.js # 73
│   │   └── state.js       # 66
│   │
│   ├── core/
│   │   ├── zip/
│   │   │   ├── headers.js # 203
│   │   │   ├── index.js   # 5
│   │   │   ├── reader.js  # 226 !
│   │   │   └── writer.js  # 155
│   │   │
│   │   ├── compositeBlob.js # 224 !
│   │   ├── distortion.js    # 219
│   │   ├── fileSplitter.js  # 150
│   │   ├── framing.js       # 202
│   │   ├── losslessVideo.js # 204
│   │   ├── modem.js         # 150
│   │   ├── opfs.js          # 150
│   │   ├── permutation.js   # 87
│   │   ├── pngCodec.js      # 250 !
│   │   ├── safeReader.js    # 50
│   │   ├── wavDecoder.js    # 52
│   │   └── wavEncoder.js    # 50
│   │
│   ├── media/
│   │   ├── video/
│   │   │   ├── index.js   # 5
│   │   │   ├── process.js # 250 !
│   │   │   └── webm.js    # 87
│   │   │ 
│   │   ├── cvlProcessor.js   # 83
│   │   ├── helpers.js        # 105
│   │   ├── imageProcessor.js # 206 !
│   │   └── transcript.js     # 100
│   │
│   ├── ui/
│   │   ├── controls/
│   │   │   ├── file/
│   │   │   │   ├── events.js  # 72
│   │   │   │   ├── handler.js # 204
│   │   │   │   ├── helpers.js # 75
│   │   │   │   └── index.js   # 4
│   │   │   │ 
│   │   │   ├── compressControls.js   # 37
│   │   │   ├── distortionControls.js # 130
│   │   │   ├── gridControls.js       # 140
│   │   │   ├── modeControls.js       # 60
│   │   │   └── videoControls.js      # 22
│   │   │
│   │   ├── elements.js    # 76
│   │   ├── fileHandler.js # 67
│   │   ├── grid.js        # 106
│   │   └── progress.js    # 44
│   │
│   ├── workers/
│   │   └── modem.worker.js # 38
│   │
│   └── main.js # 70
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