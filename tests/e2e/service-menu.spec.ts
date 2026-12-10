/**
 * SERVICE MENU additions (owner, 2026-12-10): the Operator's Guide link next to the Service Manual, the ROLLBACK
 * handle on the rollback slot (#0184) and the Shake to Reseat setting (#0207). Built app only (the guide is a build
 * output): LSD_BASE=https://localhost:<port> npx playwright test tests/e2e/service-menu.spec.ts --project=desktop
 */
import { test, expect, type Page } from '@playwright/test';

const BASE = process.env.LSD_BASE ?? 'https://localhost:5225';
test.setTimeout(120_000);

async function boot(page: Page, url = `${BASE}/`): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });
}

async function wakeAndOpenServiceMenu(page: Page): Promise<void> {
  const vp = page.viewportSize()!;
  await page.mouse.click(40, vp.height / 2);
  await page.waitForFunction(() => (globalThis as any).__lsd.ui.state.started, null, { timeout: 10_000 });
  await page.evaluate(() => ((globalThis as any).__lsd.ui.state.settingsOpen = true));
  await expect(page.getByRole('dialog', { name: 'Service menu' })).toBeVisible();
}

/** Raw IndexedDB, as the app stores it: Cartridge JSON strings under fixed keys. */
function idb(page: Page, op: 'get' | 'put', key: string, value?: string): Promise<string | null> {
  return page.evaluate(
    ([op, key, value]) =>
      new Promise<string | null>((resolve, reject) => {
        const req = indexedDB.open('lsd23', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('cartridges');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const t = req.result.transaction('cartridges', op === 'get' ? 'readonly' : 'readwrite');
          const s = t.objectStore('cartridges');
          const r = op === 'get' ? s.get(key!) : s.put(value!, key!);
          t.oncomplete = () => resolve(op === 'get' ? ((r.result as string | undefined) ?? null) : null);
          t.onerror = () => reject(t.error);
        };
      }),
    [op, key, value] as const,
  );
}

/** A share fragment, made the way the app makes one (deflate-raw, base64url). */
function shareFragment(page: Page, json: string): Promise<string> {
  return page.evaluate(async (json) => {
    const z = new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    let bin = '';
    for (const b of z) bin += String.fromCharCode(b);
    return 'c=' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }, json);
}

test("the Operator's Guide is in the SERVICE MENU, next to the Service Manual, and opens as a page", async ({ page, context }, info) => {
  test.skip(info.project.name !== 'desktop', 'one profile is enough');
  await boot(page);
  // Nothing before the first touch (rule 12).
  await expect(page.getByRole('link', { name: /Operator's Guide/ })).toHaveCount(0);
  await wakeAndOpenServiceMenu(page);
  const link = page.getByRole('link', { name: "Operator's Guide (opens in a new tab)" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', /operators-guide\.html$/);
  await expect(link).toHaveAttribute('target', '_blank');
  // Next to the Service Manual: directly above it.
  const order = await page.evaluate(() => [...document.querySelectorAll('.sheet a')].map((a) => a.getAttribute('aria-label')));
  expect(order.slice(-2)).toEqual(["Operator's Guide (opens in a new tab)", 'Service Manual (download)']);
  // The Shake to Reseat setting is there too, off by default.
  await expect(page.getByRole('switch', { name: 'Shake to Reseat' })).toHaveAttribute('aria-checked', 'false');
  const [guide] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await guide.waitForLoadState();
  await expect(guide).toHaveTitle("LSD-23 Operator's Guide");
  await expect(guide.locator('h2').first()).toBeVisible();
  expect(await guide.locator('script').count()).toBe(0);
  // Precached for offline reading.
  const sw = await (await page.request.get(`${BASE}/sw.js`)).text();
  expect(sw).toContain('"/operators-guide.html"');
});

test('ROLLBACK swaps back the universe a shared link replaced, and keeps the one it leaves', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one profile is enough');
  await boot(page);
  await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.rollback)).toBeNull();
  // A universe of our own in the autosave, then a shared link opened over it.
  await idb(page, 'put', '__autosave__', JSON.stringify({ format: 1, tempo: { bpm: 91, swing: 50 }, label: { title: 'MINE', catalogue: '' } }));
  const frag = await shareFragment(page, JSON.stringify({ format: 1, tempo: { bpm: 151, swing: 50 }, label: { title: 'LINKED', catalogue: '' } }));
  await page.goto('about:blank');
  await boot(page, `${BASE}/#${frag}`);
  await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.rollback?.title), { timeout: 10_000 }).toBe('MINE');
  expect(JSON.parse((await idb(page, 'get', '__rollback__'))!).label.title).toBe('MINE');

  await wakeAndOpenServiceMenu(page);
  const handle = page.getByRole('button', { name: /^Rollback/ });
  await expect(handle).toBeVisible();
  await Promise.all([page.waitForEvent('load'), handle.click()]);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });

  // Back: the old universe is the session, and the linked one waits in the slot (built from the Clean Image).
  const auto = JSON.parse((await idb(page, 'get', '__autosave__'))!);
  expect(auto.label.title).toBe('MINE');
  expect(auto.tempo.bpm).toBe(91);
  const slot = JSON.parse((await idb(page, 'get', '__rollback__'))!);
  expect(slot.tempo.bpm).toBe(151);
  await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.rollback !== null)).toBe(true);
  expect(page.url()).not.toContain('#c=');
});
