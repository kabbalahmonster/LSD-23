import { test, expect } from '@playwright/test';
test.setTimeout(150_000);

const probe = () => {
  const g = (globalThis as any).__lsd;
  const s: Float64Array = g.channels.snapMain.read();
  const r: Float64Array = g.channels.reportMain.read();
  return { iso: (globalThis as any).crossOriginIsolated, shared: g.channels.shared, audio: g.engine?.context.state, started: s[21], n: s[13], repSeq: r[0], peak: r[6] };
};

test('postMessage fallback: plays without cross-origin isolation', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('https://localhost:5224/');
  await page.waitForFunction(() => (globalThis as any).__lsd?.engine, null, { timeout: 30000 });
  await page.mouse.click(400, 300);
  await page.waitForTimeout(800);
  await page.mouse.click(500, 350);
  await page.waitForTimeout(2500);
  const s = await page.evaluate(probe);
  console.log(JSON.stringify(s));
  expect(s.iso).toBe(false);
  expect(s.shared).toBe(false);
  expect(s.audio).toBe('running');
  expect(s.started).toBe(1);
  expect(s.n).toBeGreaterThan(0);
  expect(s.repSeq).toBeGreaterThan(5);
  expect(s.peak).toBeGreaterThan(0.001);
  expect(errors).toEqual([]);
});

test('installed PWA launches offline', async ({ page, context }) => {
  await page.goto('https://localhost:5225/');
  await page.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready.then(() => true), null, { timeout: 30000 });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => (globalThis as any).__lsd?.engine, null, { timeout: 30000 });
  await page.mouse.click(400, 300);
  await page.waitForTimeout(1500);
  const s = await page.evaluate(probe);
  expect(s.started).toBe(1);
  await context.setOffline(false);
});
