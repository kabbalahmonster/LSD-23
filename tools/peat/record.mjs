#!/usr/bin/env node
/**
 * Records worst-case scenes on every video chip to 60 fps video for an independent flash analyser
 * (PEAT or Harding FPA). See docs/PEAT-RUN.md.
 *
 *   node tools/peat/record.mjs                                # everything (8 chips × 5 scenes × 6 s)
 *   node tools/peat/record.mjs --chips copper,horizon --scenes strobe,crash --seconds 8
 *   node tools/peat/record.mjs --size 1280x720 --q 0 --format avi   # uncompressed AVI as well as MP4
 *   node tools/peat/record.mjs --no-video                     # analyse only (no PNGs, no ffmpeg)
 *   node tools/peat/record.mjs --dpr 2.6 --shot 20            # device pixel ratio; a page screenshot at frame 20
 *
 * Output (default tools/peat/out/, ignored by git; --out <dir> to change):
 *   <chip>-<scene>.mp4 (H.264, 60 fps, near-lossless), frames/<chip>-<scene>/00000.png …,
 *   summary.json and summary.md (our own JS analyser on the final pixels, lit share, skipped frames).
 *
 * Time is virtual: performance.now and requestAnimationFrame are replaced before the page loads and
 * advanced by exactly 1/60 s per frame, so the video is real-time at 60 fps however slow the machine
 * (headless Chromium here renders with SwiftShader, a CPU rasteriser). Recording starts at frame 0.
 */
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, normalize, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : d;
};
const flag = (k) => argv.includes(`--${k}`);

const ALL_CHIPS = ['nebula', 'prism', 'cathode', 'glyph', 'glyph2d', 'copper', 'horizon', 'silt'];
const ALL_SCENES = ['strobe', 'bang', 'crash', 'dense', 'lightning', 'annihilate']; // lightning: Stream energies' storm (27); annihilate: D59 shock rings
const chips = opt('chips', ALL_CHIPS.join(',')).split(',');
const scenes = opt('scenes', ALL_SCENES.join(',')).split(',');
const seconds = Number(opt('seconds', 6));
const [W, H] = opt('size', '854x480').split('x').map(Number);
const quality = Number(opt('q', 2));
const dpr = Number(opt('dpr', 1));
const shotAt = Number(opt('shot', -1));
const dim = Number(opt('dim', 5));
const safe = opt('safe', '1');
const out = resolve(opt('out', process.env.PEAT_OUT ?? 'tools/peat/out'));
const video = !flag('no-video');
const formats = opt('format', 'mp4').split(',');
const frames = Math.round(seconds * 60);

mkdirSync(out, { recursive: true });

// 1. Build the capture page.
if (!flag('no-build')) {
  console.log('[peat] building the capture page…');
  const b = spawnSync('npx', ['vite', 'build', '--config', 'tools/peat/vite.config.ts', '--logLevel', 'warn'], { stdio: 'inherit', env: { ...process.env, PEAT_OUT: out } });
  if (b.status !== 0) process.exit(b.status ?? 1);
}
const site = join(out, 'site');

// 2. Serve it on localhost (a secure context) with the isolation headers (shared memory, as in the app).
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.map': 'application/json' };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let f = join(site, p);
  if (!f.startsWith(site) || !existsSync(f) || statSync(f).isDirectory()) f = join(site, 'capture.html');
  res.writeHead(200, {
    'Content-Type': types[extname(f)] ?? 'application/octet-stream',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'no-cache',
  });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, 'localhost', r));
const base = `http://localhost:${server.address().port}`;

// 3. The virtual clock, installed before any page script runs.
const VIRTUAL_TIME = () => {
  let now = 0;
  let id = 0;
  const q = [];
  performance.now = () => now;
  window.requestAnimationFrame = (cb) => {
    q.push([++id, cb]);
    return id;
  };
  window.cancelAnimationFrame = (i) => {
    const k = q.findIndex((e) => e[0] === i);
    if (k >= 0) q.splice(k, 1);
  };
  window.__vt = {
    step(ms) {
      now += ms;
      for (const [, cb] of q.splice(0)) cb(now);
    },
  };
};

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const results = [];
try {
  for (const chip of chips) {
    for (const scene of scenes) {
      const name = `${chip}-${scene}`;
      const t0 = Date.now();
      const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: dpr });
      await ctx.addInitScript(VIRTUAL_TIME);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      const chipQ = chip === 'glyph2d' ? 'chip=glyph&force2d=1' : `chip=${chip}`;
      await page.goto(`${base}/capture.html?${chipQ}&scene=${scene}&q=${quality}&dim=${dim}&safe=${safe}`);
      await page.waitForFunction(() => window.__peat?.ready === true, null, { timeout: 60_000 });
      const dir = join(out, 'frames', name);
      if (video) {
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
      }
      const perFrame = [];
      for (let k = 0; k < frames; k++) {
        const r = await page.evaluate((enc) => window.__peat.frame(enc), video);
        if (r.png) writeFileSync(join(dir, `${String(k).padStart(5, '0')}.png`), Buffer.from(r.png, 'base64'));
        perFrame.push(+r.fraction.toFixed(4));
        if (k === shotAt) await page.screenshot({ path: join(out, `${name}-q${quality}-dpr${dpr}-f${k}.png`) });
      }
      const sum = await page.evaluate(() => window.__peat.summary());
      sum.errors = errors.slice(0, 5);
      sum.seconds = +((Date.now() - t0) / 1000).toFixed(1);
      if (video) {
        for (const fmt of formats) {
          const args =
            fmt === 'avi'
              ? ['-c:v', 'rawvideo', '-pix_fmt', 'bgr24', join(out, `${name}.avi`)]
              : ['-c:v', 'libx264', '-preset', 'slow', '-crf', '10', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(out, `${name}.mp4`)];
          const e = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '60', '-i', join(dir, '%05d.png'), '-vf', `scale=${W - (W % 2)}:${H - (H % 2)}:flags=neighbor`, '-r', '60', ...args], { stdio: 'inherit' });
          if (e.error || e.status !== 0) sum.errors.push(`ffmpeg ${fmt} failed (is ffmpeg installed?)`);
        }
      }
      writeFileSync(join(out, `${name}.frames.json`), JSON.stringify(perFrame));
      console.log(`[peat] ${name}: ${JSON.stringify(sum)}`);
      results.push(sum);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

writeFileSync(join(out, 'summary.json'), JSON.stringify({ when: new Date().toISOString(), size: `${W}x${H}`, quality, dim, seconds, safeLight: safe !== '0', results }, null, 2));
const rows = results.map((r) => `| ${r.chip} | ${r.scene} | ${r.frames} | ${r.flaggedFrames} | ${r.maxFraction} | ${(r.meanLitShare * 100).toFixed(1)}% | ${r.meanLuminance} | ${r.skippedFrames} | ${r.errors.length ? r.errors.join('; ') : ''} |`);
writeFileSync(
  join(out, 'summary.md'),
  [
    `# PEAT captures (${new Date().toISOString()})`,
    '',
    `${W}×${H}, quality ${quality}, Dimension ${dim}, ${seconds} s at 60 fps, Safe Light ${safe !== '0' ? 'on' : 'OFF (control)'}.`,
    'Our own analyser (JS reference, WCAG 2.3.1 definition, 32 × 18 cells) on the final pixels, from frame 0.',
    '',
    '| Chip | Scene | Frames | Frames over the limit | Worst flashing share (limit 0.25) | Lit pixels | Mean luminance | Skipped frames | Errors |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n'),
);
console.log(`[peat] done: ${out}/summary.md`);
const bad = results.filter((r) => r.flaggedFrames > 0 || r.errors.length > 0 || r.frames !== frames);
process.exit(safe !== '0' && bad.length ? 2 : 0);
