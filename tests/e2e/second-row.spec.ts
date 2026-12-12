/**
 * The Hardware Bay's second row (28, D61), against the built app. Session 8 scaffold: no second-row chip is built yet.
 * - each socket's tray shows two rows of seven, labelled I and II
 * - the second row's packages are outlines (class `unfit`), not seatable: tapping one shows NOT FABRICATED and
 *   sends no swap, and there's no DATASHEET for it
 * - on a narrow phone each row keeps 44 px targets and scrolls sideways inside itself, never widening the panel
 * When a second-row chip is built (in BUILT_CHIPS), its package loses `unfit` and these counts change: update them.
 *
 *   LSD_BASE=http://127.0.0.1:5297 npx playwright test tests/e2e/second-row.spec.ts --project=phone
 */
import { test, expect, devices, type Page } from '@playwright/test';

const BASE = process.env.LSD_BASE ?? '';
test.setTimeout(90_000);

async function boot(page: Page): Promise<void> {
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });
  const vp = page.viewportSize()!;
  await page.mouse.click(30, vp.height / 2); // wake
  await page.evaluate(() => {
    const g = (globalThis as any).__lsd.ui;
    g.state.glyphsReady = true;
    g.state.activityAt = performance.now();
  });
}

async function openChip(page: Page) {
  await page.getByRole('button', { name: 'Chip', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Chip' });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const socket of ['Sound A', 'Video'] as const) {
  test(`${socket}: two rows of seven; every unbuilt second-row package is an outline`, async ({ page }) => {
    await boot(page);
    const dialog = await openChip(page);
    await dialog.getByRole('button', { name: new RegExp(`^${socket} socket`) }).click();
    const rows = dialog.locator('.tray .trow');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('button.chip')).toHaveCount(7);
    await expect(rows.nth(1).locator('button.chip')).toHaveCount(7);
    await expect(rows.nth(0).locator('button.chip.unfit')).toHaveCount(0);
    // Session 8: all seven are outlines. As chips are built (SECOND_ROW_BUILT) they turn into ordinary packages.
    const pkgs = await rows.nth(1).locator('button.chip').all();
    let outlines = 0;
    for (const b of pkgs) {
      const cls = (await b.getAttribute('class')) ?? '';
      if (/\bunfit\b/.test(cls)) {
        outlines++;
        expect(cls).not.toMatch(/\bbuilt\b/);
        await expect(b).toHaveAttribute('aria-disabled', 'true');
        await expect(b).toHaveAttribute('aria-label', /not fabricated/);
      }
    }
    expect(outlines).toBeGreaterThan(0);
  });
}

test('tapping a second-row package shows its part and NOT FABRICATED, and seats nothing', async ({ page }) => {
  await boot(page);
  const dialog = await openChip(page);
  await dialog.getByRole('button', { name: /^Sound A socket/ }).click();
  const before = await page.evaluate(() => (globalThis as any).__lsd.ui.state.chipA);
  const outline = dialog.locator('.tray .trow').nth(1).locator('button.chip.unfit').first();
  const name = ((await outline.getAttribute('aria-label')) ?? '').split(':')[0];
  await outline.click();
  await expect(dialog.locator('.detail')).toContainText(name.toUpperCase());
  await expect(dialog.locator('.detail')).toContainText(/LSD-[A-Z0-9]{2}23/);
  await expect(dialog.locator('.detail')).toContainText('NOT FABRICATED');
  await expect(dialog.getByRole('button', { name: `Datasheet for ${name}` })).toHaveCount(0);
  await page.waitForTimeout(3000); // longer than a bar: nothing lands
  expect(await page.evaluate(() => (globalThis as any).__lsd.ui.state.chipA)).toBe(before);
  expect(await page.evaluate(() => (globalThis as any).__lsd.ui.state.swapPending[0])).toBe(-1);
});

for (const width of [320, 360, 390]) {
  test(`both rows fit a ${width} px phone, 44 px targets, scrolling sideways`, async ({ browser }, info) => {
    test.skip(info.project.name !== 'phone', 'phone widths');
    const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width, height: 640 } });
    const page = await ctx.newPage();
    await boot(page);
    const dialog = await openChip(page);
    await page.waitForTimeout(300);
    const body = (await dialog.locator('.body').boundingBox())!;
    for (const row of await dialog.locator('.tray .rchips').all()) {
      const r = (await row.boundingBox())!;
      expect(r.x).toBeGreaterThanOrEqual(body.x - 0.5);
      expect(r.x + r.width).toBeLessThanOrEqual(body.x + body.width + 0.5);
      for (const b of await row.locator('button.chip').all()) {
        const bb = (await b.boundingBox())!;
        expect(bb.width).toBeGreaterThanOrEqual(44);
        expect(bb.height).toBeGreaterThanOrEqual(44);
      }
      // The last package can be scrolled into view, and it snaps.
      await row.locator('button.chip').last().scrollIntoViewIfNeeded();
      const last = (await row.locator('button.chip').last().boundingBox())!;
      expect(last.x + last.width).toBeLessThanOrEqual(r.x + r.width + 1);
    }
    await ctx.close();
  });
}
