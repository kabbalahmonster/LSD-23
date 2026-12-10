/**
 * Owner report (Session 6): Space for Big Crunch "stopped working". A mouse-clicked UI button kept
 * focus and took Space. Now Space goes to the world unless the keyboard focused the control, and a
 * press on the void hands keys back to the world. Production build (LSD_BASE, default :5225).
 */
import { test, expect, type Page } from '@playwright/test';

const BASE = process.env.LSD_BASE ?? 'https://localhost:5225';
test.setTimeout(90_000);
test.use({
  launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--disable-gpu', '--disable-software-rasterizer'] },
  viewport: { width: 1000, height: 640 },
  serviceWorkers: 'block',
});

const crunchPhase = (page: Page) => page.evaluate(() => (globalThis as any).__lsd.channels.snapMain.read()[17] as number);

async function open(page: Page): Promise<void> {
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });
  await page.mouse.click(30, 320);
  await page.waitForFunction(() => (globalThis as any).__lsd.channels.snapMain.read()[21] > 0, null, { timeout: 30_000 });
}

test('Space crunches after a mouse click on an Action Row key, and Tab-focused keys still take Space', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Backquote'); // open the Macro Deck
  const reseat = page.getByRole('button', { name: 'Reseat', exact: true });
  await expect(reseat).toBeVisible({ timeout: 10_000 });
  await reseat.click();
  await page.keyboard.down('Space');
  await expect.poll(() => crunchPhase(page), { timeout: 5_000 }).toBe(1);
  await page.keyboard.up('Space');
  await expect.poll(() => crunchPhase(page), { timeout: 15_000 }).toBe(0);

  // The owner's case: a corner glyph clicked with the mouse, its panel closed: focus sits on a button.
  await page.keyboard.press('Backquote'); // close the deck
  await page.getByRole('button', { name: 'Laws', exact: true }).click();
  await page.getByRole('button', { name: /^Close / }).first().click();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON');
  await page.keyboard.down('Space');
  await expect.poll(() => crunchPhase(page), { timeout: 5_000 }).toBe(1);
  await page.keyboard.up('Space');
  await expect.poll(() => crunchPhase(page), { timeout: 15_000 }).toBe(0);
  // No panel opened from that Space.
  await expect(page.getByRole('button', { name: /^Close / })).toHaveCount(0);

  // Keyboard focus: Tab onto the Laws glyph, then Space presses it (opens its panel), as before.
  let focused = false;
  for (let i = 0; i < 40 && !focused; i++) {
    await page.keyboard.press('Tab');
    focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Laws');
  }
  expect(focused).toBe(true);
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: /^Close / })).toHaveCount(1);
  expect(await crunchPhase(page)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Close / })).toHaveCount(0);

  // A press on the void gives the keys back to the world.
  await page.mouse.click(30, 320);
  const tag = await page.evaluate(() => document.activeElement?.tagName ?? 'BODY');
  expect(tag).not.toBe('BUTTON');
});
