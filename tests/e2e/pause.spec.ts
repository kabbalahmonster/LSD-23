/** Full pause (owner, Session 7): the audio context suspends, the clock and world stop, the veil resumes it. */
import { test, expect, type Page } from '@playwright/test';

const audio = (page: Page) => page.evaluate(() => (globalThis as any).__lsd.engine?.context.state ?? 'none');
const seq = (page: Page) => page.evaluate(() => (globalThis as any).__lsd.channels.snapMain.read()[0] as number);

test.setTimeout(120_000);
test('P pauses world and sound; tapping the veil resumes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.waitForFunction(() => (globalThis as any).__lsd?.engine, null, { timeout: 20000 });
  const vp = page.viewportSize()!;
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.waitForTimeout(1500);
  expect(await audio(page)).toBe('running');

  await page.keyboard.press('KeyP');
  await expect(page.getByRole('button', { name: 'Paused. Tap to resume' })).toBeVisible();
  await page.waitForTimeout(600);
  expect(await audio(page)).toBe('suspended');
  const s0 = await seq(page);
  await page.waitForTimeout(1000);
  expect(await seq(page)).toBe(s0); // the Sim publishes nothing while paused

  // Gestures don't reach the world while paused (the veil takes them; keys are swallowed).
  await page.keyboard.press('KeyG');

  await page.getByRole('button', { name: 'Paused. Tap to resume' }).click();
  await page.waitForTimeout(1200);
  expect(await audio(page)).toBe('running');
  expect(await seq(page)).toBeGreaterThan(s0);
  await expect(page.getByRole('button', { name: 'Paused. Tap to resume' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
