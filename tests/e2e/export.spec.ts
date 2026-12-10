/**
 * Audio export in the browser (Session 5, STATE-REPORT open issue 1; rule 4).
 *
 * Both transports, on the production build: cross-origin isolated (the shared PcmRing, the audio thread never posts
 * while recording) and not isolated (the postMessage fallback). Each records a few seconds of a playing scene and
 * checks the WAV: valid header, a duration that matches the wall-clock time recorded, real audio under the limiter's
 * ceiling, and no frames dropped. The isolated run also checks that the worklet posted no 'rec' message at all.
 *
 * LSD_ISO / LSD_NOISO override the servers (default :5225 and :5224 from tools/serve-dist.mjs). WebGL is off (the
 * Canvas 2D path): this is about the sound.
 */
import { test, expect, type Page } from '@playwright/test';

const ISO = process.env.LSD_ISO ?? 'https://localhost:5225';
const NOISO = process.env.LSD_NOISO ?? 'https://localhost:5224';
test.setTimeout(120_000);
test.use({
  launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--disable-gpu', '--disable-software-rasterizer'] },
  viewport: { width: 1000, height: 640 },
  serviceWorkers: 'block',
});

async function boot(page: Page, base: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/`);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });
  await page.mouse.click(30, 320);
  await page.waitForFunction(() => (globalThis as any).__lsd.engine?.context.state === 'running', null, { timeout: 30_000 });
  await page.mouse.dblclick(620, 240); // a Pulsar: something keeps playing
  await page.mouse.click(300, 420);
  return errors;
}

function parseWav(b: Buffer) {
  expect(b.toString('ascii', 0, 4)).toBe('RIFF');
  expect(b.readUInt32LE(4)).toBe(b.length - 8);
  expect(b.toString('ascii', 8, 16)).toBe('WAVEfmt ');
  const channels = b.readUInt16LE(22);
  const rate = b.readUInt32LE(24);
  const bits = b.readUInt16LE(34);
  expect(b.toString('ascii', 36, 40)).toBe('data');
  const bytes = b.readUInt32LE(40);
  expect(bytes).toBe(b.length - 44);
  let peak = 0;
  for (let o = 44; o + 2 <= b.length; o += 2) peak = Math.max(peak, Math.abs(b.readInt16LE(o)) / 32768);
  return { channels, rate, bits, seconds: bytes / (channels * 2 * rate), peak };
}

for (const [name, base, shared] of [
  ['cross-origin isolated (shared ring)', ISO, true],
  ['not isolated (postMessage fallback)', NOISO, false],
] as const) {
  test(`audio export: ${name}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'runs once');
    const errors = await boot(page, base);
    const iso = await page.evaluate(() => ({ iso: (globalThis as any).crossOriginIsolated === true, shared: (globalThis as any).__lsd.engine.shared }));
    expect(iso.iso).toBe(shared);
    expect(iso.shared).toBe(shared);
    // Count the worklet's 'rec' posts (there must be none on the shared path).
    await page.evaluate(() => {
      const g = globalThis as any;
      const port: MessagePort = g.__lsd.engine.node.port;
      g.__recPosts = 0;
      port.addEventListener('message', (e: MessageEvent) => {
        if ((e.data as { t?: string })?.t === 'rec') g.__recPosts++;
      });
    });
    const t0 = await page.evaluate(() => {
      (globalThis as any).__lsd.engine.startRecording();
      return performance.now();
    });
    for (let i = 0; i < 6; i++) {
      await page.mouse.click(150 + i * 110, 200 + (i % 3) * 90);
      await page.waitForTimeout(500);
    }
    const r = await page.evaluate(async (start) => {
      const e = (globalThis as any).__lsd.engine;
      const blob: Blob = await e.stopRecording();
      const wall = (performance.now() - start) / 1000;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { b64: btoa(s), wall, dropped: e.recordingDropped, posts: (globalThis as any).__recPosts };
    }, t0);
    const w = parseWav(Buffer.from(r.b64, 'base64'));
    console.log(`${name}: ${w.seconds.toFixed(3)} s of WAV for ${r.wall.toFixed(3)} s wall, ${w.rate} Hz, peak ${w.peak.toFixed(3)}, dropped ${r.dropped}, rec posts ${r.posts}`);
    expect(w.channels).toBe(2);
    expect(w.bits).toBe(16);
    expect([44100, 48000]).toContain(w.rate);
    expect(r.dropped).toBe(0);
    // Every frame the audio clock produced while recording: within the start/stop handshakes of the wall time.
    expect(w.seconds).toBeGreaterThan(r.wall - 0.25);
    expect(w.seconds).toBeLessThan(r.wall + 0.1);
    expect(w.peak).toBeGreaterThan(0.001);
    expect(w.peak).toBeLessThanOrEqual(1);
    if (shared) expect(r.posts).toBe(0);
    else expect(r.posts).toBeGreaterThan(0);
    // A second take right after the first works the same way.
    const again = await page.evaluate(async () => {
      const e = (globalThis as any).__lsd.engine;
      e.startRecording();
      await new Promise((res) => setTimeout(res, 700));
      const b: Blob = await e.stopRecording();
      return { size: b.size, dropped: e.recordingDropped };
    });
    expect(again.size).toBeGreaterThan(44 + 0.5 * 44100 * 4);
    expect(again.dropped).toBe(0);
    expect(errors).toEqual([]);
  });
}
