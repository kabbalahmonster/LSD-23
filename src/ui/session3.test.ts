import { describe, it, expect } from 'vitest';
import { ghostsFromMasks, addStep, editStep, removeStep, nextBars, UndoOffer, UNDO_OFFER_MS, workbenchActive, shouldShowBoot, BOOT_GRACE_MS, clock, FLIGHT_STEPS_MAX, dimensionLanded, landingWaitMs } from './groove';
import { consoleName, bootText, dropSocket, faultText, hackLibrary, kitChip, kitNames, swapIntents, SOUND_CHIPS, VIDEO_CHIPS, chipInfo, chipAbbr, trayRows } from './bay';
import { isSoundChipBuilt } from '../chips/sound';
import { labelPlan, warrantyLine, cartHash, catalogueOf } from './label';
import { cleanTitle, labelled, listLibrary, saveToLibrary, shareCartridge, reachOf, readCartridgeFile, fileName, type CartStore } from './cartridges';
import { validateCartridge, serializeCartridge, cartridgeFits, CartridgeError, type Cartridge } from '../storage/cartridge';
import { SoundChipId, VideoChipId, Kind } from '../core/types';
import { sanitize, DEFAULT_SETTINGS } from './settings';

const cart = (over: Record<string, unknown> = {}): Cartridge =>
  validateCartridge({
    format: 1,
    seed: 42,
    dimension: { slot: 7 },
    matter: [
      { kind: Kind.Pulsar, nx: 0, ny: 0 },
      { kind: Kind.Mass, nx: 0.2, ny: 0.1, radius: 0.05 },
      { kind: Kind.String, nx: -0.3, ny: 0.2, nx2: 0.1, ny2: 0.3 },
      { kind: Kind.Void, nx: 0.3, ny: -0.3, radius: 0.08 },
    ],
    label: { title: 'x', catalogue: '' },
    ...over,
  });

describe('Ghost list', () => {
  it('follows the masks, keeps bars/levels and capture order', () => {
    const meta = new Map([
      [4, { bars: 4, born: 1 }],
      [1, { bars: 8, born: 2 }],
    ]);
    let g = ghostsFromMasks(0b1001, 0b1000, [], meta);
    expect(g.map((x) => x.id)).toEqual([4, 1]); // ids 1..23 = bit + 1
    expect(g[0]).toMatchObject({ bars: 4, muted: true, level: 1 });
    g[1].level = 0.4;
    g = ghostsFromMasks(0b0001, 0, g, new Map());
    expect(g).toEqual([{ id: 1, bars: 8, muted: false, level: 0.4, born: 2 }]);
    expect(ghostsFromMasks(NaN, NaN, [], new Map())).toEqual([]);
    expect(ghostsFromMasks(0xffffffff, 0, [], new Map())).toHaveLength(23);
  });
});

describe('Flight Plan editor', () => {
  it('adds, edits, removes and emits setFlightPlanStep edits', () => {
    let r = addStep([], 5, 8);
    expect(r.edits).toEqual([[0, 5, 8]]);
    r = addStep(r.plan, 30, 0); // slot wraps, bars clamp
    expect(r.plan[1]).toEqual({ slot: 7, bars: 1 });
    r = editStep(r.plan, 1, { slot: 0 });
    expect(r.plan[1].slot).toBe(23);
    expect(r.edits).toEqual([[1, 23, 1]]);
    r = removeStep(r.plan, 0);
    expect(r.plan).toEqual([{ slot: 23, bars: 1 }]);
    expect(r.edits).toEqual([[0, 0, 0]]);
    expect(editStep(r.plan, 9, { bars: 2 }).edits).toEqual([]);
    let full = { plan: [] as { slot: number; bars: number }[], edits: [] as unknown[] };
    for (let i = 0; i < 30; i++) full = addStep(full.plan, 1);
    expect(full.plan).toHaveLength(FLIGHT_STEPS_MAX);
    expect(full.edits).toEqual([]);
    expect([1, 2, 4, 8, 16].map(nextBars)).toEqual([2, 4, 8, 16, 1]);
    expect(nextBars(3)).toBe(1);
  });
});

describe('Dice undo', () => {
  it('is offered once, briefly', () => {
    const u = new UndoOffer();
    expect(u.open(0)).toBe(false);
    u.rolled(1000);
    expect(u.open(1000 + UNDO_OFFER_MS - 1)).toBe(true);
    expect(u.left(1000 + UNDO_OFFER_MS / 2)).toBeCloseTo(0.5);
    expect(u.take(1500)).toBe(true);
    expect(u.take(1600)).toBe(false);
    u.rolled(0);
    expect(u.take(UNDO_OFFER_MS + 1)).toBe(false);
  });
});

describe('Workbench and boot gating', () => {
  it('needs wide landscape and the setting', () => {
    expect(workbenchActive(1440, 900, true)).toBe(true);
    expect(workbenchActive(1399, 800, true)).toBe(false);
    expect(workbenchActive(1500, 1600, true)).toBe(false);
    expect(workbenchActive(1920, 1080, false)).toBe(false);
    expect(DEFAULT_SETTINGS.workbench).toBe(true);
    expect(sanitize({ workbench: false }).workbench).toBe(false);
    expect(sanitize({ workbench: 'no' }).workbench).toBe(true);
  });
  it('never shows a boot screen on first launch', () => {
    expect(shouldShowBoot(false, 0, 1e9)).toBe(false);
    expect(shouldShowBoot(true, 1000, 1000 + BOOT_GRACE_MS - 1)).toBe(false);
    expect(shouldShowBoot(true, 1000, 1000 + BOOT_GRACE_MS)).toBe(true);
  });
  it('formats the record clock', () => {
    expect(clock(0)).toBe('00:00');
    expect(clock(83_900)).toBe('01:23');
  });
});

describe('Hardware Bay data', () => {
  it('catalogues all 28 chips, two rows of seven a kind (28), and names the consoles', () => {
    expect(SOUND_CHIPS).toHaveLength(14);
    expect(VIDEO_CHIPS).toHaveLength(14);
    for (const list of [SOUND_CHIPS, VIDEO_CHIPS]) {
      expect(list.map((c) => c.id)).toEqual(Array.from({ length: 14 }, (_, i) => i));
      // Three letters each, none shared within a kind (28: HLL, MRQ, PRS, SVE where the first three would clash).
      expect(new Set(list.map(chipAbbr)).size).toBe(14);
      for (const c of list) expect(chipAbbr(c)).toMatch(/^[A-Z]{3}$/);
      expect(new Set(list.map((c) => c.part)).size).toBe(14);
      for (const c of list) expect(c.part).toMatch(/^LSD-[A-Z0-9]{2}23$/);
    }
    expect(chipInfo('sound', SoundChipId.Cantor)?.part).toBe('LSD-AD23');
    expect(chipInfo('video', VideoChipId.Marquee)?.part).toBe('LSD-BL23');
    expect(chipAbbr(chipInfo('video', VideoChipId.Hall)!)).toBe('HLL');
    expect(chipAbbr(chipInfo('sound', SoundChipId.Sieve)!)).toBe('SVE');
    expect(chipAbbr(chipInfo('video', VideoChipId.Press)!)).toBe('PRS');
    expect(chipAbbr(chipInfo('video', VideoChipId.Marquee)!)).toBe('MRQ');
    expect(chipInfo('video', VideoChipId.Glyph)?.name).toBe('Glyph');
    expect(consoleName(SoundChipId.Halcyon, -1, VideoChipId.Nebula)).toBe('Model 23');
    expect(consoleName(SoundChipId.Sparrow, -1, VideoChipId.Silt)).toBe('Pocket');
    expect(consoleName(SoundChipId.TinWhisker, -1, VideoChipId.Glyph)).toBe('Terminal');
    expect(consoleName(SoundChipId.Halcyon, SoundChipId.Sparrow, VideoChipId.Prism)).toBe('Sixteen, with a Daughterboard');
    expect(consoleName(SoundChipId.Sparrow, -1, VideoChipId.Glyph)).toBe('');
  });
  it('has a Hack Library and three kits per built chip', () => {
    expect(hackLibrary(SoundChipId.Halcyon).length).toBe(10);
    expect(hackLibrary(SoundChipId.Sparrow).some((h) => h.name === 'Duty warble')).toBe(true);
    for (const id of [SoundChipId.Halcyon, SoundChipId.Sparrow, SoundChipId.Dust]) expect(kitNames(id)).toHaveLength(3);
  });
  it('boot text is chip-specific and never says who the 24th operator is', () => {
    const b = bootText({ socket: 2, chip: VideoChipId.Glyph, soundA: SoundChipId.TinWhisker, soundB: -1, video: VideoChipId.Nebula });
    expect(b.title).toBe('TERMINAL');
    expect(b.lines.join('\n')).toContain('CHARACTER ROM');
    expect(b.lines.join('\n')).toContain('LSD-CR23');
    for (const c of [...SOUND_CHIPS, ...VIDEO_CHIPS]) for (const l of bootText({ socket: c.kind === 'video' ? 2 : 0, chip: c.id, soundA: 0, soundB: -1, video: 0 }).lines) expect(l.length).toBeLessThanOrEqual(34);
    const r = bootText({ socket: 0, chip: SoundChipId.Halcyon, soundA: 0, soundB: -1, video: 0, reseat: true });
    expect(r.title).toBe('MODEL 23');
    expect(r.lines[0]).toContain('RESEATED');
    for (const l of [...b.lines, ...r.lines]) {
      expect(l.length).toBeLessThanOrEqual(34);
      expect(l).not.toMatch(/YOU|PLAYER|OBSERVER/);
    }
  });
  it('fault text in the house style', () => {
    expect(faultText(0x17)).toBe('FAULT 0x17: CHECK THE WIRING');
    expect(faultText(0x42)).toBe('FAULT 0x42');
    expect(faultText(0x10018)).toBe('TABLE FAULT AT $0018');
    expect(faultText(0x2044)).toBe('PATCH TABLE FAULT AT $2044');
    expect(faultText(0x4100)).toBe('TICK PROGRAM FAULT AT $4100');
    expect(faultText(NaN)).toBe('FAULT 0x00');
  });
});

describe('Cartridge labels', () => {
  it('are deterministic in matter, Dimension and seed, never the title', () => {
    const a = cart();
    const b = cart({ label: { title: 'something else', catalogue: '' } });
    expect(cartHash(a)).toBe(cartHash(b));
    expect(labelPlan(a)).toEqual(labelPlan(b));
    expect(warrantyLine(a)).toBe(warrantyLine(b));
    expect(cartHash(cart({ seed: 43 }))).not.toBe(cartHash(a));
    const p = labelPlan(a);
    expect(p.stripes).toHaveLength(23);
    expect(p.marks.map((m) => m.t)).toEqual(['ring', 'dot', 'line', 'hole']);
    for (const m of p.marks) {
      expect(m.x).toBeGreaterThanOrEqual(0);
      expect(m.x).toBeLessThanOrEqual(1);
    }
    expect(labelPlan(cart({ matter: [] })).marks.length).toBeGreaterThan(0);
    expect(catalogueOf(a)).toMatch(/^LSD-\d{4}-[A-W]23$/);
  });
});

describe('Cartridge bay', () => {
  const memStore = (): CartStore & { m: Map<string, Cartridge> } => {
    const m = new Map<string, Cartridge>();
    return {
      m,
      saveCartridge: async (k, c) => (m.set(k, c), true),
      loadCartridge: async (k) => m.get(k) ?? null,
      listCartridges: async () => [...m.keys(), '__autosave__'],
      deleteCartridge: async (k) => void m.delete(k),
    };
  };
  it('titles are plain text with a catalogue fallback', () => {
    expect(cleanTitle('  Hi\u0000 there\n\n ', 'X')).toBe('Hi there');
    expect(cleanTitle('', 'LSD-1')).toBe('LSD-1');
    expect(cleanTitle('a'.repeat(99), 'X')).toHaveLength(32);
    const c = labelled(cart(), '');
    expect(c.label.title).toBe(c.label.catalogue);
    expect(fileName(labelled(cart(), 'Burnt Toast!'), 'lsd23')).toBe('burnt-toast.lsd23');
  });
  it('saves and lists newest first, skipping the autosave', async () => {
    const s = memStore();
    await saveToLibrary(labelled(cart(), 'one'), s, 1000);
    await saveToLibrary(labelled(cart(), 'two'), s, 2000);
    const l = await listLibrary(s);
    expect(l.map((e) => e.cart.label.title)).toEqual(['two', 'one']);
  });
  it('shares a link (Web Share, else clipboard) and falls back to a file when too big', async () => {
    const files: string[] = [];
    const copied: string[] = [];
    const env = { base: 'https://x/', copy: async (t: string) => void copied.push(t), download: (_b: Blob, n: string) => void files.push(n) };
    const r = await shareCartridge(labelled(cart(), 'Small'), env);
    expect(r.result).toBe('copied');
    expect(copied[0]).toMatch(/^https:\/\/x\/#c=[A-Za-z0-9_-]+$/);
    const shared = await shareCartridge(cart(), { ...env, share: async () => undefined });
    expect(shared.result).toBe('shared');
    const cancelled = await shareCartridge(cart(), { ...env, share: async () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) });
    expect(cancelled.result).toBe('cancelled');
    // Noise doesn't compress: a big Ghost forces the file path.
    let s = 7;
    const rnd = (): number => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32) * 1000;
    const big = cart({ ghosts: [{ lengthBars: 4, intents: Array.from({ length: 15 * 150 }, rnd) }] });
    const f = await shareCartridge(labelled(big, 'Big'), env);
    expect(f.result).toBe('file');
    expect(files).toContain('big.lsd23');
  });
  it('reads .lsd23 files through validation', async () => {
    const c = await readCartridgeFile(new Blob([JSON.stringify(cart())]));
    expect(c.dimension.slot).toBe(7);
    await expect(readCartridgeFile(new Blob(['{nope']))).rejects.toBeInstanceOf(CartridgeError);
    await expect(readCartridgeFile(new Blob([JSON.stringify({ format: 99 })]))).rejects.toBeInstanceOf(CartridgeError);
  });
});

describe('Inspector names', () => {
  it('never names Fnord, even in X-Ray', async () => {
    const { targetName } = await import('./inspector');
    const t = { kind: Kind.Visitor, visitorType: 8 } as Parameters<typeof targetName>[0];
    expect(targetName(t, true)).toBe('');
    expect(targetName({ ...t, visitorType: 0 }, true)).toBe('SAUCER');
  });
});

describe('share links: how far they reach', () => {
  const cart = (): Cartridge => validateCartridge({ format: 1, label: { title: 't', catalogue: 'LSD-1000-A23' } });
  const download = (): void => undefined;

  it('knows loopback from a network from the public web', () => {
    for (const u of ['https://localhost:5223/', 'https://127.0.0.1:5223/', 'http://[::1]:5223/', 'https://app.localhost/']) expect(reachOf(u)).toBe('local');
    for (const u of ['https://192.168.1.20:5223/', 'https://10.0.0.5/', 'https://172.20.1.1/', 'https://fuzzbox.local:5223/', 'https://fuzzbox:5223/']) expect(reachOf(u)).toBe('network');
    for (const u of ['https://lsd23.pages.dev/', 'https://172.32.1.1/']) expect(reachOf(u)).toBe('public');
  });

  it('never hands out a loopback link as if it would travel', async () => {
    let copied = '';
    const r = await shareCartridge(cart(), { base: 'https://localhost:5223/', copy: async (t) => void (copied = t), download });
    expect(r.result).toBe('local');
    expect(r.url).toContain('#c=');
    expect(copied).toBe('');
  });

  it('moves a loopback link to the LAN origin when that is known', async () => {
    let copied = '';
    const r = await shareCartridge(cart(), { base: 'https://localhost:5223/?x=1', lanOrigin: async () => 'https://192.168.1.20:5223', copy: async (t) => void (copied = t), download });
    expect(r.result).toBe('copied');
    expect(r.reach).toBe('network');
    expect(copied.startsWith('https://192.168.1.20:5223/?x=1#c=')).toBe(true);
  });

  it('stays honest when the LAN origin lookup fails', async () => {
    const r = await shareCartridge(cart(), { base: 'https://localhost:5223/', lanOrigin: async () => Promise.reject(new Error('no')), copy: async () => undefined, download });
    expect(r.result).toBe('local');
  });

  it('shows the link rather than saving a surprise file when the clipboard refuses', async () => {
    let files = 0;
    const refuse = await shareCartridge(cart(), { base: 'https://a.example/', copy: async () => Promise.reject(new Error('denied')), download: () => void files++ });
    expect(refuse.result).toBe('manual');
    expect(refuse.url).toContain('#c=');
    const none = await shareCartridge(cart(), { base: 'https://a.example/', download: () => void files++ });
    expect(none.result).toBe('manual');
    expect(files).toBe(0);
  });

  it('falls through a failed Web Share to the clipboard; a cancel stops', async () => {
    let copied = 0;
    const env = { base: 'https://a.example/', copy: async () => void copied++, download };
    const failed = await shareCartridge(cart(), { ...env, share: async () => Promise.reject(new Error('NotAllowed')) });
    expect(failed.result).toBe('copied');
    const cancel = await shareCartridge(cart(), { ...env, share: async () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) });
    expect(cancel.result).toBe('cancelled');
    expect(copied).toBe(1);
  });

  it('keeps kit, Threshold pair and patch by kind, clamped', () => {
    const c = validateCartridge({ format: 1, kit: 99, threshold: { a: 3, b: 400 }, kindPatch: [1, 99, -7] });
    expect(c.kit).toBe(7);
    expect(c.threshold).toEqual({ a: 3, b: 23 });
    expect(c.kindPatch.slice(0, 4)).toEqual([1, 7, -1, -1]);
    const old = validateCartridge({ format: 1 });
    expect(old.kit).toBe(-1);
    expect(old.threshold).toEqual({ a: 0, b: 0 });
  });
});

describe('Cartridge size', () => {
  const big = (records: number, ghosts = 1): Cartridge => validateCartridge({ format: 1, ghosts: Array.from({ length: ghosts }, () => ({ lengthBars: 4, intents: Array.from({ length: records * 15 }, (_, i) => i / 7) })) });
  it('rounds Ghost records, so a real track fits', () => {
    const json = serializeCartridge(big(100));
    expect(JSON.parse(json).ghosts[0].intents[1]).toBe(0.1429);
    expect(cartridgeFits(big(100))).toBe(true);
  });
  it('says so when it does not fit, rather than throwing at the caller', () => {
    expect(cartridgeFits(big(512, 23))).toBe(false); // each Ghost is within its own limit; together they aren't
  });
});

describe('Save right after tapping a Dimension', () => {
  it('waits for the Sim to have it, follows a later tap, and gives up at the timeout', async () => {
    let loaded = 5;
    let wanted = 7;
    const p = dimensionLanded(() => loaded, () => wanted, 1000, 1);
    let done = false;
    void p.then(() => (done = true));
    await new Promise((r) => setTimeout(r, 15));
    expect(done).toBe(false);
    wanted = 9;
    loaded = 7;
    await new Promise((r) => setTimeout(r, 15));
    expect(done).toBe(false);
    loaded = 9;
    expect(await p).toBe(true);
    expect(await dimensionLanded(() => 5, () => 7, 10, 1)).toBe(false);
    expect(await dimensionLanded(() => 5, () => 5, 10, 1)).toBe(true);
  });
  it('allows a whole bar at a slow tempo', () => {
    expect(landingWaitMs(120, 4)).toBe(3000);
    expect(landingWaitMs(40, 4)).toBe(6500);
    expect(landingWaitMs(NaN, 4)).toBe(3000);
  });
});

describe('Console startup screens (15, 18)', () => {
  const PAIRS: Array<[number, number, string]> = [
    [SoundChipId.Halcyon, VideoChipId.Nebula, 'MODEL 23'],
    [SoundChipId.Halcyon, VideoChipId.Prism, 'SIXTEEN'],
    [SoundChipId.Sparrow, VideoChipId.Silt, 'POCKET'],
    [SoundChipId.TinWhisker, VideoChipId.Glyph, 'TERMINAL'],
    [SoundChipId.Marrow, VideoChipId.Cathode, 'CABINET'],
    [SoundChipId.Mnemosyne, VideoChipId.Copper, 'DEMO MACHINE'],
    [SoundChipId.Psalm, VideoChipId.Horizon, 'DELUXE'],
    [SoundChipId.Dust, VideoChipId.Nebula, 'OBSERVATORY'],
  ];
  const boot = (a: number, v: number, b = -1, splitA?: number) => bootText({ socket: 0, chip: a, soundA: a, soundB: b, video: v, splitA });

  it('each of the eight has its own, and they fit a phone', () => {
    const seen = new Set<string>();
    for (const [a, v, title] of PAIRS) {
      const t = boot(a, v);
      expect(t.title).toBe(title);
      expect(t.hue).toBeTypeOf('number');
      seen.add(t.lines.slice(1, 3).join('|'));
      for (const l of t.lines) expect(l.length, l).toBeLessThanOrEqual(34);
    }
    expect(seen.size).toBe(PAIRS.length);
  });
  it('any other pairing gets the default, in the same shape', () => {
    const t = boot(SoundChipId.Dust, VideoChipId.Copper);
    expect(t.title).toBe('LIMINAL SONIC DEVICES');
    expect(t.lines.some((l) => l.includes('NO NAME ON IT'))).toBe(true);
  });
  it('a Daughterboard keeps the Console and shows its split; the title still fits', () => {
    const t = boot(SoundChipId.Halcyon, VideoChipId.Prism, SoundChipId.Sparrow, 16);
    expect(t.title).toBe('SIXTEEN');
    expect(t.lines.some((l) => l.includes('DAUGHTERBOARD') && l.includes('16 + 7'))).toBe(true);
  });
  it('never gives the game away, and Fnord is nowhere', () => {
    for (const [a, v] of PAIRS) {
      const s = boot(a, v).lines.join(' ');
      expect(s).not.toMatch(/FNORD|YOU ARE/);
    }
  });
});

describe('every chip has its own Hack Library', () => {
  it('no chip shows another family\'s tricks', () => {
    const libs = SOUND_CHIPS.filter((c) => isSoundChipBuilt(c.id)).map((c) => hackLibrary(c.id));
    expect(new Set(libs).size).toBe(7);
    for (const l of libs) expect(l.length).toBeGreaterThan(2);
  });
});

describe('Hardware Bay: kit names and SWAP', () => {
  it('the Kit row names the selected sound socket’s chip; VIDEO or an empty B reads Sound A', () => {
    const H = SoundChipId.Halcyon;
    const S = SoundChipId.Sparrow;
    expect(kitChip(0, H, S)).toBe(H);
    expect(kitChip(1, H, S)).toBe(S);
    expect(kitChip(1, H, -1)).toBe(H);
    expect(kitChip(2, H, S)).toBe(H);
    expect(kitNames(kitChip(1, H, S))).toEqual(['Playground', 'Arcade', 'Rumble']);
  });
  it('SWAP sends socket A the B chip first, then B the A chip; nothing with one chip or a change pending', () => {
    expect(swapIntents(0, 1, [-1, -1, -1])).toEqual([
      [0, 1],
      [1, 0],
    ]);
    expect(swapIntents(0, -1, [-1, -1, -1])).toEqual([]);
    expect(swapIntents(0, 1, [3, -1, -1])).toEqual([]);
    expect(swapIntents(0, 1, [-1, -2, -1])).toEqual([]); // an eject on its way
    expect(swapIntents(0, 1, [-1, -1, 4])).toHaveLength(2); // a video swap doesn't block it
  });
  it('a drag ends on a sound socket only', () => {
    const at = (v: string | null) => ({ closest: () => (v === null ? null : { getAttribute: () => v }) }) as unknown as Element;
    expect(dropSocket(at('0'))).toBe(0);
    expect(dropSocket(at('1'))).toBe(1);
    expect(dropSocket(at('2'))).toBe(-1);
    expect(dropSocket(at(null))).toBe(-1);
    expect(dropSocket(null)).toBe(-1);
  });
});
