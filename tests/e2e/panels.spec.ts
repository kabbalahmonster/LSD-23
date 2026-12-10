/**
 * Browser test (24 §Browser tests): "Panels open and don't pause the world."
 *
 * With each corner panel open, the Sim keeps publishing snapshots, musical time keeps moving, the audio
 * clock keeps running and the Pulsar keeps sounding. Runs on the production build (:5225, or LSD_BASE),
 * with WebGL off like groovebox.spec.ts: this is about time, not pixels.
 */
import { test, expect, type Page } from '@playwright/test';

const BASE = process.env.LSD_BASE ?? 'https://localhost:5225';
test.setTimeout(120_000);
test.use({
  launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--disable-gpu', '--disable-software-rasterizer'] },
  viewport: { width: 1000, height: 640 },
  serviceWorkers: 'block',
});

/** Snapshot sequence, absolute beat, audio frame and report peak. */
const clock = (page: Page) =>
  page.evaluate(() => {
    const g = (globalThis as any).__lsd;
    const s: Float64Array = g.channels.snapMain.read();
    const rep: Float64Array = g.channels.reportMain.read();
    return { seq: s[0], beat: s[2], started: s[21], audioTime: g.engine?.context.currentTime ?? 0, audio: g.engine?.context.state ?? 'none', peak: rep[6] };
  });

test('every corner panel can be open while the world keeps running', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });
  await page.mouse.click(500, 320); // first touch
  await page.waitForFunction(() => (globalThis as any).__lsd.channels.snapMain.read()[21] > 0, null, { timeout: 30_000 });
  await page.mouse.dblclick(620, 240); // a Pulsar, so something keeps sounding
  await page.waitForTimeout(1500);

  for (const name of ['Time', 'Chip', 'Laws', 'Dimensions']) {
    await page.evaluate(() => {
      const g = (globalThis as any).__lsd.ui;
      g.state.glyphsReady = true;
      g.state.activityAt = performance.now();
    });
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('dialog', { name })).toBeVisible();
    const a = await clock(page);
    let peak = 0; // the report's peak is per report window: take the loudest over the wait
    for (let i = 0; i < 25; i++) {
      await page.waitForTimeout(100);
      peak = Math.max(peak, (await clock(page)).peak);
    }
    const b = await clock(page);
    expect(b.started, name).toBe(1);
    expect(b.audio, name).toBe('running');
    expect(b.seq - a.seq, `${name}: snapshots keep coming`).toBeGreaterThan(20);
    expect(b.beat - a.beat, `${name}: musical time moves`).toBeGreaterThan(1);
    expect(b.audioTime - a.audioTime, `${name}: the audio clock runs`).toBeGreaterThan(1.5);
    expect(peak, `${name}: still sounding`).toBeGreaterThan(0.001);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name })).toBeHidden();
  }
  expect(errors).toEqual([]);
});
