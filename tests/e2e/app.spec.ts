import { test, expect, type Page } from '@playwright/test';

const SH = { seq: 0, objectCount: 13, started: 21 };
const OBJ = { base: 64, stride: 16 };

async function state(page: Page) {
  return page.evaluate(() => {
    const g = (globalThis as any).__lsd;
    const s: Float64Array = g.channels.snapMain.read();
    const kinds: number[] = [];
    for (let i = 0; i < s[13]; i++) kinds.push(s[64 + i * 16 + 1]);
    const rep: Float64Array = g.channels.reportMain.read();
    return {
      iso: (globalThis as any).crossOriginIsolated,
      audio: g.engine?.context.state ?? 'none',
      seq: s[0], started: s[21], kinds,
      repSeq: rep[0], pressure: rep[2], free: rep[4], peak: rep[6], load: rep[16],
      stats: g.renderer.stats(),
    };
  });
}

test.setTimeout(150_000);
test('boots, wakes on first touch, gestures make matter, all threads alive', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  await page.waitForFunction(() => (globalThis as any).__lsd?.engine, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `test-results/${info.project.name}-0-before.png` });
  const vp = page.viewportSize()!;
  const cx = vp.width / 2, cy = vp.height / 2;
  await page.mouse.click(cx, cy);
  await page.waitForTimeout(1500);
  let s = await state(page);
  expect(s.iso).toBe(true);
  expect(s.audio).toBe('running');
  expect(s.started).toBe(1);
  // more gestures: taps, double-tap (Pulsar), hold (Mass), drag (Stream)
  await page.mouse.click(cx - 80, cy + 60);
  await page.mouse.dblclick(cx + 90, cy - 70);
  await page.mouse.move(cx - 60, cy - 90); await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
  await page.mouse.move(cx - 150, cy + 120); await page.mouse.down();
  for (let i = 0; i < 20; i++) { await page.mouse.move(cx - 150 + i * 12, cy + 120 - Math.sin(i / 3) * 40); await page.waitForTimeout(16); }
  await page.mouse.up();
  await page.waitForTimeout(2500);
  s = await state(page);
  console.log(JSON.stringify(s));
  // Evidence, not a gate: software GL in CI can be too slow to capture a frame in time.
  await page.screenshot({ path: `test-results/${info.project.name}-1-playing.png`, timeout: 60000 }).catch(() => undefined);
  expect(s.repSeq).toBeGreaterThan(10);
  expect(s.kinds).toContain(4); // Pulsar
  expect(s.kinds).toContain(2); // Mass
  expect(s.peak).toBeGreaterThan(0.001); // audible output
  expect(s.peak).toBeLessThanOrEqual(0.9); // under the −1 dBFS ceiling
  expect(errors).toEqual([]);
});
