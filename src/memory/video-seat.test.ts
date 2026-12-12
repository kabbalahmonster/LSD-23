/**
 * Video memory banks (28 "Working Memory: video", D61): tables installed on seat, two 10 KB banks, the Clean Image
 * rebuilt at seat time, healing per bank, Corruption only in the seated chips' tables, and every first-row chip reading
 * exactly the tables it read before, whichever bank it sits in.
 */
import { describe, it, expect } from 'vitest';
import { WorkingMemory } from './working-memory';
import { ROM_INSTALLERS } from '../app/rom';
import { HDR, MEM_SIZE, R, STYLE_A, VIDEO_BANKS, VIDEO_BANK_BYTES, VIDEO_BANKS_MANAGED, videoAddrIn } from './map';
import { VideoBanks, videoChipsWanted } from './video-seat';
import { videoBankHolding, videoTableAt } from './video-banks';
import { VIDEO_TABLES } from '../chips/video/tables';
import { VIDEO_MEMORY, videoMemoryIn } from '../data/cross-bus';
import { VideoChipId } from '../core/types';
import { CorruptionEngine, LeashLevel, NEVER_DAMAGED } from './corruption';
import { encodeMacros } from './tables';
import { SR } from '../governor/tables';
import { readGlyphRom } from '../chips/video/glyph/rom';
import { readAtlas, PRISM_ATLAS_BYTES } from '../chips/video/prism/patterns';
import { VectorRom } from '../chips/video/cathode/rom';
import { newCopperProgram, readCopperProgram } from '../chips/video/copper/program';
import { FACETS, MESH_COUNT, MESH_FLOATS, readHorizonRom } from '../chips/video/horizon/mesh';
import { newSiltTable, readSiltTable } from '../chips/video/silt/table';

const { Nebula, Prism, Cathode, Glyph, Copper, Horizon, Silt } = VideoChipId;
const TABLED = [Prism, Cathode, Glyph, Copper, Horizon, Silt];

const fresh = () => {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false);
  return { wm, banks: new VideoBanks(wm) };
};

/** The chip's factory tables, as they'd sit in bank `b`. */
function factory(id: number, b: 0 | 1): Uint8Array {
  const t = VIDEO_TABLES[id]!;
  const img = new Uint8Array(MEM_SIZE);
  t.install(img, videoAddrIn(t.home, b));
  const r = videoMemoryIn(id, b)!;
  return img.slice(r[0], r[1]);
}

/** Bank `b` of `img` holds chip `id`'s factory tables, and nothing else. */
function holds(img: Uint8Array, id: number, b: 0 | 1): boolean {
  const r = videoMemoryIn(id, b)!;
  const f = factory(id, b);
  for (let a = VIDEO_BANKS[b]; a < VIDEO_BANKS[b] + VIDEO_BANK_BYTES; a++) {
    const want = a >= r[0] && a < r[1] ? f[a - r[0]] : 0;
    if (img[a] !== want) return false;
  }
  return true;
}

describe('which chips need a bank', () => {
  it('the seated chip; in a crossing with two different chips, both; never Nebula (no tables)', () => {
    expect(videoChipsWanted(Glyph, -1, -1)).toEqual([Glyph]);
    expect(videoChipsWanted(Nebula, -1, -1)).toEqual([]);
    expect(videoChipsWanted(Glyph, Prism, Silt)).toEqual([Prism, Silt]);
    expect(videoChipsWanted(Glyph, Prism, Prism)).toEqual([Glyph]);
    expect(videoChipsWanted(Prism, Nebula, Prism)).toEqual([Prism]);
    expect(videoChipsWanted(-1, -1, -1)).toEqual([]);
  });
});

describe('seat', () => {
  it.each(TABLED)('chip %i alone: its tables in its home bank of the ROM image, the Clean Image and Working Memory', (id) => {
    const { wm, banks } = fresh();
    expect(banks.sync(id)).toBe(true);
    const b = VIDEO_TABLES[id]!.home >= VIDEO_BANKS[1] ? 1 : 0;
    expect(banks.bankOf(id)).toBe(b);
    for (const img of [wm.rom!, wm.clean!, wm.mem]) expect(holds(img, id, b)).toBe(true);
    expect(wm.mem[HDR.videoBank + b]).toBe(id + 1);
    expect(wm.mem[HDR.videoSeated]).toBe(VIDEO_BANKS_MANAGED | (1 << b));
    expect(videoTableAt(wm.mem, id, VIDEO_TABLES[id]!.home)).toBe(VIDEO_TABLES[id]!.home); // home address, as before the banks
    expect(banks.sync(id)).toBe(false); // nothing to do the next step
  });
  it('Nebula holds no bank, and every other chip reads its factory tables', () => {
    const { wm, banks } = fresh();
    banks.sync(Nebula);
    expect(wm.mem[HDR.videoBank]).toBe(0);
    expect(wm.mem[HDR.videoBank + 1]).toBe(0);
    for (const id of TABLED) expect(videoTableAt(wm.mem, id, VIDEO_TABLES[id]!.home)).toBe(-1);
  });
  it('a swap rebuilds the bank: no byte of the outgoing chip survives, in the Clean Image or live', () => {
    const { wm, banks } = fresh();
    banks.sync(Glyph);
    wm.writeDamage(0x7000 + 0x123, 0x5a);
    banks.sync(Copper); // same home bank
    for (const img of [wm.rom!, wm.clean!, wm.mem]) expect(holds(img, Copper, 0)).toBe(true);
    expect(videoBankHolding(wm.mem, Glyph)).toBe(-1);
    banks.sync(Silt); // the other bank: Copper's bank is left as it was, unnamed and unseated
    expect(banks.bankOf(Silt)).toBe(1);
    expect(banks.bankOf(Copper)).toBe(0); // its bytes and name stay until the bank is needed
    expect(wm.mem[HDR.videoSeated]).toBe(VIDEO_BANKS_MANAGED | 0b10);
    banks.sync(Copper); // back: already there, nothing rewritten
    expect(banks.bankOf(Copper)).toBe(0);
    expect(wm.mem[HDR.videoSeated]).toBe(VIDEO_BANKS_MANAGED | 0b01);
  });
});

describe('Threshold crossings: two chips, one per bank', () => {
  it('two chips with the same home bank: the one already seated keeps its bank, the other takes the second', () => {
    const { wm, banks } = fresh();
    banks.sync(Prism);
    banks.sync(Prism, Glyph, Prism);
    expect(banks.bankOf(Prism)).toBe(0); // on screen: never moved
    expect(banks.bankOf(Glyph)).toBe(1);
    expect(holds(wm.mem, Glyph, 1)).toBe(true);
    expect(holds(wm.clean!, Prism, 0)).toBe(true);
    expect(videoTableAt(wm.mem, Glyph, 0x7000)).toBe(0x9800);
    expect(wm.mem[HDR.videoSeated]).toBe(VIDEO_BANKS_MANAGED | 0b11);
    // The crossing ends on Glyph: it goes home, written there before its old bank is unnamed.
    banks.sync(Glyph);
    expect(banks.bankOf(Glyph)).toBe(0);
    expect(holds(wm.mem, Glyph, 0)).toBe(true);
    expect(wm.mem[HDR.videoBank + 1]).toBe(0);
    expect(wm.mem[HDR.videoSeated]).toBe(VIDEO_BANKS_MANAGED | 0b01);
  });
  it('chips with different home banks both sit at home', () => {
    const { wm, banks } = fresh();
    banks.sync(Horizon, Cathode, Horizon);
    expect(banks.bankOf(Cathode)).toBe(0);
    expect(banks.bankOf(Horizon)).toBe(1);
    expect(holds(wm.mem, Cathode, 0) && holds(wm.mem, Horizon, 1)).toBe(true);
  });
  it('every pair of first-row chips fits, and a pair after a pair takes the banks it needs', () => {
    const { wm, banks } = fresh();
    for (const a of TABLED)
      for (const b of TABLED) {
        if (a === b) continue;
        banks.sync(a, a, b);
        const ba = banks.bankOf(a);
        const bb = banks.bankOf(b);
        expect(ba).not.toBe(-1);
        expect(bb).not.toBe(-1);
        expect(ba).not.toBe(bb);
        expect(holds(wm.mem, a, ba as 0 | 1) && holds(wm.mem, b, bb as 0 | 1)).toBe(true);
        expect(holds(wm.clean!, a, ba as 0 | 1) && holds(wm.clean!, b, bb as 0 | 1)).toBe(true);
      }
  });
  it('whatever the order of swaps, a named bank always holds that chip’s whole tables', () => {
    const { wm, banks } = fresh();
    let s = 7;
    const rnd = (n: number) => ((s = (s * 1103515245 + 12345) >>> 0) >>> 8) % n;
    const ids = [Nebula, ...TABLED];
    for (let i = 0; i < 300; i++) {
      const crossing = rnd(3) === 0;
      banks.sync(ids[rnd(7)], crossing ? ids[rnd(7)] : -1, crossing ? ids[rnd(7)] : -1);
      for (const b of [0, 1] as const) {
        const tag = wm.mem[HDR.videoBank + b];
        if (tag) expect(holds(wm.mem, tag - 1, b)).toBe(true);
      }
      expect(wm.mem[HDR.videoBank] === 0 || wm.mem[HDR.videoBank] !== wm.mem[HDR.videoBank + 1]).toBe(true);
    }
  });
});

describe('healing and Reseat, per bank (rule 9)', () => {
  it('damage in both banks heals back to each bank’s own chip; a Reseat restores them at once', () => {
    const { wm, banks } = fresh();
    banks.sync(Glyph, Glyph, Prism);
    for (let a = R.video.start; a < R.video.end; a += 13) wm.writeDamage(a, wm.mem[a] ^ 0xa5);
    for (let i = 0; i < 400 && wm.countDamage() > 0; i++) wm.heal(4096);
    expect(holds(wm.mem, Glyph, 0) && holds(wm.mem, Prism, 1)).toBe(true);
    for (let a = R.video.start; a < R.video.end; a += 7) wm.writeDamage(a, 0xff);
    wm.reseat();
    expect(holds(wm.mem, Glyph, 0) && holds(wm.mem, Prism, 1)).toBe(true);
  });
  it('a seat clears pins in the bank, and damage never outlives a swap', () => {
    const { wm, banks } = fresh();
    banks.sync(Cathode);
    wm.writeDamage(0x8810, 0x00);
    wm.pins.set(0x8810, 1e12);
    banks.sync(Copper);
    expect(wm.pins.has(0x8810)).toBe(false);
    banks.sync(Cathode);
    expect(holds(wm.mem, Cathode, 0)).toBe(true);
  });
});

describe('Corruption stays in the seated chips’ tables (rules 9, 10)', () => {
  const RATE = 48000;
  const STEP = RATE / 60;
  const damageIn = (seat: (b: VideoBanks) => void, seed: number) => {
    const { wm, banks } = fresh();
    encodeMacros({ leash: 1 }, (a, b) => wm.writeLegit(a, b));
    wm.writeLegit(STYLE_A + SR.maxCorruption, 5);
    seat(banks);
    const before = wm.mem.slice();
    const e = new CorruptionEngine({ wm, sampleRate: RATE, seed });
    e.setStage(4);
    let t = 0;
    for (let i = 0; i < 60 * 20; i++) e.step((t += STEP));
    const hit: number[] = [];
    for (let a = 0; a < MEM_SIZE; a++) if (wm.mem[a] !== before[a]) hit.push(a);
    return { hit, video: hit.filter((a) => a >= R.video.start && a < R.video.end), e };
  };
  const within = (a: number, rs: (readonly [number, number])[]) => rs.some(([s, e]) => a >= s && a < e);

  it('one chip seated: video damage lands only in its tables, in its bank', () => {
    for (const id of TABLED) {
      const { video } = damageIn((b) => b.sync(id), 11 + id);
      expect(video.length, `chip ${id}`).toBeGreaterThan(0);
      expect(video.filter((a) => !within(a, [VIDEO_MEMORY[id]!]))).toEqual([]);
    }
  });
  it('a crossing: only the two seated chips’ tables, each in its own bank', () => {
    const { video } = damageIn((b) => b.sync(Glyph, Glyph, Prism), 5);
    expect(video.length).toBeGreaterThan(0);
    expect(video.filter((a) => !within(a, [videoMemoryIn(Glyph, 0)!, videoMemoryIn(Prism, 1)!]))).toEqual([]);
    expect(video.some((a) => a >= VIDEO_BANKS[1])).toBe(true);
  });
  it('never a bank left over from the last swap, never with Nebula, never the bank directory', () => {
    const left = damageIn((b) => {
      b.sync(Horizon);
      b.sync(Glyph); // Horizon's bank stays, unseated
    }, 3);
    expect(left.video.filter((a) => a >= VIDEO_BANKS[1])).toEqual([]);
    const neb = damageIn((b) => b.sync(Nebula), 9);
    expect(neb.video).toEqual([]);
    expect(neb.e.stats.writes).toBeGreaterThan(0); // Corruption still runs elsewhere
    for (const run of [left, neb]) expect(run.hit.filter((a) => a >= HDR.videoBank && a <= HDR.videoSeated)).toEqual([]);
    expect(NEVER_DAMAGED.some(([s, e]) => s <= HDR.videoBank && e > HDR.videoSeated)).toBe(true);
    expect(LeashLevel.Feral).toBeGreaterThan(0);
  });
});

describe('every first-row chip reads exactly the tables it read before, in either bank', () => {
  /** Decode each chip's live tables from `mem` (null = the built-in factory copy). */
  function decodeAll(mem: Uint8Array | null): Record<number, unknown> {
    const glyph = new Uint8Array(2048);
    readGlyphRom(mem, glyph);
    const raw = new Uint8Array(PRISM_ATLAS_BYTES);
    const px = new Uint8Array(PRISM_ATLAS_BYTES * 2);
    readAtlas(mem, raw, px);
    const vr = new VectorRom();
    vr.read(mem);
    const cp = newCopperProgram();
    readCopperProgram(mem, cp);
    const mesh = new Float32Array(MESH_COUNT * MESH_FLOATS);
    readHorizonRom(mem, mesh);
    const st = newSiltTable();
    readSiltTable(mem, st);
    return {
      [Glyph]: Array.from(glyph),
      [Prism]: Array.from(px),
      [Cathode]: Array.from(vr.bytes),
      [Copper]: { ...cp, fromMemory: undefined, profile: Array.from(cp.profile), sine: Array.from(cp.sine), wait: Array.from(cp.wait), mask: Array.from(cp.mask) },
      [Horizon]: Array.from(mesh),
      [Silt]: { tints: Array.from(st.tints), patterns: Array.from(st.patterns), rows: Array.from(st.rows), damage: st.damage },
    };
  }
  const clean = decodeAll(null);
  it('the seated chip reads its tables from memory, identical to the factory, in its home bank and in the other', () => {
    expect(FACETS).toBe(23);
    for (const id of TABLED) {
      const other = TABLED.find((x) => x !== id && (VIDEO_TABLES[x]!.home >= VIDEO_BANKS[1]) === (VIDEO_TABLES[id]!.home >= VIDEO_BANKS[1]))!;
      for (const pair of [[-1, -1], [other, id]] as const) {
        const { wm, banks } = fresh();
        banks.sync(id, pair[0], pair[1]);
        const live = decodeAll(wm.mem);
        expect(live[id], `chip ${id} pair ${pair}`).toEqual(clean[id]);
      }
    }
  });
  it('and it really reads memory: damage in its bank shows, damage in the other bank doesn’t', () => {
    const { wm, banks } = fresh();
    banks.sync(Prism, Prism, Glyph); // Glyph in bank 1
    const at = videoTableAt(wm.mem, Glyph, 0x7000);
    expect(at).toBe(0x9800);
    const g = new Uint8Array(2048);
    wm.writeDamage(0x7000 + 0x41 * 8, 0xff); // bank 0 is Prism's: Glyph doesn't see it
    readGlyphRom(wm.mem, g);
    expect(Array.from(g)).toEqual(clean[Glyph]);
    wm.writeDamage(0x9800 + 0x41 * 8, 0xff);
    readGlyphRom(wm.mem, g);
    expect(g[0x41 * 8]).toBe(0xff);
  });
  it('memory the Sim doesn’t manage (a hand-built image) reads home, as before the banks', () => {
    const mem = new Uint8Array(MEM_SIZE);
    VIDEO_TABLES[Glyph]!.install(mem, 0x7000);
    VIDEO_TABLES[Prism]!.install(mem, 0x7800); // names bank 0 last, but Glyph still reads its home
    expect(videoTableAt(mem, Glyph, 0x7000)).toBe(0x7000);
    expect(videoTableAt(mem, Prism, 0x7800)).toBe(0x7800);
    mem[HDR.videoSeated] = VIDEO_BANKS_MANAGED; // managed: only a named chip reads memory
    expect(videoTableAt(mem, Glyph, 0x7000)).toBe(-1);
    expect(videoTableAt(mem, Prism, 0x7800)).toBe(0x7800);
  });
});
