/**
 * Navigable space, Map mode (26, N1): M lights Map mode and opens the field, a drag pans without making matter,
 * HOME brings the camera back, M again leaves it. Desktop wheel on empty space zooms.
 */
import { test, expect, type Page } from '@playwright/test';

type Cam = { x: number; y: number; zoom: number; tiles: number };
const cam = (page: Page): Promise<Cam> =>
  page.evaluate(() => {
    const c = (globalThis as any).__lsd.camera;
    return { x: c.x, y: c.y, zoom: c.zoom, tiles: c.tiles };
  });
const objects = (page: Page): Promise<number> => page.evaluate(() => (globalThis as any).__lsd.channels.snapMain.read()[13] as number); // SH.objectCount

test.setTimeout(120_000);
test('Map mode pans without making matter; HOME goes back; the wheel zooms on empty space', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.waitForFunction(() => (globalThis as any).__lsd?.camera, null, { timeout: 20000 });
  const vp = page.viewportSize()!;
  // The first touch: one ripple, which fades.
  await page.mouse.click(vp.width * 0.2, vp.height * 0.7);
  await page.waitForTimeout(1200);
  expect((await cam(page)).tiles).toBe(1); // closed until the player navigates

  await page.keyboard.press('KeyM');
  const mapKey = page.getByRole('button', { name: 'Map mode on. Tap to leave' });
  await expect(mapKey).toBeVisible();
  expect((await cam(page)).tiles).toBe(3);

  const n0 = await objects(page);
  await page.mouse.move(vp.width / 2, vp.height / 2);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2 + 200, vp.height / 2 + 80, { steps: 12 });
  await page.mouse.up();
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.mouse.click(vp.width / 2, vp.height / 2, { delay: 900 }); // a hold: would be a Mass
  await page.waitForTimeout(500);
  const c1 = await cam(page);
  expect(c1.x).toBeLessThan(0);
  expect(await objects(page)).toBeLessThanOrEqual(n0); // nothing new was made

  const home = page.getByRole('button', { name: 'Home: back to the centre' });
  await expect(home).toBeVisible();
  await home.click();
  await page.waitForTimeout(800);
  expect(await cam(page)).toMatchObject({ x: 0, y: 0, zoom: 1 });
  await expect(home).toHaveCount(0);

  await page.keyboard.press('KeyM');
  await expect(mapKey).toHaveCount(0);

  // Wheel on empty space (no Map mode): zooms.
  await page.mouse.move(vp.width * 0.75, vp.height * 0.6);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(300);
  expect((await cam(page)).zoom).toBeGreaterThan(1.12);
  await page.keyboard.press('Home');
  await page.waitForTimeout(800);
  expect((await cam(page)).zoom).toBe(1);
  expect(errors).toEqual([]);
});
