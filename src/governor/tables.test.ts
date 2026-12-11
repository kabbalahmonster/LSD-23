import { describe, it, expect } from 'vitest';
import { WorkingMemory } from '../memory/working-memory';
import { installLawDefaults, LAWS_BASE } from '../memory/tables';
import { STYLE_A, STYLE_B, STYLE_BYTES } from '../memory/map';
import { STYLES } from '../data/styles';
import { romInstallers } from './rom';
import {
  G,
  GOV_BASE,
  GOV_END,
  LP,
  SR,
  STYLE_RECORD_BYTES,
  CHORD_MINOR,
  CHORD_SEVENTH,
  compileProgression,
  decodeStyle,
  encodeStyle,
  encodePattern,
  leashCurve,
  leashDensityMul,
  patternToString,
  readMusic,
  readStep,
  styleMusic,
  chordIntervals,
} from './tables';
import { pitchFromHeight, snapHz, recipeHz, MIN_HZ, MAX_HZ } from './pitch';
import { Role } from '../core/types';
import { SCALE_INTERVALS, SCALE_NAMES, tabooMask, Visitor } from './vocab';

const fresh = () => WorkingMemory.create([installLawDefaults, ...romInstallers()], false);

describe('progressions (23 §Tides) for every Style', () => {
  const m = CHORD_MINOR;
  const s7 = CHORD_SEVENTH;
  const expected: Record<string, number[]> = {
    chiptune: [0, 7, 9 | m, 5],
    '16-bit-fm': [0 | m, 8, 3, 10],
    tracker: [m, m, 5 | m, m],
    synthwave: [m, 8, 3, 10],
    house: [m | s7, 5 | s7],
    techno: [m],
    acid: [m],
    trance: [m, 8, 3, 10],
    electro: [m, 1],
    jungle: [m, 5 | m],
    'uk-garage': [m | s7, 7 | m | s7],
    dubstep: [m],
    trap: [m, 8],
    footwork: [m],
    'boom-bap': [m | s7, 5 | s7],
    gabber: [m],
    punk: [0, 5, 7],
    thrash: [m, 1],
    'glitch-idm': [m],
    dub: [m, 5 | m],
    krautrock: [0, 10],
    minimalism: [0],
    ambient: [0, 5],
  };
  for (const s of STYLES) {
    it(`${s.name}: ${s.progression}`, () => {
      expect(compileProgression(s.progression)).toEqual(expected[s.slug]);
    });
  }
  it('sevenths are minor unless marked; maj7 and diminished', () => {
    const iv: number[] = [];
    expect(chordIntervals(compileProgression('I7')[0], iv)).toBe(4);
    expect(iv).toEqual([0, 4, 7, 10]);
    chordIntervals(compileProgression('Imaj7')[0], iv);
    expect(iv).toEqual([0, 4, 7, 11]);
    const n = chordIntervals(compileProgression('viio')[0], iv);
    expect(iv.slice(0, n)).toEqual([0, 3, 6]);
    expect(compileProgression('I viio')[1] & 15).toBe(11);
  });
});

describe('anchor patterns', () => {
  it('encode and read back every Style pattern', () => {
    const mem = new Uint8Array(0x10000);
    for (const s of STYLES) {
      encodePattern(s.anchorPattern).forEach((b, i) => (mem[G.pattern + i] = b));
      expect(patternToString(mem, G.pattern)).toBe(s.anchorPattern);
    }
    const p = encodePattern('K...X...K...X...');
    p.forEach((b, i) => (mem[G.pattern + i] = b));
    expect([0, 1, 4, 8, 12].map((i) => readStep(mem, G.pattern, i))).toEqual([1, 0, 3, 1, 3]);
  });
});

const MUSIC_KEYS = ['grid', 'swing', 'beatsPerBar', 'bpm', 'key', 'scale', 'tideBars', 'prog', 'pattern', 'taboos', 'maxVoices', 'density'] as const;
const pickMusic = (x: Record<string, unknown>) => Object.fromEntries(MUSIC_KEYS.map((k) => [k, x[k]]));

describe('Style records round-trip through their byte encoding', () => {
  for (const s of STYLES) {
    it(s.name, () => {
      const mem = new Uint8Array(0x10000);
      for (const base of [STYLE_A, STYLE_B]) {
        encodeStyle(s, base, (a, b) => (mem[a] = b));
        const r = decodeStyle(mem, base);
        const m = styleMusic(s);
        expect(r.id).toBe(s.id);
        expect(r.family).toBe(s.family);
        expect(pickMusic(r as never)).toEqual(pickMusic(m as never));
        expect(r.taboos).toBe(tabooMask(s.taboos));
        expect(r.laws.gravity).toBe(s.laws.gravity);
        expect(r.laws.edges).toBe(s.laws.edges);
        expect(r.laws.reflections).toBe(s.laws.reflections);
        expect(r.laws.timeMul).toBe(s.laws.timeMul);
        expect(r.laws.gravityStrength).toBeCloseTo(s.laws.gravityStrength, 2);
        expect(r.laws.viscosity).toBeCloseTo(s.laws.viscosity, 2);
        expect(r.laws.elasticity).toBeCloseTo(s.laws.elasticity, 2);
        for (const k of ['leash', 'crunch', 'heat', 'strangeness'] as const) expect(r.macros[k]).toBeCloseTo(s.macros[k], 2);
        expect(r.epoch).toBe(s.epoch);
        let vis = 0;
        for (const v of s.visitors) vis |= 1 << Visitor[v];
        expect(r.visitors).toBe(vis);
        expect(r.maxCorruption).toBe(s.maxCorruption);
        expect(r.healMul).toBeCloseTo(s.healMul, 9);
        expect([r.soundA, r.soundB, r.video, r.soundB < 0 ? 23 : r.splitA]).toEqual([s.chips.soundA, s.chips.soundB, s.chips.video, s.chips.splitA]);
        expect(r.kit).toBe(s.kit);
      }
    });
  }
  it('the record fits its slot', () => {
    expect(STYLE_RECORD_BYTES).toBeLessThanOrEqual(STYLE_BYTES);
    expect(SR.laws + 13).toBeLessThanOrEqual(SR.macros);
  });
});

describe('ROM installers', () => {
  it('install Nursery as Style A with its music, laws and macros', () => {
    const wm = fresh();
    const r = decodeStyle(wm.mem, STYLE_A);
    expect(r.id).toBe(4);
    const m = readMusic(wm.mem);
    expect(m).toMatchObject({ bpm: 124, swing: 56, key: 9, beatsPerBar: 4, grid: 4, tideBars: 8 });
    expect(SCALE_NAMES[m.scale]).toBe('dorian');
    expect(patternToString(wm.mem, G.pattern)).toBe('K...X...K...X...');
    expect(wm.mem[LAWS_BASE]).toBe(2); // Well
  });
  it('scales are the nine interval tables', () => {
    const wm = fresh();
    SCALE_NAMES.forEach((n, i) => {
      const a = G.scales + i * 13;
      const iv = SCALE_INTERVALS[n];
      expect(1 + (wm.mem[a] % 12)).toBe(iv.length);
      for (let k = 0; k < iv.length; k++) expect(1 + (wm.mem[a + 1 + k] & 3)).toBe(iv[k]);
    });
  });
  it('Leash curves decode to the 23 table at the named points', () => {
    const { mem } = fresh();
    const at = (f: number) => [0, 0.33, 0.66, 1].map((l) => leashCurve(mem, f, l));
    at(LP.q).forEach((v, i) => expect(v).toBeCloseTo([1, 0.9, 0.4, 0][i], 2));
    at(LP.ring).forEach((v, i) => expect(v).toBeCloseTo([0.4, 0.15, 0.05, 0][i], 2));
    at(LP.band).forEach((v, i) => expect(v).toBeCloseTo([0.06, 0.03, 0.01, 0][i], 3));
    [0, 0.33, 0.66].forEach((l, i) => expect(leashDensityMul(mem, l)).toBeCloseTo([1, 1.5, 3][i], 1));
    expect(leashDensityMul(mem, 1)).toBe(Infinity);
    expect(leashCurve(mem, LP.pull, 0.66)).toBeCloseTo(0.6, 2);
  });
});

describe('every one of the 256 values of every table byte decodes safely', () => {
  it('live table $1100–$11CF and Style records', { timeout: 60000 }, () => {
    const wm = fresh();
    const clean = wm.mem.slice();
    const mem = wm.mem;
    const addrs: number[] = [];
    for (let a = GOV_BASE; a < GOV_END; a++) addrs.push(a);
    for (let a = STYLE_A; a < STYLE_A + STYLE_RECORD_BYTES; a++) addrs.push(a);
    const opts = { leash: 0, tideStep: 0, noMelody: false, noChords: false };
    const ok = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
    let checks = 0;
    for (const a of addrs) {
      for (let v = 0; v < 256; v++) {
        mem[a] = v;
        const m = readMusic(mem);
        if (!(ok(m.bpm, 20, 330) && ok(m.swing, 50, 70) && ok(m.beatsPerBar, 2, 7) && [1, 2, 3, 4, 6, 8].includes(m.grid) && ok(m.key, 0, 11) && ok(m.scale, 0, 8) && ok(m.tideBars, 0, 32)))
          throw new Error(`music bad at ${a.toString(16)}=${v}`);
        if (!(m.prog.length >= 1 && m.prog.length <= 8 && m.density.every((d) => ok(d, 1, 16)) && ok(m.maxVoices, 1, 8))) throw new Error(`music lists bad at ${a.toString(16)}=${v}`);
        const r = decodeStyle(mem, STYLE_A);
        const nums = [r.id, r.family, r.epoch, r.visitors, r.maxCorruption, r.healMul, r.soundA, r.soundB, r.video, r.splitA, r.kit, ...Object.values(r.laws).map(Number), ...Object.values(r.macros)];
        if (!nums.every(Number.isFinite)) throw new Error(`style bad at ${a.toString(16)}=${v}`);
        for (const l of [0.1, 0.5, 1]) {
          opts.leash = l;
          for (const f of [LP.q, LP.densInv, LP.pull, LP.ring, LP.band, LP.tabooP, LP.keeper]) if (!ok(leashCurve(mem, f, l), 0, 1)) throw new Error('curve');
          const dm = leashDensityMul(mem, l);
          if (!(dm === Infinity || ok(dm, 1, 1e7))) throw new Error('density');
          for (const y of [-0.7, 0.13, 0.5]) {
            for (const tide of [0, 3]) {
              opts.tideStep = tide;
              const hz = pitchFromHeight(mem, y, 2 + tide, opts, tide === 3);
              if (!ok(hz, MIN_HZ, MAX_HZ)) throw new Error(`pitch ${hz} at ${a.toString(16)}=${v}`);
            }
          }
          if (!ok(snapHz(mem, 171, opts), MIN_HZ, MAX_HZ)) throw new Error('snap');
          checks++;
        }
        for (let r2 = 0; r2 < 10; r2++) if (!ok(recipeHz(mem, r2 as Role, 0.3), MIN_HZ, MAX_HZ)) throw new Error('recipe');
      }
      mem[a] = clean[a];
    }
    expect(checks).toBe(addrs.length * 256 * 3);
  });
});

describe('speed of light: the tempo byte (owner, Session 7)', () => {
  it('covers 20 to 330 BPM, exact in 1-BPM steps to 219, every Style tempo round-trips', async () => {
    const { decBpm, encBpm, BPM_MIN, BPM_MAX } = await import('./tables');
    const { STYLES } = await import('../data/styles');
    expect(decBpm(0)).toBe(BPM_MIN);
    expect(decBpm(255)).toBe(BPM_MAX);
    for (let bpm = 20; bpm <= 219; bpm++) expect(decBpm(encBpm(bpm))).toBe(bpm);
    for (let bpm = 220; bpm <= 330; bpm += 2) expect(decBpm(encBpm(bpm))).toBe(bpm);
    for (const s of STYLES) expect(decBpm(encBpm(s.bpm))).toBe(s.bpm);
    expect(encBpm(5)).toBe(0);
    expect(encBpm(999)).toBe(255);
    let last = 0;
    for (let b = 0; b < 256; b++) {
      expect(decBpm(b)).toBeGreaterThan(last); // monotonic, so the slider and Corruption see one scale
      last = decBpm(b);
    }
  });
});
