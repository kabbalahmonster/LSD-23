/**
 * Owner's phone report (Session 5): in the Chip panel, a swipe up or down that started on a slider
 * grabbed the slider instead of scrolling. Real touches (CDP touch events go through Chrome's input
 * pipeline, so touch-action and pointercancel behave as on a phone): a vertical swipe starting on a
 * slider scrolls the panel and leaves the slider alone; a sideways drag on it still moves it.
 * Phone profile only: npx playwright test tests/e2e/panel-scroll.spec.ts --project=phone
 */
import { test, expect, type CDPSession, type Page } from '@playwright/test';

const BASE = process.env.LSD_BASE ?? '';
test.setTimeout(90_000);

async function swipe(cdp: CDPSession, page: Page, x0: number, y0: number, dx: number, dy: number): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
  const n = 22;
  for (let i = 1; i <= n; i++) {
    // A real thumb wobbles a little across the main direction.
    const wob = i % 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / n + (dy ? wob : 0), y: y0 + (dy * i) / n + (dx ? wob : 0), id: 1 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('a vertical swipe that starts on a slider scrolls the Chip panel; a sideways drag still moves the slider', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'touch scrolling needs the phone profile');
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });
  const vp = page.viewportSize()!;
  await page.touchscreen.tap(30, vp.height / 2); // wake
  await page.evaluate(() => {
    const g = (globalThis as any).__lsd.ui;
    g.state.glyphsReady = true;
    g.state.activityAt = performance.now();
  });
  await page.getByRole('button', { name: 'Chip', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Chip' });
  await expect(dialog).toBeVisible();
  const body = dialog.locator('.body');
  // The sheet slides in on a spring (slow under software GL): wait until it's fully up and still.
  let last = -1;
  await expect
    .poll(
      async () => {
        const b = (await body.boundingBox())!;
        const still = Math.abs(b.y - last) < 0.5 && b.y + b.height <= vp.height + 1;
        last = b.y;
        return still;
      },
      { intervals: [250], timeout: 20_000 },
    )
    .toBe(true);

  // A horizontal slider near the top of the panel body, with plenty of panel below it to scroll to.
  const slider = dialog.locator('[role="slider"][aria-orientation="horizontal"]').first();
  await body.evaluate((b, s) => {
    b.scrollTop += s!.getBoundingClientRect().top - b.getBoundingClientRect().top - 20;
  }, await slider.elementHandle());
  await page.waitForTimeout(200);
  expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeGreaterThan(100);
  const box = (await slider.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);

  // Sideways: the slider moves, and the panel doesn't.
  const top0 = await body.evaluate((el) => el.scrollTop);
  const v0 = Number(await slider.getAttribute('aria-valuenow'));
  const right = v0 <= 50;
  await swipe(cdp, page, Math.round(box.x + box.width * (right ? 0.2 : 0.8)), Math.round(box.y + box.height / 2), (right ? 1 : -1) * box.width * 0.5, 0);
  await page.waitForTimeout(800); // the cap settles
  const v1 = Number(await slider.getAttribute('aria-valuenow'));
  expect(Math.abs(v1 - v0)).toBeGreaterThan(20);
  expect(Math.abs((await body.evaluate((el) => el.scrollTop)) - top0)).toBeLessThan(2);

  // Up 220 px from a third of the way along the same track: the content scrolls, the slider stays put.
  await swipe(cdp, page, Math.round(box.x + box.width / 3), Math.round(box.y + box.height / 2), 0, -220);
  await page.waitForTimeout(800); // time for the cap to settle, had it (wrongly) moved
  expect((await body.evaluate((el) => el.scrollTop)) - top0).toBeGreaterThan(60);
  await expect(slider).toHaveAttribute('aria-valuenow', String(v1));
});
