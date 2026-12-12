/**
 * The Bay's second row, scaffold (28, D61, Session 8): ids and keys for fourteen chips a kind, with none of the new
 * seven built yet. Only BUILT_CHIPS are ever selectable, rolled, restored or shown as seatable; Cartridges name a
 * second-row chip only at format 4; an unbuilt chip in a Cartridge falls back and says so; the tray has two rows.
 * When a second-row chip is built, the "nothing on the second row is built" expectations here change with it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHIP_ID_COUNT, CHIPS_PER_ROW, SoundChipId, SOUND_CHIP_KEYS, VideoChipId, VIDEO_CHIP_KEYS, chipIdFromKey, isSecondRow, Tier } from '../../src/core/types';
import { Intent } from '../../src/core/protocol';
import { builtChips, resolveChips, SECOND_ROW_BUILT, session5Chips } from '../../src/data/dimensions';
import { BUILT_CHIPS } from '../../src/app/chips';
import { DiceScope, rollDice } from '../../src/governor/dice';
import { readMusic, decSoundChip, decSoundChipB, decVideoChip, encSoundChipB, encodeStyle, decodeStyle } from '../../src/governor/tables';
import { tierUnits, TIER_UNITS } from '../../src/governor/classify';
import { STYLES } from '../../src/data/styles';
import { CARTRIDGE_FORMAT, FORMAT_CLOSED_FIELD, FORMAT_OPEN_FIELD, FORMAT_SECOND_ROW, CartridgeError, cartridgeFormatFor, namesSecondRow, parseCartridge, serializeCartridge, validateCartridge } from '../../src/storage/cartridge';
import { chipVersionNotes } from '../../src/storage/chip-versions';
import { SOUND_CHIPS as BAY_SOUND, VIDEO_CHIPS as BAY_VIDEO, chipRow, trayRows } from '../../src/ui/bay';
import { isSoundChipBuilt, SOUND_CHIPS as SOUND_REGISTRY } from '../../src/chips/sound';
import { WorkingMemory } from '../../src/memory/working-memory';
import { installLawDefaults } from '../../src/memory/tables';
import { installPalettes } from '../../src/chips/video/palette';
import { romInstallers } from '../../src/governor/rom';
import { SimCore } from '../../src/world/sim-core';
import { Governor, PIN } from '../../src/governor/governor';
import { crawlChips, pickChips } from '../../tools/crawler/chips';

const SOUND_IDS = Object.values(SoundChipId);
const VIDEO_IDS = Object.values(VideoChipId);
const ROW2 = Array.from({ length: CHIPS_PER_ROW }, (_, i) => i + CHIPS_PER_ROW);

describe('ids and keys: two rows of seven', () => {
  it('fourteen of each, ids 0..13, keys in id order, round-tripping', () => {
    expect(CHIP_ID_COUNT).toBe(14);
    expect(SOUND_IDS).toEqual(Array.from({ length: 14 }, (_, i) => i));
    expect(VIDEO_IDS).toEqual(Array.from({ length: 14 }, (_, i) => i));
    expect(SOUND_CHIP_KEYS).toHaveLength(14);
    expect(VIDEO_CHIP_KEYS).toHaveLength(14);
    // The key is the enum name, lower case: so a chip's key, id and name can never drift apart.
    for (const [name, id] of Object.entries(SoundChipId)) expect(SOUND_CHIP_KEYS[id]).toBe(name.toLowerCase());
    for (const [name, id] of Object.entries(VideoChipId)) expect(VIDEO_CHIP_KEYS[id]).toBe(name.toLowerCase());
    for (const id of SOUND_IDS) {
      expect(chipIdFromKey('sound', SOUND_CHIP_KEYS[id])).toBe(id);
      expect(chipIdFromKey('sound', String(id))).toBe(id);
    }
    for (const id of VIDEO_IDS) expect(chipIdFromKey('video', VIDEO_CHIP_KEYS[id].toUpperCase())).toBe(id);
    for (const junk of ['', ' ', 'nope', '14', '-1', '2.5', 'cantor ']) if (junk !== 'cantor ') expect(chipIdFromKey('sound', junk), junk).toBe(-1);
    expect(chipIdFromKey('sound', 'cantor ')).toBe(SoundChipId.Cantor);
    expect(chipIdFromKey('video', 'cantor')).toBe(-1);
  });
  it('the exact ids in 28 "Architecture"', () => {
    expect([SoundChipId.Sinew, SoundChipId.Cantor, SoundChipId.Moth, SoundChipId.Velvet, SoundChipId.Spool, SoundChipId.Sieve, SoundChipId.Bramble]).toEqual(ROW2);
    expect([VideoChipId.Tally, VideoChipId.Filament, VideoChipId.Hall, VideoChipId.Ridge, VideoChipId.Strata, VideoChipId.Press, VideoChipId.Marquee]).toEqual(ROW2);
    for (const id of SOUND_IDS) expect(isSecondRow(id)).toBe(id >= 7);
    expect(isSecondRow(14)).toBe(false);
    expect(isSecondRow(-1)).toBe(false);
  });
});

describe('only built chips: selectable, rolled, restored, seatable', () => {
  /** Second-row ids this build hasn't got (all seven of each this session). The tests below keep holding as chips are built. */
  const unbuiltSound = ROW2.filter((id) => !builtChips('sound', id));
  const unbuiltVideo = ROW2.filter((id) => !builtChips('video', id));
  const NAME = (kind: 'sound' | 'video', id: number) => (kind === 'sound' ? SOUND_CHIP_KEYS : VIDEO_CHIP_KEYS)[id].toUpperCase();

  it('BUILT_CHIPS is the first row plus SECOND_ROW_BUILT, and a chip is only opened once it is registered', () => {
    expect(BUILT_CHIPS).toBe(builtChips);
    for (const kind of ['sound', 'video'] as const)
      for (let id = -1; id <= 15; id++) expect(builtChips(kind, id), `${kind} ${id}`).toBe(session5Chips(kind, id) || SECOND_ROW_BUILT[kind].includes(id));
    for (const id of SECOND_ROW_BUILT.sound) expect(isSoundChipBuilt(id), `sound ${id} is open but not registered`).toBe(true);
    for (const list of [SECOND_ROW_BUILT.sound, SECOND_ROW_BUILT.video]) for (const id of list) expect(isSecondRow(id)).toBe(true);
    // Session 8 scaffold: nothing on the second row is built yet. (The first specialist to open a chip deletes this line.)
    expect(SECOND_ROW_BUILT).toEqual({ sound: [], video: [] });
  });
  it('the Dice never roll a chip that isn\'t built, over many rolls', () => {
    let s = 23;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const music = readMusic(new Uint8Array(0x10000));
    const seen = { a: new Set<number>(), b: new Set<number>(), v: new Set<number>() };
    for (let i = 0; i < 2000; i++) {
      const chips = { soundA: i % 7, soundB: i % 3 === 0 ? -1 : (i + 1) % 7, video: i % 7, splitA: 16 };
      const r = rollDice(DiceScope.Chip, rnd, { music, kit: 0, chips, avail: builtChips });
      seen.a.add(r.chips!.soundA);
      if (r.chips!.soundB >= 0) seen.b.add(r.chips!.soundB);
      seen.v.add(r.chips!.video);
    }
    for (const id of [...seen.a, ...seen.b]) expect(builtChips('sound', id), `sound ${id}`).toBe(true);
    for (const id of seen.v) expect(builtChips('video', id), `video ${id}`).toBe(true);
    // Every built chip does come up.
    expect(seen.a.size).toBe(SOUND_IDS.filter((id) => builtChips('sound', id)).length);
    expect(seen.v.size).toBe(VIDEO_IDS.filter((id) => builtChips('video', id)).length);
  });
  it.runIf(unbuiltSound.length >= 2 && unbuiltVideo.length >= 1)('resolveChips sends an unbuilt id to the fallback: Halcyon, an empty B, Nebula', () => {
    expect(resolveChips({ soundA: unbuiltSound[0], soundB: unbuiltSound[1], video: unbuiltVideo[0], splitA: 9 }, builtChips)).toEqual({ soundA: SoundChipId.Halcyon, soundB: -1, video: VideoChipId.Nebula, splitA: 23 });
  });
  it.runIf(unbuiltSound.length >= 2 && unbuiltVideo.length >= 1)('the Governor ignores a request to seat an unbuilt chip (it never even waits for the downbeat)', () => {
    const { core, gov } = sim();
    // Seated away from the fallback chips, so a request that slipped through would show (it would land as Halcyon / Nebula).
    gov.restoreChips([{ id: SoundChipId.Sparrow, pinned: false }, { id: SoundChipId.Dust, pinned: false }], { id: VideoChipId.Silt, pinned: false }, 12, 0);
    const before = { ...gov.soundChips };
    expect(before).toMatchObject({ soundA: SoundChipId.Sparrow, soundB: SoundChipId.Dust, video: VideoChipId.Silt });
    core.intent(Intent.installChip, 0, [0, unbuiltSound[0]]);
    core.intent(Intent.installChip, 0, [1, unbuiltSound[1]]);
    core.intent(Intent.installChip, 0, [2, unbuiltVideo[0]]);
    core.runUntil(48000 * 6);
    expect(gov.soundChips).toEqual(before);
    // A built chip still seats.
    core.intent(Intent.installChip, core.transport.sampleAtBeat(13), [2, VideoChipId.Glyph]);
    core.runUntil(core.transport.sampleAtBeat(17.5));
    expect(gov.soundChips.video).toBe(VideoChipId.Glyph);
  });
  it.runIf(unbuiltSound.length >= 2 && unbuiltVideo.length >= 1)('a Cartridge naming unbuilt chips restores the fallback, drops their pins, and the load says so', () => {
    const [a, b] = unbuiltSound;
    const v = unbuiltVideo[0];
    const { gov } = sim();
    gov.restoreChips(
      [
        { id: a, pinned: true },
        { id: b, pinned: true },
      ],
      { id: v, pinned: true },
      9,
      0,
    );
    expect(gov.soundChips).toMatchObject({ soundA: SoundChipId.Halcyon, soundB: -1, video: VideoChipId.Nebula, splitA: 23 });
    expect(gov.pinned).toBe(0);
    // A built chip's pin is kept as before.
    gov.restoreChips([{ id: SoundChipId.Sparrow, pinned: true }], { id: v, pinned: true }, 16, 0);
    expect(gov.pinned).toBe(PIN.soundA);
    // What X-Ray's NOTE row says (src/app/main.ts builds it the same way).
    const notes = chipVersionNotes({ sound: [{ id: a, revision: 1 }, { id: b, revision: 1 }], video: { id: v, revision: 1 } }, (kind, id) => (builtChips(kind, id) ? 1 : null));
    expect(notes).toEqual([`SOUND A: ${NAME('sound', a)} R1 NOT FITTED. USING HALCYON R1`, `SOUND B: ${NAME('sound', b)} R1 NOT FITTED. LEFT EMPTY`, `VIDEO: ${NAME('video', v)} R1 NOT FITTED. USING NEBULA R1`]);
    if (a === SoundChipId.Sinew) expect(notes[0]).toBe('SOUND A: SINEW R1 NOT FITTED. USING HALCYON R1');
  });
});

describe('Style table chip bytes (governor/tables.ts)', () => {
  it('every byte decodes to a chip id in 0..13 (B: or none), and the first row reads as it always did', () => {
    for (let b = 0; b < 256; b++) {
      expect(decSoundChip(b)).toBeGreaterThanOrEqual(0);
      expect(decSoundChip(b)).toBeLessThan(14);
      expect(decVideoChip(b)).toBeLessThan(14);
      const sb = decSoundChipB(b);
      expect(sb === -1 || (sb >= 0 && sb < 14)).toBe(true);
    }
    // Bytes the first-row Styles hold: 0..6 are chips, 7 is none, exactly as before the second row.
    for (let id = 0; id < 7; id++) {
      expect(decSoundChip(id)).toBe(id);
      expect(decSoundChipB(id)).toBe(id);
      expect(decVideoChip(id)).toBe(id);
      expect(encSoundChipB(id)).toBe(id);
    }
    expect(encSoundChipB(-1)).toBe(7);
    expect(decSoundChipB(7)).toBe(-1);
    for (let id = -1; id < 14; id++) expect(decSoundChipB(encSoundChipB(id))).toBe(id);
  });
  it('a Style naming the second row round-trips', () => {
    const s = { ...STYLES[0], chips: { soundA: SoundChipId.Bramble, soundB: SoundChipId.Velvet, video: VideoChipId.Strata, splitA: 9 } };
    const mem = new Uint8Array(0x10000);
    encodeStyle(s, 0x100, (a, b) => (mem[a] = b));
    const r = decodeStyle(mem, 0x100);
    expect([r.soundA, r.soundB, r.video, r.splitA]).toEqual([SoundChipId.Bramble, SoundChipId.Velvet, VideoChipId.Strata, 9]);
  });
  it('Visitor tiers: a row for every sound chip (28 §Tiers and costs)', () => {
    expect(TIER_UNITS).toHaveLength(14);
    expect(tierUnits(SoundChipId.Cantor, Tier.Full)).toBe(6);
    expect(tierUnits(SoundChipId.Moth, Tier.Full)).toBe(3);
    expect(tierUnits(99, Tier.Thin)).toBe(1);
  });
});

describe('Cartridges: format 4 only when a second-row chip is named', () => {
  const base = { format: 1, matter: [], ghosts: [] };
  const fmt = (raw: Record<string, unknown>) => (JSON.parse(serializeCartridge(validateCartridge(raw))) as { format: number }).format;
  it('this build reads up to format 4 and refuses 5', () => {
    expect(CARTRIDGE_FORMAT).toBe(4);
    expect(FORMAT_SECOND_ROW).toBe(4);
    expect(() => validateCartridge({ ...base, format: 5 })).toThrow(CartridgeError);
    expect(() => validateCartridge({ ...base, format: 5 })).toThrow(/newer machine/);
  });
  it('first-row Cartridges are written exactly as before: 2 closed, 3 open', () => {
    expect(fmt(base)).toBe(FORMAT_CLOSED_FIELD);
    expect(fmt({ ...base, chips: { sound: [{ id: 6 }, { id: 5 }], video: { id: 6 }, split: 9 }, benchEdits: [[6, 5, 1]] })).toBe(2);
    expect(fmt({ ...base, field: { tiles: 3, camera: { nx: 0, ny: 0, zoom: 1 } } })).toBe(FORMAT_OPEN_FIELD);
  });
  it('a second-row chip anywhere makes it format 4: socket A, B (Daughterboard), video, pinned, or a bench edit', () => {
    const cases: Record<string, unknown>[] = [
      { chips: { sound: [{ id: SoundChipId.Sinew }], video: { id: 0 } } },
      { chips: { sound: [{ id: 0 }, { id: SoundChipId.Bramble }], video: { id: 0 }, split: 12 } },
      { chips: { sound: [{ id: 0 }], video: { id: VideoChipId.Marquee } } },
      { chips: { sound: [{ id: SoundChipId.Cantor, pinned: true }], video: { id: 0 } } },
      { benchEdits: [[SoundChipId.Velvet, 5, 9]] },
      { chips: { sound: [{ id: 0 }], video: { id: VideoChipId.Hall } }, field: { tiles: 3, camera: { nx: 0, ny: 0, zoom: 1 } } },
    ];
    for (const c of cases) {
      const cart = validateCartridge({ ...base, ...c });
      expect(namesSecondRow(cart), JSON.stringify(c)).toBe(true);
      expect(cartridgeFormatFor(cart)).toBe(4);
      expect(fmt({ ...base, ...c })).toBe(4);
    }
  });
  it('chip ids validate to 0..13 (no more clamping a second-row id onto Dust), and round-trip', () => {
    const c = validateCartridge({ ...base, chips: { sound: [{ id: 8, revision: 1, pinned: true }, { id: 13 }], video: { id: 9 }, split: 5 }, benchEdits: [[12, 5, 3], [14, 5, 3], [-1, 5, 3]] });
    expect(c.chips.sound.map((s) => s.id)).toEqual([8, 13]);
    expect(c.chips.video.id).toBe(9);
    expect(c.benchEdits).toEqual([[12, 5, 3]]);
    const back = parseCartridge(serializeCartridge(c));
    expect(back.chips).toEqual(c.chips);
    expect(back.benchEdits).toEqual(c.benchEdits);
    expect(validateCartridge({ ...base, chips: { sound: [{ id: 99 }], video: { id: -4 } } }).chips.sound[0].id).toBe(13);
  });
  it('an older Cartridge (formats 1–3, first row) opens unchanged', () => {
    for (const format of [1, 2, 3]) {
      const c = validateCartridge({ format, chips: { sound: [{ id: 3, revision: 1, pinned: true }, { id: 6, revision: 1 }], video: { id: 4, revision: 1, pinned: false }, split: 7 }, benchEdits: [[2, 5, 200]] });
      expect(c.chips).toEqual({ sound: [{ id: 3, revision: 1, pinned: true }, { id: 6, revision: 1, pinned: false }], video: { id: 4, revision: 1, pinned: false }, split: 7 });
      expect(c.benchEdits).toEqual([[2, 5, 200]]);
      expect(namesSecondRow(c)).toBe(false);
    }
  });
});

describe('the Bay: two rows of seven', () => {
  it('each tray is row I (ids 0..6) over row II (7..13), all catalogued with part, units, note, boot line', () => {
    for (const kind of ['sound', 'video'] as const) {
      const rows = trayRows(kind);
      expect(rows.map((r) => r.map((c) => c.id))).toEqual([
        [0, 1, 2, 3, 4, 5, 6],
        [7, 8, 9, 10, 11, 12, 13],
      ]);
      for (const c of rows[1]) {
        expect(chipRow(c)).toBe(2);
        expect(c.kind).toBe(kind);
        for (const f of [c.part, c.units, c.note, c.boot]) expect(f.length).toBeGreaterThan(0);
        expect(c.boot).toMatch(/^[A-Z ]+$/);
      }
    }
    expect([...BAY_SOUND, ...BAY_VIDEO].filter((c) => chipRow(c) === 2).map((c) => c.name)).toEqual(['Sinew', 'Cantor', 'Moth', 'Velvet', 'Spool', 'Sieve', 'Bramble', 'Tally', 'Filament', 'Hall', 'Ridge', 'Strata', 'Press', 'Marquee']);
  });
  it('the Chip panel draws the tray from trayRows, row labels I and II, unbuilt second-row packages as outlines', () => {
    const src = readFileSync(fileURLToPath(new URL('../../src/ui/panels/ChipPanel.svelte', import.meta.url)), 'utf8');
    expect(src).toContain('trayRows(cur.kind)');
    expect(src).toMatch(/ROW_LABEL = \['I', 'II'\]/);
    expect(src).toMatch(/class:unfit/);
    expect(src).toMatch(/\.chip\.unfit \{[^}]*dashed/);
    // Seating still goes through canSeat (chipAvailable), so an outline can't be seated.
    expect(src).toMatch(/const canSeat = \(c: ChipInfo\): boolean => actions\.chipAvailable\(c\.kind, c\.id\)/);
    // No DATASHEET for a chip that isn't built.
    expect(src).toMatch(/\{#if shown && actions\.chipAvailable\(shown\.kind, shown\.id\)\}<DatasheetButton/);
  });
});

describe('the Combo Crawler: every registered chip, either row', () => {
  it('crawls what the sound registry has, in id order; a new chip needs no crawler change', () => {
    const reg = crawlChips(SOUND_REGISTRY);
    expect(reg.slice(0, 7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(reg).toEqual(SOUND_IDS.filter(isSoundChipBuilt));
    expect(crawlChips({ 8: () => 0, 0: () => 0, 13: () => 0, 3: undefined })).toEqual([0, 8, 13]);
  });
  it('--chips takes keys or ids from either row, and says when one isn\'t built', () => {
    const warned: string[] = [];
    const w = (m: string) => warned.push(m);
    expect(pickChips(['sparrow', '0', 'SPARROW'], [0, 1, 2], w)).toEqual([0, 1]);
    expect(warned).toEqual([]);
    expect(pickChips(['cantor', 'nope'], [0, 1, 2], w)).toEqual([]);
    expect(warned).toEqual(["--chips: cantor isn't built yet", '--chips: no sound chip "nope"']);
    expect(pickChips(['cantor', '13'], [0, 8, 13], w)).toEqual([8, 13]);
  });
});

function sim() {
  const wm = WorkingMemory.create([installLawDefaults, ...romInstallers(), installPalettes], false);
  const core = new SimCore({ sampleRate: 48000, wm, governor: (o) => new Governor({ ...o, chipAvailable: builtChips }), w: 16 / 9, h: 1, firstVisit: false });
  core.intent(Intent.contact, 0, [0, 0, 1, 0]);
  core.runUntil(48000 * 0.05);
  return { core, gov: core.governor as Governor };
}
