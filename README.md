# 舞迹 · Traces of dance

A password-protected web page made from dance videos. Each dance becomes one line drawing, hung on a shared exhibition wall. The drawing is made from the most expressive phrases of the wrists and ankles. When a drawing is opened, its strokes are drawn in time with the music, and the original video then emerges from the lines.

Each work has its own visual style (palette, background, line technique, typography, film emergence and ambient motion), chosen from its music and movement. The entry from the wall, the emergence of the film and the controls are the same for all of them.

This repository holds **code only**. Videos, pose data, configs and builds stay in a private working folder (`WORKDIR`) and are never committed.

## Dependencies

- Python 3.11+: `pip install mediapipe numpy scipy opencv-python cryptography fonttools brotli librosa`
- ffmpeg
- `WORKDIR/models/pose_landmarker_heavy.task` (MediaPipe Pose Landmarker heavy)
- `WORKDIR/fonts/`: Noto Serif SC (variable) and Cormorant Garamond, both OFL

## Config `WORKDIR/wuji.json`

```json
{
  "title": "舞迹",
  "dances": [
    {
      "id": "任意短 id",
      "src": "src/原视频.mp4",
      "crop": [x, y, w, h],
      "t0": 0.0, "t1": 12.0,
      "style": "sumi", "name": "松烟",
      "date": "", "line": ""
    }
  ]
}
```

- `crop` cuts out the screen-recording chrome, in source-video pixels.
- `t0`/`t1` trim the clip (seconds).
- `style` picks the work's visual style: `glow` (light painting), `wash` (watercolour), `collage` (cut paper), `film` (film stock), `sumi` (ink), `cons` (constructivist poster) or `riso` (two-colour risograph). The styles live in `web/js/styles.js`.
- `name` is the work's title on its wall label and page.
- `date` and `line` are shown under the finished drawing. Leave them empty to show nothing.

## Add a new video

1. Put the video in `WORKDIR/src/` and add an entry to `wuji.json`.
2. Run `python pipeline/process.py WORKDIR/wuji.json WORKDIR --only <id>`. This runs pose extraction, cleaning and phrase selection.
3. Look at `WORKDIR/check/<id>.jpg`. The cleaned trails should sit on the wrists and ankles.
4. Run `python pipeline/build.py WORKDIR/wuji.json WORKDIR OUTDIR` to rebuild. It asks for the password twice. With `--open`, there is no password: the page shows the title and walks straight onto the wall (the content key is then stored in the page, so anyone with the file can watch).

`build.py` also runs `pipeline/audio_features.py` on each encoded film (onsets, beats, stops and the bass envelope). Some styles use these to place marks on the beat or move with the bass. The results are cached next to the film and stored only inside the encrypted manifest.

## Code

- `web/js/tex.js`: procedural textures (paper tooth, fibres, grain, clouds, halftone). No images are downloaded.
- `web/js/ink.js`: stroke preparation and the ink renderer.
- `web/js/styles.js`: the seven styles and the `Painter` that draws them live and as still images.
- `web/js/app.js`: wall, player, progress memory.

## Output

- `OUTDIR/site/`: a folder for private hosting. It needs https, and works offline after the first visit.
- `OUTDIR/舞迹.html`: one self-contained offline file.
- `OUTDIR/改口令.html`: a password-change tool that runs in the browser.

## Encryption

The manifest (titles, dates, line data) and every film are encrypted with AES-256-GCM using one random content key. In `vault.json`, that key is stored only wrapped with PBKDF2-SHA-256 (600k iterations) of the password. The browser decrypts with WebCrypto, and a film plays only from an in-memory Blob URL. The password never appears in the code or on disk.

## Change the password

Changing the password re-wraps the content key only, so nothing needs to be re-encoded.

- In a browser: open `改口令.html`, choose `舞迹.html` or `site/data/vault.json`, then download the new file.
- From the command line: `python pipeline/change_password.py OUTDIR/site` or `python pipeline/change_password.py OUTDIR/舞迹.html`.

## Tests

- `pipeline/e2e_test.cjs` (Playwright) covers:
  - Android with touch
  - desktop
  - offline through the service worker
  - the single file opened via file://
  - sync between drawing and video
- `pipeline/align_capture.cjs` + `align_check.py` run MediaPipe on the player's own screenshots to check that the lines land on the body.
- `pipeline/render_stages.mjs` renders a sheet comparing before, initial, half-way and fully revealed.
