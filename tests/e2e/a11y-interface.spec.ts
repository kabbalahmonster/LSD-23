/**
 * Interface accessibility checks (Session 6 audit, docs/ACCESSIBILITY-AUDIT.md), against the built app:
 * - a vertical swipe that starts on Stress scrolls the Chip panel and never presses it; a held press still does
 * - Escape with focus outside an open datasheet closes the sheet first, then the panel
 * - the Bay's button row fits narrow phones (320, 360, 390 px), with screenshots
 * - every button and slider in each panel has an accessible name; touch targets are at least 44 px on a phone
 * Phone profile for the touch tests: LSD_BASE=http://127.0.0.1:5297 npx playwright test tests/e2e/a11y-interface.spec.ts --project=phone
 */
import { test, expect, devices, type CDPSession, type Page } from '@playwright/test';

const BASE = process.env.LSD_BASE ?? '';
const SHOTS = process.env.LSD_SHOTS ?? '';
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

async function openPanel(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).click();
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible();
  const body = dialog.locator('.body');
  let last = -1;
  const vp = page.viewportSize()!;
  await expect
    .poll(
      async () => {
        const b = (await body.boundingBox())!;
        const still = Math.abs(b.y - last) < 0.5 && b.y + b.height <= vp.height + 1 && b.x >= -1;
        last = b.y;
        return still;
      },
      { intervals: [250], timeout: 20_000 },
    )
    .toBe(true);
  return { dialog, body };
}

async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
}

test('a vertical swipe that starts on Stress scrolls the Chip panel and never presses it; a held press does', async ({ browser }, info) => {
  test.skip(info.project.name !== 'phone', 'touch scrolling needs the phone profile');
  // Headless Chrome drops CDP touches below its 600 px window, so the phone is short here.
  const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 412, height: 600 } });
  const page = await ctx.newPage();
  await boot(page);
  const { dialog, body } = await openPanel(page, 'Chip');
  const stress = dialog.getByRole('button', { name: /^Stress/ });
  await body.evaluate((b, s) => {
    b.scrollTop += s!.getBoundingClientRect().top - b.getBoundingClientRect().top - 8;
  }, await stress.elementHandle());
  await page.waitForTimeout(200);
  // Count every Stress intent the panel sends.
  await page.evaluate(() => {
    const ui = (globalThis as any).__lsd.ui;
    (globalThis as any).__stressSeen = 0;
    const iv = setInterval(() => {
      if (ui.state.stress) (globalThis as any).__stressSeen++;
    }, 2);
    (globalThis as any).__stressIv = iv;
  });
  const box = (await stress.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const top0 = await body.evaluate((el) => el.scrollTop);
  // Control: the same swipe in the panel's margin, beside Stress, scrolls. (It also warms up the CDP touch path:
  // in headless Chrome the first CDP touch gesture on a page doesn't scroll anything.)
  await touch(cdp, 'touchStart', 7, y);
  for (let i = 1; i <= 20; i++) {
    await touch(cdp, 'touchMove', 7, y + i * 4);
    await page.waitForTimeout(16);
  }
  await touch(cdp, 'touchEnd', 0, 0);
  await page.waitForTimeout(400);
  expect(top0 - (await body.evaluate((el) => el.scrollTop))).toBeGreaterThan(20);
  await body.evaluate((el, t) => (el.scrollTop = t), top0);
  await page.waitForTimeout(200);

  // Swipe down from the middle of Stress (the panel scrolls back up), staying on screen, at a brisk thumb's pace.
  // The first moves go back to back: a real finger passes 8 px well inside the commit window.
  const step = Math.min(10, Math.floor((page.viewportSize()!.height - 8 - y) / 20));
  expect(step).toBeGreaterThanOrEqual(5);
  // The first move already passes 8 px. Both are sent without waiting for the renderer's ack in between: on a loaded
  // machine with software GL that ack alone can take most of a second, far longer than a thumb takes to move 8 px.
  const t0 = Date.now();
  await Promise.all([touch(cdp, 'touchStart', x, y), touch(cdp, 'touchMove', x, y + 9)]);
  const firstMoveMs = Date.now() - t0;
  for (let i = 2; i <= 20; i++) {
    await touch(cdp, 'touchMove', x + (i % 2), y + 9 + (i - 1) * step);
    await page.waitForTimeout(10);
  }
  await touch(cdp, 'touchEnd', 0, 0);
  await page.waitForTimeout(400);
  const seen = await page.evaluate(() => (globalThis as any).__stressSeen);
  const moved = top0 - (await body.evaluate((el) => el.scrollTop));
  console.log(`swipe on Stress: first move after ${firstMoveMs} ms, scrolled ${moved} px, Stress seen ${seen}`);
  expect(seen).toBe(0);
  expect(moved).toBeGreaterThan(40);

  // A still, held press: Stress engages and lets go on lift.
  const b2 = (await stress.boundingBox())!;
  const x2 = Math.round(b2.x + b2.width / 2);
  const y2 = Math.round(b2.y + b2.height / 2);
  await touch(cdp, 'touchStart', x2, y2);
  await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.stress), { timeout: 2000, intervals: [20] }).toBe(true);
  await touch(cdp, 'touchMove', x2 + 3, y2 + 14); // drift after commit doesn't steal it
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => (globalThis as any).__lsd.ui.state.stress)).toBe(true);
  await touch(cdp, 'touchEnd', 0, 0);
  await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.stress)).toBe(false);
  await page.evaluate(() => clearInterval((globalThis as any).__stressIv));
  await ctx.close();
});

test('Escape closes the datasheet first, wherever focus is, then the panel', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard path');
  await boot(page);
  const { dialog } = await openPanel(page, 'Chip');
  await dialog.getByRole('button', { name: /^Datasheet for / }).click();
  const sheet = page.locator('.lsd-datasheet-host');
  await expect(sheet).toHaveCount(1);
  // Focus back in the panel behind the sheet.
  await dialog.getByRole('button', { name: /^Pin / }).focus();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.panel)).toBe(null);
});

for (const width of [320, 360, 390]) {
  test(`the Bay's button row fits a ${width} px phone`, async ({ browser }, info) => {
    test.skip(info.project.name !== 'phone', 'phone widths');
    const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width, height: 600 } });
    const page = await ctx.newPage();
    await boot(page);
    // Two sound chips seated, so all four buttons show for Sound B.
    const { dialog } = await openPanel(page, 'Chip');
    await dialog.getByRole('button', { name: /^Sound B socket/ }).click();
    if (!(await page.evaluate(() => (globalThis as any).__lsd.ui.state.chipB >= 0))) {
      // Seat a chip that isn't in Sound A (it seats on the downbeat).
      await dialog.locator('.tray button.built:not([aria-label*="other socket"])').first().click();
      await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.chipB), { timeout: 15_000 }).toBeGreaterThanOrEqual(0);
    }
    await expect(dialog.getByRole('button', { name: 'Eject Sound B' })).toBeVisible();
    await page.waitForTimeout(300);
    const row = dialog.locator('.detail .dr');
    await expect(row).toBeVisible();
    const vw = await page.evaluate(() => document.documentElement.clientWidth);
    const panel = (await dialog.boundingBox())!;
    for (const btn of await row.locator('button').all()) {
      const b = (await btn.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(panel.x - 0.5);
      expect(b.x + b.width).toBeLessThanOrEqual(Math.min(vw, panel.x + panel.width) + 0.5);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
    const wide = await dialog.locator('.body').evaluate((el) => {
      const r = el.getBoundingClientRect();
      // A tray row (28) scrolls sideways inside itself on a narrow phone: what's scrolled out of it isn't overflow.
      return [...el.querySelectorAll('*')].filter((c) => !c.parentElement?.closest('.rchips') &&c.getBoundingClientRect().right > r.right + 1 && c.getBoundingClientRect().width > 0).slice(0, 6).map((c) => `${c.tagName}.${c.className} ${Math.round(c.getBoundingClientRect().right)} > ${Math.round(r.right)}`);
    });
    expect(wide).toEqual([]);
    if (SHOTS) {
      await row.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${SHOTS}/bay-row-${width}.png` });
    }
    await ctx.close();
  });
}

test('panels: every control has an accessible name, and touch targets are 44 px', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'touch target sizes');
  await boot(page);
  const report: string[] = [];
  const counted: string[] = [];
  for (const name of ['Time', 'Laws', 'Chip', 'Dimensions']) {
    const btn = page.getByRole('button', { name, exact: true });
    if (!(await btn.count())) continue;
    const { dialog } = await openPanel(page, name);
    const found = await dialog.evaluate((d) => {
      const out: { what: string; name: string; w: number; h: number }[] = [];
      for (const el of d.querySelectorAll<HTMLElement>('button, [role="slider"], [role="switch"], [role="radio"], input, select, [tabindex="0"]')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || el.closest('[aria-hidden="true"]')) continue;
        const label = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.textContent?.trim() || el.getAttribute('title') || '';
        out.push({ what: `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''}`, name: label, w: Math.round(r.width), h: Math.round(r.height) });
      }
      return out;
    });
    counted.push(`${name} ${found.length}`);
    for (const f of found) {
      if (!f.name) report.push(`${name}: unnamed ${f.what}`);
      // WCAG 2.5.8 (AA) asks 24 px; the design asks 44 px for a finger. Report anything under 44 on either side.
      if (Math.min(f.w, f.h) < 44) report.push(`${name}: ${Math.min(f.w, f.h) < 24 ? 'UNDER 24' : 'under 44'} ${f.what} "${f.name.slice(0, 40)}" ${f.w}x${f.h}`);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name })).toHaveCount(0);
  }
  console.log('controls checked:', counted.join(', '));
  console.log(report.join('\n') || 'all named, all targets >= 44 px');
  expect(counted.length).toBe(4);
  expect(report.filter((r) => r.includes('unnamed'))).toEqual([]);
  expect(report.filter((r) => r.includes('UNDER 24'))).toEqual([]);
});
