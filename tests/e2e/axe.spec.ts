/**
 * Automated accessibility scan with axe-core (MPL-2.0, test-only; owner approved 2026-12-10).
 * Opens each Operator Strip panel and fails on serious or critical violations.
 * color-contrast is off: the default faint text is 2.6:1 by owner decision; High contrast is the accessible path
 * (docs/ACCESSIBILITY-AUDIT.md row 10).
 * Run: LSD_BASE=<dist server> npx playwright test tests/e2e/axe.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AXE = require.resolve('axe-core/axe.min.js');
const BASE = process.env.LSD_BASE ?? '';
test.setTimeout(120_000);

async function boot(page: Page): Promise<void> {
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });
  const vp = page.viewportSize()!;
  await page.mouse.click(30, vp.height / 2);
  await page.evaluate(() => {
    const g = (globalThis as any).__lsd.ui;
    g.state.glyphsReady = true;
    g.state.activityAt = performance.now();
  });
  await page.addScriptTag({ path: AXE });
}

async function scan(page: Page, include?: string) {
  return page.evaluate(async (sel) => {
    const axe = (globalThis as any).axe;
    const r = await axe.run(sel ? { include: [sel] } : document, {
      resultTypes: ['violations'],
      rules: { 'color-contrast': { enabled: false } },
    });
    return r.violations
      .filter((v: any) => v.impact === 'serious' || v.impact === 'critical')
      .map((v: any) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n: any) => n.target.join(' ')).join(' | ')}`);
  }, include);
}

test('the void and the Strip have no serious accessibility violations', async ({ page }) => {
  await boot(page);
  expect(await scan(page)).toEqual([]);
});

test('every Strip panel has no serious accessibility violations', async ({ page }) => {
  await boot(page);
  const names = ['Time', 'Laws', 'Chip', 'Dimensions'];
  const failures: string[] = [];
  for (const name of names) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('dialog', { name })).toBeVisible();
    await page.waitForTimeout(800);
    for (const v of await scan(page, '[role="dialog"]')) failures.push(`${name}: ${v}`);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name })).toHaveCount(0);
  }
  expect(failures).toEqual([]);
});
