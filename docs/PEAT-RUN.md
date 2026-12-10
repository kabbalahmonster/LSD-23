# PEAT run: an independent flash check before release

The test plan ([24](../design/24-test-plan.md) §Safe Light) asks for recorded video of worst-case scenes to go through a dedicated analyser before public release: *"Automated checks are a safeguard, not a certificate."* Our own checks run the JS reference analyser over Safe Light's output, which shares Safe Light's definition and code. This page is the independent check: how to make the videos, how to run them through PEAT or Harding FPA, and what to send back.

## 1. Make the videos

Needs Node, the repo's `npm install` (Playwright's Chromium) and `ffmpeg` on the PATH.

```sh
node tools/peat/record.mjs
```

That records **8 chips × 4 scenes × 6 s** at exactly 60 fps (about 30 minutes on a laptop; the machine's speed doesn't matter, see below) into `tools/peat/out/` (ignored by git):

| File | What |
|---|---|
| `<chip>-<scene>.mp4` | H.264, 60 fps, 854 × 480, near-lossless (CRF 10). Give these to the analyser. |
| `frames/<chip>-<scene>/00000.png …` | Every frame as PNG, if an analyser wants an image sequence, or to re-encode. |
| `summary.md`, `summary.json` | Our own analyser on the same final pixels, per clip (for comparison, not as the verdict). |

Chips: `nebula prism cathode glyph glyph2d copper horizon silt` (`glyph2d` is the Canvas 2D fallback, used when a device has no WebGL2).

Scenes, the worst cases from 24:

| Scene | What happens |
|---|---|
| `strobe` | 8 Hz full-screen white Pulses over a crowd: the stress scene built to make every chip strobe. |
| `bang` | The Crunch on bar 7 and the Bang on bar 8, with a crowd: the brightest single event. |
| `crash` | Corruption stage 5 with heavy video glitching, a **Fake Crash** from 1.0 s to 4.5 s, and a ten-finger **touch storm** (fingers landing, wandering and lifting several times a second, punching holes in the garbage). |
| `dense` | A crowd of 20 at Pressure 4 (Crush: clipping, the RGB split), with Bangs and a touch storm. |

Useful options:

```sh
node tools/peat/record.mjs --chips copper,horizon --scenes strobe,crash   # a subset
node tools/peat/record.mjs --seconds 10                                   # longer clips
node tools/peat/record.mjs --size 1920x1080 --q 0                         # full HD, top quality level
node tools/peat/record.mjs --format mp4,avi                               # also uncompressed AVI (large: ~0.5 GB per 6 s at 854 × 480)
node tools/peat/record.mjs --safe 0                                       # CONTROL ONLY: Safe Light off, to prove the scenes really are worst cases
node tools/peat/record.mjs --no-video                                     # just our analyser's table, no files
```

**How it records.** The page runs the real renderer and the real Safe Light, fed by the scripted lab scene (no audio needed). Time is virtual: the clock and the frame callback are replaced before the page loads and advanced by exactly 1/60 s per frame, so each video plays back at the speed a player would see, however slow the machine. Headless Chromium draws with SwiftShader (a CPU renderer); the pixels are the same as a GPU's to within rounding. Recording starts at frame 0 (the chip's boot screen included), and no frames are skipped (`summary.md` shows `Skipped frames 0`).

**Not covered by these clips:** the full app's audio-driven scenes (the lab scene is scripted, not played), other Dimensions' palettes (`--dim 1..23` to add some), and reduced-motion mode (stricter, so not a worst case).

## 2. Run them through an analyser

Either of these is fine. Use the **broadcast / WCAG 2.3.1 general flash and red flash** settings; we don't need the pattern (spatial) test to pass for sign-off, but report it.

### PEAT (Trace Center, free, Windows)

1. Download PEAT (Photosensitive Epilepsy Analysis Tool) from the Trace Center's website (University of Maryland; search "Trace Center PEAT") and install it on Windows. The menu names below may differ slightly between versions. It reads AVI files; if it won't open the MP4s, re-record with `--format avi` (uncompressed), or convert: `ffmpeg -i in.mp4 -c:v rawvideo -pix_fmt bgr24 out.avi`.
2. **File → Open** a clip. Leave the frame rate as read from the file (60). Leave the screen-size assumptions at their defaults (it assumes a typical viewing distance; our clips are full screen, which is the strict case).
3. **Analyze.** PEAT plots luminance flash and red flash risk over time and marks failing frames.
4. Save the report (**File → Save Results**, or a screenshot of the graph) for each clip.

### Harding FPA (Cambridge Research Systems, commercial)

1. Load each MP4 (it reads MP4/H.264 directly). Set the guideline to **ITU-R BT.1702 / Ofcom** (the stricter broadcast rule; WCAG 2.3.1 is its web equivalent).
2. Run the analysis; export the PDF or CSV report per clip.

Batch tip: both tools can take the clips one at a time; start with `copper-strobe`, `horizon-strobe`, `copper-dense` and `glyph2d-strobe`, which carry the most light.

## 3. What to send back

For every clip (32 by default), one line:

| Clip | Analyser and version | Result (pass / fail) | Worst point (time, luminance or red flash, % of screen) |
|---|---|---|---|

plus the saved reports, and `tools/peat/out/summary.md` from the same run (it records the size, quality level and Dimension).

**If anything fails:** send the clip name and the time of the worst point. Don't change Safe Light to pass a scene by hand; it's a rule-10 component and the fix goes through the test plan. The frame PNGs around that time (`frames/<clip>/<frame>.png`, frame = seconds × 60) show exactly what was on screen.

## Our own numbers (for comparison)

From `summary.md`, 854 × 480, quality 2, Dimension 5, Safe Light on, judged from frame 0 with the JS reference analyser on the final pixels: **every clip 0 frames over the limit** (worst flashing share per clip in the table; the limit is 0.25 of the screen). See the latest `summary.md` for the figures from your run.

**Control (Safe Light off, `--safe 0`, 3 s at 480 × 270):** the strobe scene really is a worst case. Frames over the limit: Nebula 155 of 180, Horizon 154, Copper 126 (worst flashing share 0.99, 0.94, 0.55). With Safe Light on, the same scene has 0 frames over the limit on every chip. The Bang alone isn't a flash, even unprotected (0 frames over the limit, worst share 0.06), so `strobe`, `crash` and `dense` are the clips that matter most.
