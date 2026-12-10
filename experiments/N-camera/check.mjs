// Lab N0 headless check (throwaway): loads the lab build, starts it with a click, flies the camera, takes
// screenshots at 0.33×, 1× and 3×, and fails on console errors.
//   node experiments/N-camera/check.mjs https://localhost:5297/ [outDir] [chip]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'https://localhost:5297/';
const out = process.argv[3] ?? 'test-results/n-camera';
const chip = process.argv[4] ?? 'nebula';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${base}?chip=${chip}&q=3`);
await page.waitForTimeout(1500);
// First touch: starts audio (and so the Sim). Tap at Home's edge, where no scene matter sits.
await page.mouse.click(1180, 700);
await page.waitForTimeout(5000);
const shots = [
  ['home-1x', 0, 0, 1],
  ['field-0.33x', 0, 0, 1 / 3],
  ['topleft-1x', -1.6, 1, 1],
  ['topleft-3x', -1.6, 1, 3],
];
for (const [name, x, y, z] of shots) {
  await page.evaluate(([x, y, z]) => {
    const c = window.__cam;
    c.x = x;
    c.y = y;
    c.zoom = z;
    c.zooming = true; // hold the zoom (no 1× snap) for the picture
  }, [x, y, z]);
  // SwiftShader on a busy machine draws few frames: wait until a few have been drawn with this camera.
  const f0 = await page.evaluate(() => window.__core.frameN);
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(500);
    if ((await page.evaluate(() => window.__core.frameN)) >= f0 + 6 && i >= 3) break;
  }
  await page.screenshot({ path: `${out}/${chip}-${name}.png` });
  const text = await page.locator('#readout').textContent();
  const skipped = await page.evaluate(() => window.__core.stats().skippedFrames);
  console.log(name, '|', text.replace(/\n/g, ' | '), '| skipped frames', skipped);
}
// Map mode: a drag pans, and makes no matter.
await page.evaluate(() => (window.__cam.zooming = false));
await page.keyboard.press('KeyM');
const before = await page.evaluate(() => [window.__cam.x, window.__cam.y]);
await page.mouse.move(700, 400);
await page.mouse.down();
await page.mouse.move(500, 300, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
const after = await page.evaluate(() => [window.__cam.x, window.__cam.y]);
const readout = await page.locator('#readout').textContent();
console.log('map drag', before.map((v) => v.toFixed(2)), '→', after.map((v) => v.toFixed(2)), '|', readout.split('\n')[3]);
await page.keyboard.press('Home');
await page.waitForTimeout(800);
console.log('after Home', await page.evaluate(() => [window.__cam.x, window.__cam.y, window.__cam.zoom]));
console.log(errors.length ? `CONSOLE ERRORS:\n${errors.join('\n')}` : 'no console errors');
await browser.close();
process.exit(errors.length ? 1 : 0);
