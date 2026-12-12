/**
 * Video crawler (24-test-plan.md: every built video chip × the same scripted scene × screen shapes,
 * plus a Safe Light flash-analyser check per chip).
 *
 * Drives lab E (experiments/E-look) with the scripted FakeScene, so no audio or Sim is needed.
 * Screenshots: test-results/video-crawl/<chip>-<shape>.png (look at them: the contact sheet is the
 * point). Each must show light (not a black screen), and every chip's protected output must pass the
 * flash analyser with an 8 Hz full-screen strobe scene. Nebula and Horizon, which draw only on the GPU (so the
 * CPU Safe Light suite, src/render/safelight-excursion.test.ts, can't reach them), are also judged through the
 * Bang and a Fake Crash.
 *
 * Runs once (desktop project). LSD_BASE overrides the server (e.g. https://localhost:5291).
 * SwiftShader is slow: quality is fixed at level 3 and the device scale factor at 1 to stay brief.
 */
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test.setTimeout(120_000);

const BASE = process.env.LSD_BASE ?? '';
const OUT = 'test-results/video-crawl';

/** Every built video chip (lab `chip` / `force2d` params). */
const CHIPS = [
  { key: 'nebula', q: 'chip=nebula' },
  { key: 'glyph', q: 'chip=glyph' },
  { key: 'glyph2d', q: 'chip=glyph&force2d=1' },
  { key: 'prism', q: 'chip=prism' },
  { key: 'cathode', q: 'chip=cathode' },
  { key: 'horizon', q: 'chip=horizon' },
  { key: 'copper', q: 'chip=copper' },
  { key: 'silt', q: 'chip=silt' },
];
const SHAPES = [
  { key: 'portrait-phone', width: 390, height: 844 },
  { key: 'landscape-phone', width: 844, height: 390 },
  { key: 'desktop', width: 1280, height: 800 },
  { key: 'ultrawide', width: 1680, height: 720 },
];
/** The same scripted scene for every chip: bar 4 of the lab scene, Dimension 5, Crunch 0.3. */
const SCENE = 't=6.2&dim=5&crunch=0.3&q=3&ui=0&worker=0&bang=0';

/** Mean luminance (0..1) and lit fraction of a PNG screenshot, decoded in the page. */
async function imageStats(page: Page, png: Buffer): Promise<{ mean: number; lit: number }> {
  return page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const img = await createImageBitmap(blob);
    const c = new OffscreenCanvas(img.width, img.height);
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, img.width, img.height).data;
    let sum = 0;
    let lit = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) {
      const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      sum += l;
      if (l > 0.08) lit++;
      n++;
    }
    return { mean: sum / n, lit: lit / n };
  }, png.toString('base64'));
}

test.beforeAll(() => mkdirSync(OUT, { recursive: true }));

for (const chip of CHIPS) {
  for (const shape of SHAPES) {
    test(`${chip.key} × ${shape.key}`, async ({ browser }, info) => {
      test.skip(info.project.name !== 'desktop', 'runs once');
      const ctx = await browser.newContext({ viewport: { width: shape.width, height: shape.height }, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.goto(`${BASE}/experiments/E-look/index.html?${chip.q}&${SCENE}`);
      await page.waitForFunction(() => (globalThis as { __stats?: { fps: number } }).__stats !== undefined, null, { timeout: 30_000 });
      await page.waitForTimeout(2500);
      const png = await page.screenshot({ path: `${OUT}/${chip.key}-${shape.key}.png`, timeout: 60_000 });
      const st = await imageStats(page, png);
      const stats = await page.evaluate(() => (globalThis as { __stats?: unknown }).__stats);
      console.log(`${chip.key} ${shape.key}`, JSON.stringify(st), JSON.stringify(stats));
      expect(st.mean, 'not a black screen').toBeGreaterThan(0.004);
      expect(st.lit, 'some cells lit').toBeGreaterThan(0.002);
      expect(errors).toEqual([]);
      await ctx.close();
    });
  }

  // Rule 10: the same strobe with Corruption at its worst (the stage 4 videoGlitch byte, damaged ROM and palette).
  for (const [label, extra] of [['an 8 Hz strobe', ''], ['an 8 Hz strobe under Corruption', '&glitch=160&corrupt=4']] as const)
  test(`${chip.key}: Safe Light holds ${label}`, async ({ browser }, info) => {
    test.skip(info.project.name !== 'desktop', 'runs once');
    test.setTimeout(240_000);
    const frames = chip.key === 'nebula' ? 48 : 90;
    const ctx = await browser.newContext({ viewport: { width: 480, height: 270 }, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/experiments/E-look/index.html?${chip.q}&${SCENE}&strobe=1${extra}`);
    await page.waitForFunction(() => (globalThis as { __stats?: unknown }).__stats !== undefined, null, { timeout: 30_000 });
    await page.waitForTimeout(1500);
    const r = (await page.evaluate((n) => (globalThis as unknown as { __flashTest: (n: number) => Promise<unknown> }).__flashTest(n), frames)) as {
      frames: number;
      input: { flaggedFrames: number; maxFraction: number };
      output: { flaggedFrames: number; maxFraction: number; maxMeanLumStep: number };
    };
    console.log(`${chip.key} flash${extra}`, JSON.stringify(r));
    expect(r.frames).toBe(frames);
    expect(r.output.flaggedFrames, 'no output frame over the flash limit').toBe(0);
    await ctx.close();
  });
}

/**
 * Rule 10 for the GPU-only chips (audit F4): the Bang and a Fake Crash, judged from the first recorded frame, which is
 * taken the moment the event is staged. Enough frames are recorded (from the measured frame rate) to run past it,
 * and the test checks the event really fell inside the recording.
 */
for (const chip of CHIPS.filter((c) => c.key === 'nebula' || c.key === 'horizon')) {
  for (const [label, kind, extra] of [
    ['the Bang', 'bang', ''],
    ['a Fake Crash', 'crash', '&corrupt=5'],
  ] as const) {
    test(`${chip.key}: Safe Light holds ${label}`, async ({ browser }, info) => {
      test.skip(info.project.name !== 'desktop', 'runs once');
      test.setTimeout(300_000);
      const ctx = await browser.newContext({ viewport: { width: 480, height: 270 }, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
      const page = await ctx.newPage();
      await page.goto(`${BASE}/experiments/E-look/index.html?${chip.q}&${SCENE}${extra}`);
      await page.waitForFunction(() => (globalThis as { __stats?: unknown }).__stats !== undefined, null, { timeout: 30_000 });
      await page.waitForTimeout(1500);
      const r = (await page.evaluate(async (kind) => {
        type Scene = { spBar: number; o: { sampleRate: number }; bangSoon(t: number): number; crashSoon(t: number, bars: number): number };
        const g = globalThis as unknown as {
          __driver: { audible(): number; scene: Scene };
          __stats: { fps: number };
          __flashTest: (n: number) => Promise<Record<string, unknown>>;
        };
        const d = g.__driver;
        const sr = d.scene.o.sampleRate;
        const now = d.audible();
        // The Bang lands on the next-but-one downbeat and flashes for about half a second; the crash holds 2 bars.
        const at = kind === 'bang' ? d.scene.bangSoon(now) : d.scene.crashSoon(now, 2);
        const until = kind === 'bang' ? at + 0.75 * sr : at + 2 * d.scene.spBar + 0.25 * sr;
        const n = Math.max(48, Math.min(400, Math.ceil(Math.max(5, g.__stats.fps) * ((until - now) / sr) * 1.25)));
        const res = await g.__flashTest(n);
        return { ...res, n, startS: now / sr, atS: at / sr, untilS: until / sr, endS: d.audible() / sr };
      }, kind)) as unknown as {
        frames: number;
        n: number;
        atS: number;
        endS: number;
        input: { flaggedFrames: number; maxFraction: number };
        output: { flaggedFrames: number; maxFraction: number; maxMeanLumStep: number };
      };
      console.log(`${chip.key} ${kind}`, JSON.stringify(r));
      expect(r.frames).toBe(r.n);
      expect(r.endS, `the ${kind} happened while recording`).toBeGreaterThan(r.atS + 0.1);
      expect(r.output.flaggedFrames, 'no output frame over the flash limit').toBe(0);
      await ctx.close();
    });
  }
}

/** The Threshold dissolve and the Déjà vu ghost (two chips / two instances at once). */
for (const [name, q] of [
  ['threshold-0.5', 'chip=nebula&thrA=nebula&thrB=glyph&thr=0.5&t=6.2&q=2'], // q 2: a capable device dissolves (q ≥ 3 cuts on a bar line),
  ['dejavu-glyph', 'chip=glyph&dejavu=1&t=3&q=3'],
  ['dejavu-glyph2d', 'chip=glyph&force2d=1&dejavu=1&t=3&q=3'],
] as const) {
  test(`two images at once: ${name}`, async ({ browser }, info) => {
    test.skip(info.project.name !== 'desktop', 'runs once');
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: { width: 800, height: 450 }, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/experiments/E-look/index.html?${q}&ui=0&worker=0&bang=0`);
    await page.waitForFunction(() => (globalThis as { __stats?: unknown }).__stats !== undefined, null, { timeout: 30_000 });
    await page.waitForTimeout(3000);
    const png = await page.screenshot({ path: `${OUT}/${name}.png`, timeout: 90_000 });
    const st = await imageStats(page, png);
    console.log(name, JSON.stringify(st));
    expect(st.mean).toBeGreaterThan(0.004);
    await ctx.close();
  });
}

/**
 * Safe Light with the camera moving (26 N1 gate: "Safe Light tests at 0 from frame 0 with camera motion"): fast pans
 * across the seams, zoom 1/3× ↔ 3×, flights out and the Home ease, and all three over the 8 Hz strobe; the field open,
 * off-screen glints drawn into the picture before Safe Light. Nebula (GPU only: its fluid follows the camera) and the
 * Canvas 2D fallback; the CPU chips are judged in Node (src/render/safelight-camera.test.ts). Judged from the first
 * recorded frame; the camera never stops, so every recording is mid-motion.
 */
for (const chip of CHIPS.filter((c) => c.key === 'nebula' || c.key === 'glyph2d')) {
  for (const [cam, extra] of [
    ['pan', ''],
    ['zoom', ''],
    ['home', ''],
    ['tour', '&strobe=1'],
  ] as const) {
    test(`${chip.key}: Safe Light holds with the camera moving (${cam}${extra ? ', strobe' : ''})`, async ({ browser }, info) => {
      test.skip(info.project.name !== 'desktop', 'runs once');
      test.setTimeout(240_000);
      const frames = chip.key === 'nebula' ? 60 : 90;
      const ctx = await browser.newContext({ viewport: { width: 480, height: 270 }, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(`${BASE}/experiments/E-look/index.html?${chip.q}&${SCENE}&cam=${cam}${extra}`);
      await page.waitForFunction(() => (globalThis as { __stats?: unknown }).__stats !== undefined, null, { timeout: 30_000 });
      await page.waitForTimeout(1500);
      const r = (await page.evaluate((n) => (globalThis as unknown as { __flashTest: (n: number) => Promise<unknown> }).__flashTest(n), frames)) as {
        frames: number;
        output: { flaggedFrames: number; maxFraction: number };
      };
      console.log(`${chip.key} camera ${cam}${extra}`, JSON.stringify(r));
      await page.screenshot({ path: `${OUT}/${chip.key}-camera-${cam}.png`, timeout: 60_000 });
      expect(r.frames).toBe(frames);
      expect(r.output.flaggedFrames, 'no output frame over the flash limit').toBe(0);
      expect(errors).toEqual([]);
      await ctx.close();
    });
  }
}
