/**
 * Phase 3's gate, automated half: "a track can be made and saved, shared to another device, and reopened."
 *
 * Runs on the production build (:5225, cross-origin isolated). WebGL is switched off for this file, so the
 * renderer takes its Canvas 2D fallback: the gate is about the Cartridge, and software GL can starve the page
 * on a loaded machine (STATE-REPORT item 0). What's on screen under real WebGL isn't covered here.
 *
 * "Another device" is a fresh browser context: no IndexedDB, no localStorage, no service worker.
 */
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BASE = process.env.LSD_BASE ?? 'https://localhost:5225';
test.setTimeout(120_000);
test.use({
  launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--disable-gpu', '--disable-software-rasterizer'] },
  viewport: { width: 1000, height: 640 },
  serviceWorkers: 'block', // so page.route sees /__lan; the offline path has its own test in platform.spec
});

/** Longer than a bar at any tempo this test reaches: a kit lands on the next beat, a pair on the next bar. */
const BAR_MS = 3000;

async function open(page: Page, url = `${BASE}/`): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui, null, { timeout: 30_000 });
  return errors;
}

/** First touch somewhere empty: a Pulse, which leaves nothing persistent behind. */
async function wake(page: Page): Promise<void> {
  await page.mouse.click(30, 320);
  await page.waitForFunction(() => (globalThis as any).__lsd.channels.snapMain.read()[21] > 0, null, { timeout: 30_000 });
}

/** The world as a Cartridge, the same way Save builds it. */
const world = (page: Page) => page.evaluate(() => (globalThis as any).__lsd.cartridge());

interface W {
  matter: { kind: number; nx: number; ny: number }[];
  ghosts: { lengthBars: number; muted: boolean; intents: number[] }[];
  macros: Record<string, number>;
  dimension: { slot: number };
  tempo: unknown;
  key: unknown;
  chips: unknown;
  kit: number;
  threshold: unknown;
  label: { title: string; catalogue: string };
}

/** Everything a Cartridge promises, ignoring where orbiting things happen to be at this instant. */
function recipe(w: W) {
  return {
    kinds: w.matter.map((o) => o.kind).sort(),
    ghosts: w.ghosts.map((g) => ({ bars: g.lengthBars, muted: g.muted, n: g.intents.length })),
    macros: w.macros,
    dimension: w.dimension.slot,
    tempo: w.tempo,
    key: w.key,
    chips: w.chips,
    kit: w.kit,
    threshold: w.threshold,
  };
}

async function openPanel(page: Page, name: string): Promise<void> {
  await page.evaluate(() => {
    const g = (globalThis as any).__lsd.ui;
    g.state.glyphsReady = true;
    g.state.activityAt = performance.now();
  });
  const glyph = page.getByRole('button', { name, exact: true });
  await glyph.click();
  await expect(page.getByRole('dialog', { name })).toBeVisible();
}

/** Make something: matter by gesture, a macro from the Deck, a Ghost from Capture, a Dimension from the panel. */
async function makeSomething(page: Page): Promise<W> {
  await wake(page);
  await page.mouse.dblclick(620, 240); // Pulsar
  await page.mouse.move(380, 200);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up(); // Mass
  for (let i = 0; i < 6; i++) {
    await page.mouse.click(300 + i * 40, 400);
    await page.waitForTimeout(120);
  }

  await page.keyboard.press('Backquote'); // Macro Deck
  const crunch = page.getByRole('slider', { name: /crunch/i });
  await crunch.focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');

  // Ghost: Capture the bars just played.
  await page.getByRole('button', { name: 'Capture' }).dispatchEvent('pointerdown', { pointerId: 1, button: 0 });
  await page.getByRole('button', { name: 'Capture' }).dispatchEvent('pointerup', { pointerId: 1, button: 0 });
  await page.waitForFunction(() => (globalThis as any).__lsd.ui.state.ghosts.length > 0, null, { timeout: 30_000 });
  await page.keyboard.press('Backquote');

  await openPanel(page, 'Dimensions');
  await page.getByRole('button', { name: /^Dimension 9:/ }).click();
  // A Dimension lands on the next bar line; the World reports it from then on.
  await expect.poll(async () => ((await world(page)) as W).dimension.slot, { timeout: 15_000 }).toBe(9);
  await page.waitForTimeout(4000); // The slot is reported as soon as it's scheduled; its music lands a bar later.
  // A Dimension brings its own kit, so these come after it. The picks a Cartridge has to carry that the Sim doesn't
  // save itself: kit (Intent.setKit) and Threshold pair (Intent.setThresholdPair).
  await page.evaluate(() => {
    const g = (globalThis as any).__lsd.ui;
    g.send(53, 1);
    g.send(33, 3, 14);
  });
  const w0: W = await world(page);
  expect(w0.matter.map((o) => o.kind)).toContain(4); // Pulsar
  expect(w0.matter.map((o) => o.kind)).toContain(2); // Mass
  expect(w0.ghosts.length).toBeGreaterThan(0);
  expect(w0.ghosts[0].intents.length).toBeGreaterThan(0);
  expect(w0.dimension.slot).toBe(9);
  expect(w0.macros.crunch).not.toBeCloseTo(0.3, 2);
  await expect.poll(async () => ((await world(page)) as W).kit, { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(BAR_MS); // the pair's choices apply on the next bar
  return world(page);
}

function freshDevice(page: Page): Promise<BrowserContext> {
  return page.context().browser()!.newContext({ ignoreHTTPSErrors: true, viewport: { width: 412, height: 915 } });
}

test('save a Cartridge, reload, insert it: the world comes back', async ({ page }) => {
  const errors = await open(page);
  const before = await makeSomething(page);

  await page.getByRole('textbox', { name: 'Cartridge title' }).fill('gate test');
  await page.getByRole('button', { name: 'Save this universe as a Cartridge' }).click();
  await expect(page.getByRole('dialog', { name: 'Dimensions' }).getByRole('status')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Saved Cartridges' }).getByRole('listitem')).toHaveCount(1);

  await page.reload();
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui);
  await wake(page);
  await openPanel(page, 'Dimensions');
  await page.getByRole('button', { name: 'Insert gate test' }).click();

  // Inserting reboots into the Cartridge; the first touch starts it.
  await page.waitForTimeout(1500);
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui);
  await wake(page);
  await page.waitForTimeout(BAR_MS);
  const after: W = await world(page);
  expect(recipe(after)).toEqual(recipe(before));
  expect(errors).toEqual([]);
});

test('hard reload keeps the session', async ({ page }) => {
  await open(page);
  const before = await makeSomething(page);
  await page.waitForTimeout(6000); // the session copy is at most a few seconds old
  await page.reload();
  await page.waitForFunction(() => (globalThis as any).__lsd?.ui);
  await wake(page);
  await page.waitForTimeout(BAR_MS);
  const after: W = await world(page);
  expect(recipe(after)).toEqual(recipe(before));
});

test('a share link reopens the same world on another device', async ({ page, context }) => {
  await open(page);
  const before = await makeSomething(page);
  await page.getByRole('button', { name: 'Share this universe as a link' }).click();
  // Served from localhost with no LAN address known, so the link is shown rather than copied. Other reaches: below.
  const link = await page.getByRole('textbox', { name: 'Share link' }).inputValue();
  expect(link).toContain('#c=');
  console.log(`share link: ${link.length} chars`);
  expect(link.length).toBeLessThan(8192 + 64);

  const other = await freshDevice(page);
  const p2 = await other.newPage();
  const errors = await open(p2, link);
  await p2.mouse.click(30, 320);
  await p2.waitForFunction(() => (globalThis as any).__lsd.channels.snapMain.read()[21] > 0);
  await p2.waitForTimeout(BAR_MS);
  const after: W = await world(p2);
  expect(recipe(after)).toEqual(recipe(before));
  expect(p2.url()).not.toContain('#c='); // the link is consumed, not left to reload over the session
  expect(errors).toEqual([]);
  await other.close();
});

test('a link from localhost moves to the LAN address when the server knows it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  await page.route('**/__lan', (r) => r.fulfill({ json: { addresses: ['192.168.1.23'] } }));
  await open(page);
  await wake(page);
  await openPanel(page, 'Dimensions');
  await page.getByRole('button', { name: 'Share this universe as a link' }).click();
  await expect(page.getByRole('dialog', { name: 'Dimensions' }).getByRole('status')).toContainText('SAME NETWORK ONLY');
  const link: string = await page.evaluate(() => navigator.clipboard.readText());
  expect(link.startsWith(`https://192.168.1.23:${new URL(BASE).port}/#c=`)).toBe(true);
});

test('a link from localhost with no LAN address is shown with a warning, not handed out', async ({ page }) => {
  await page.route('**/__lan', (r) => r.fulfill({ status: 404, body: 'no' }));
  await open(page);
  await wake(page);
  await openPanel(page, 'Dimensions');
  await page.getByRole('button', { name: 'Share this universe as a link' }).click();
  const box = page.locator('.linkbox');
  await expect(box).toContainText('ONLY REACHES THIS MACHINE');
  await expect(box.getByRole('textbox', { name: 'Share link' })).toHaveValue(/localhost.*#c=/);
  const dl = page.waitForEvent('download');
  await box.getByRole('button', { name: 'Save this share as a .lsd23 file' }).click();
  expect((await dl).suggestedFilename()).toMatch(/\.lsd23$/);
});

test('with no clipboard at all the link is shown for copying by hand', async ({ page }) => {
  await page.route('**/__lan', (r) => r.fulfill({ json: { addresses: ['192.168.1.23'] } }));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.execCommand = () => false;
  });
  let files = 0;
  page.on('download', () => files++);
  await open(page);
  await wake(page);
  await openPanel(page, 'Dimensions');
  await page.getByRole('button', { name: 'Share this universe as a link' }).click();
  const box = page.locator('.linkbox');
  await expect(box).toContainText('COPY THE LINE BY HAND');
  await expect(box.getByRole('textbox', { name: 'Share link' })).toHaveValue(/192\.168\.1\.23.*#c=/);
  expect(files).toBe(0);
});

test('a bad link leaves the session it failed to replace', async ({ page }) => {
  await open(page);
  const before = await makeSomething(page);
  await page.waitForTimeout(5000);
  await page.goto('about:blank'); // pagehide keeps the session copy
  await open(page, `${BASE}/#c=AAAAAAAAAAAAAAAA`);
  await page.getByRole('alert').getByRole('button').click();
  await wake(page);
  await page.waitForTimeout(BAR_MS);
  expect(recipe(await world(page))).toEqual(recipe(before));
});

test('a link pasted into an open tab is noticed', async ({ page }) => {
  await open(page);
  await wake(page);
  await page.evaluate(() => {
    location.hash = '#c=AAAAAAAAAAAAAAAA';
  });
  await expect(page.getByRole('alert')).toContainText('CARTRIDGE READ ERROR'); // It reloaded and read the link.
});

test('.lsd23 file export and import round trip', async ({ page }) => {
  await open(page);
  const before = await makeSomething(page);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save as a .lsd23 file' }).click();
  const file = await (await dl).path();
  expect(JSON.parse(readFileSync(file, 'utf8')).format).toBe(2); // Cartridge format 2 (Session 7, Stream energies)

  const other = await freshDevice(page);
  const p2 = await other.newPage();
  await open(p2);
  await p2.mouse.click(30, 320);
  await p2.waitForFunction(() => (globalThis as any).__lsd.channels.snapMain.read()[21] > 0);
  await p2.evaluate(() => { const g = (globalThis as any).__lsd.ui; g.state.panel = 'dims'; });
  await p2.setInputFiles('input[type=file]', file);
  await p2.waitForTimeout(1500);
  await p2.waitForFunction(() => (globalThis as any).__lsd?.ui);
  await p2.mouse.click(30, 320);
  await p2.waitForFunction(() => (globalThis as any).__lsd.channels.snapMain.read()[21] > 0);
  await p2.waitForTimeout(BAR_MS);
  expect(recipe(await world(p2))).toEqual(recipe(before));
  await other.close();
});

test('audio export produces a valid WAV', async ({ page }) => {
  await open(page);
  await wake(page);
  await page.mouse.dblclick(620, 240);
  await openPanel(page, 'Dimensions');
  await page.getByRole('button', { name: 'Start recording audio' }).click();
  await page.mouse.click(200, 500);
  await page.waitForTimeout(3000);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Stop recording and save WAV' }).click();
  const d = await dl;
  expect(d.suggestedFilename()).toMatch(/^lsd23-\d{8}-\d{4}\.wav$/);
  const b = readFileSync(await d.path());
  expect(b.toString('ascii', 0, 4)).toBe('RIFF');
  expect(b.readUInt32LE(4)).toBe(b.length - 8);
  expect(b.toString('ascii', 8, 12)).toBe('WAVE');
  expect(b.toString('ascii', 12, 16)).toBe('fmt ');
  const channels = b.readUInt16LE(22);
  const rate = b.readUInt32LE(24);
  const bits = b.readUInt16LE(34);
  expect(channels).toBe(2);
  expect([44100, 48000]).toContain(rate);
  let at = 12;
  while (b.toString('ascii', at, at + 4) !== 'data') at += 8 + b.readUInt32LE(at + 4);
  const bytes = b.readUInt32LE(at + 4);
  const seconds = bytes / (channels * (bits / 8) * rate);
  expect(seconds).toBeGreaterThan(1.5);
  // Not silence, and under the limiter's ceiling (it's recorded after the limiter).
  let peak = 0;
  const step = bits / 8;
  for (let o = at + 8; o + step <= at + 8 + bytes; o += step) {
    const v = bits === 32 ? Math.abs(b.readFloatLE(o)) : Math.abs(b.readInt16LE(o)) / 32768;
    if (v > peak) peak = v;
  }
  console.log(`wav: ${seconds.toFixed(2)} s, ${bits} bit, peak ${peak.toFixed(3)}`);
  expect(peak).toBeGreaterThan(0.001);
  expect(peak).toBeLessThanOrEqual(1);
});

for (const [name, frag] of [
  ['not base64', '#c=!!!!not-a-cartridge!!!!'],
  ['not deflate', '#c=AAAAAAAAAAAAAAAA'],
  ['truncated', '#c=q1YqS'],
] as const) {
  test(`a malformed link fails safely: ${name}`, async ({ page }) => {
    const errors = await open(page, `${BASE}/${frag}`);
    await expect(page.getByRole('alert')).toContainText('CARTRIDGE READ ERROR');
    await page.getByRole('alert').getByRole('button').click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await wake(page); // and the machine still runs
    expect(page.url()).not.toContain('#c=');
    expect(errors).toEqual([]);
  });
}

// ── Session 4: the Hardware Bay's second socket, and the messages that used to be silence ──

const SHOTS = process.env.LSD_SHOTS;
const shot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
/** Chip Report fields (RH.chipB, RH.splitA in core/protocol). */
const report = (page: Page) =>
  page.evaluate(() => {
    const r = (globalThis as any).__lsd.channels.reportMain.read();
    return { b: r[13], split: r[14] };
  });

test('Daughterboard: seat a second chip, split it by touch, pin it, and it comes back on another device', async ({ page }) => {
  const errors = await open(page);
  await wake(page);
  await openPanel(page, 'Chip');

  await expect(page.getByText(/DAUGHTERBOARD NOT FABRICATED/)).toHaveCount(0);
  await page.getByRole('button', { name: /^Sound B socket/ }).click();
  await page.getByRole('button', { name: /^Sparrow/ }).click();
  await expect.poll(() => report(page), { timeout: 15_000 }).toEqual({ b: 1, split: 16 });
  await expect(page.locator('.strip .pip.chipb')).toHaveCount(7); // free ones too, marked by shape: rail and gap
  await expect(page.locator('.strip .pip.join')).toHaveCount(1);
  await expect(page.getByRole('group', { name: /Operator Strip/ })).toHaveAttribute('aria-label', /split 16 and 7/);
  await shot(page, 'db-seated');

  // A chip can't be in both sockets, and the socket that holds Halcyon says so.
  await expect(page.getByRole('button', { name: 'Halcyon: in the other socket' })).toBeVisible();

  // The split, by touch: a step, then a tap on the row, which lands on the next downbeat.
  const row = page.getByRole('slider', { name: /Split the 23 units/ });
  await expect(row).toHaveAttribute('aria-valuetext', 'Halcyon 16, Sparrow 7');
  await page.getByRole('button', { name: 'One more unit for Sparrow' }).click();
  await expect(row).toHaveAttribute('aria-valuenow', '15');
  await expect.poll(() => report(page), { timeout: 15_000 }).toEqual({ b: 1, split: 15 });
  const box = (await row.boundingBox())!;
  await page.mouse.click(box.x + box.width * (12 / 23), box.y + box.height / 2);
  await expect.poll(() => report(page), { timeout: 15_000 }).toEqual({ b: 1, split: 12 });
  await expect(page.locator('.strip .pip.chipb')).toHaveCount(11);
  await shot(page, 'db-split-12');

  await page.getByRole('button', { name: 'Pin Sound B across Dimensions' }).click();
  await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.pinned & 2), { timeout: 10_000 }).toBe(2);

  // An edit on the second chip, then an unseated chip's edit: Sound B's half, and socket B's address to prove it.
  await page.evaluate(() => (globalThis as any).__lsd.ui.send(55, 0x3000 + 0xa5, 77));
  await page.waitForTimeout(300);
  const saved = await world(page) as any;
  expect(saved.chips.sound.map((c: any) => [c.id, c.pinned])).toEqual([[0, false], [1, true]]);
  expect(saved.chips.split).toBe(12);
  expect(saved.patchEdits).toContainEqual([0x3000 + 0xa5, 77]);

  await openPanel(page, 'Dimensions');
  await page.getByRole('button', { name: 'Share this universe as a link' }).click();
  const link = await page.getByRole('textbox', { name: 'Share link' }).inputValue();

  const other = await freshDevice(page);
  const p2 = await other.newPage();
  const errors2 = await open(p2, link);
  await p2.mouse.click(30, 320);
  await p2.waitForFunction(() => (globalThis as any).__lsd.channels.snapMain.read()[21] > 0);
  await expect.poll(() => report(p2), { timeout: 15_000 }).toEqual({ b: 1, split: 12 });
  const back = await world(p2) as any;
  expect(back.chips).toEqual(saved.chips);
  expect(back.patchEdits).toContainEqual([0x3000 + 0xa5, 77]);
  expect(errors2).toEqual([]);
  await other.close();

  // Eject: its edit goes with the chip, in benchEdits, and the 23 go back to one chip.
  await openPanel(page, 'Chip');
  await page.getByRole('button', { name: /^Sound B socket/ }).click();
  await page.getByRole('button', { name: 'Eject Sound B' }).click();
  await expect.poll(() => report(page), { timeout: 15_000 }).toEqual({ b: -1, split: 23 });
  await expect(page.locator('.strip .pip.chipb')).toHaveCount(0);
  await expect(page.getByRole('slider', { name: /Split the 23 units/ })).toHaveCount(0);
  const single = await world(page) as any;
  expect(single.chips.sound.length).toBe(1);
  expect(single.benchEdits).toContainEqual([1, 0xa5, 77]);
  expect(await page.evaluate(() => (globalThis as any).__lsd.ui.state.pinned & 2)).toBe(0);
  expect(errors).toEqual([]);
});

test('Threshold with no B says so, and takes you to choose one', async ({ page }) => {
  await open(page);
  await wake(page);
  await page.keyboard.press('Backquote');
  const macro = page.getByRole('slider', { name: 'Threshold' });
  await expect(macro).toHaveAttribute('aria-valuetext', /no Dimension B chosen/);
  await shot(page, 'threshold-deck');
  await page.getByRole('button', { name: 'CHOOSE B' }).click();
  await expect(page.getByRole('dialog', { name: 'Dimensions' })).toBeVisible();
  await expect(page.locator('.pickbar')).toBeVisible();
  await shot(page, 'threshold-picking');
  await page.getByRole('button', { name: /^Dimension 9:/ }).click();
  await expect.poll(() => page.evaluate(() => (globalThis as any).__lsd.ui.state.thresholdB), { timeout: 10_000 }).toBe(9);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Backquote');
  await expect(macro).not.toHaveAttribute('aria-valuetext', /no Dimension B chosen/);
});

test('Capture says so when there is nothing to capture, and when all 23 Ghosts are taken', async ({ page }) => {
  const errors = await open(page);
  await wake(page);
  await page.waitForTimeout(BAR_MS + 500); // the Pulse that woke it is out of the window
  await page.evaluate(() => (globalThis as any).__lsd.ui.send(35, 1, 0));
  const faults = page.getByRole('log', { name: 'Fault display' });
  await expect(faults).toContainText('NOTHING ON THE TAPE', { timeout: 10_000 });
  await shot(page, 'capture-empty');
  expect(await page.evaluate(() => (globalThis as any).__lsd.ui.state.ghosts.length)).toBe(0);

  // Fill the bank: each Capture Past takes the Pulses of the last bars.
  for (let i = 0; i < 23; i++) {
    await page.mouse.click(40 + (i % 8) * 20, 300);
    await page.evaluate(() => (globalThis as any).__lsd.ui.send(35, 4, 0));
    await page.waitForFunction((n) => (globalThis as any).__lsd.ui.state.ghosts.length > n, i, { timeout: 15_000 });
  }
  await page.mouse.click(60, 300);
  await page.evaluate(() => (globalThis as any).__lsd.ui.send(35, 4, 0));
  await expect(faults).toContainText('ALL 23 GHOSTS TAKEN', { timeout: 10_000 });
  await shot(page, 'capture-full');
  expect(await page.evaluate(() => (globalThis as any).__lsd.ui.state.ghosts.length)).toBe(23);
  expect(errors).toEqual([]);
});
