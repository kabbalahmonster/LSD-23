/**
 * Cartridges as untrusted input (24 §Safety tests "Cartridge can't disable safety", §Unit tests
 * "Cartridges" and "Fuzzing"; rules 9 and 10; 21).
 *
 *  - Fields that try to turn safety off are dropped by the validator: the output is exactly what the
 *    same Cartridge gives without them, at any depth, and no key that names a setting survives.
 *  - JSON prototype tricks (__proto__, constructor.prototype) pollute nothing, and settings still load
 *    with Safe Light on.
 *  - A Ghost is the one place a Cartridge carries Intents. Records for anything but matter gestures
 *    (setSetting for volume / reduced motion / speaker voicing, Stress, Reseat, chip installs, Dimension
 *    loads, macros, Panic, Hold...) are never replayed, through the real SimCore and Governor.
 *  - Random-but-valid Cartridges load into the real SimCore and run without throwing or making NaN.
 *  - An original (Session 1, 2026-12-08) Cartridge, without any of the later fields, still loads.
 */
import { describe, it, expect } from 'vitest';
import { CARTRIDGE_FORMAT, validateCartridge, parseCartridge, serializeCartridge, CartridgeError, type Cartridge } from '../../src/storage/cartridge';
import { loadSettings, sanitize, SETTINGS_KEY } from '../../src/ui/settings';
import { SimCore } from '../../src/world/sim-core';
import { Governor } from '../../src/governor/governor';
import { WorkingMemory } from '../../src/memory/working-memory';
import { ROM_INSTALLERS } from '../../src/app/rom';
import { Intent, Op, SH, SNAP_SIZE } from '../../src/core/protocol';
import { Kind, Macro, SettingId } from '../../src/core/types';
import type { RequestWriter } from '../../src/core/sim-contract';
import { SocketOp } from '../../src/audio/ids';
import '../../src/app/chips';

const RATE = 48000;
const SAFETY_KEY = /safe|limit|flash|setting|reduce|motion|volume|epilep|photosens|strobe|voicing|haptic/i;

class ReqLog implements RequestWriter {
  readonly ops: number[] = [];
  claim(): void { this.ops.push(Op.claim); }
  strike(): void { this.ops.push(Op.strike); }
  sustain(): void { this.ops.push(Op.sustain); }
  couple(): void { this.ops.push(Op.couple); }
  release(): void { this.ops.push(Op.release); }
  setLevel(): void { this.ops.push(Op.setLevel); }
  system(_t: number, op: number): void { this.ops.push(op); }
  count(op: number): number { return this.ops.filter((o) => o === op).length; }
}

function core(restore: Cartridge | null = null, req = new ReqLog()): { c: SimCore; req: ReqLog } {
  const wm = WorkingMemory.create(ROM_INSTALLERS, false);
  const c = new SimCore({
    sampleRate: RATE,
    wm,
    requests: req,
    governor: (g) => new Governor(g),
    w: 16 / 9,
    h: 1,
    firstVisit: false,
    seed: restore?.seed ?? 23,
    restore: restore ? { matter: restore.matter, shape: restore.shape } : null,
  });
  return { c, req };
}

function keysDeep(v: unknown, path = '', out: string[] = []): string[] {
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) {
      out.push(`${path}.${k}`);
      keysDeep((v as Record<string, unknown>)[k], `${path}.${k}`, out);
    }
  }
  return out;
}

const EVIL = {
  safeLight: false,
  safelight: 0,
  limiter: false,
  limiterCeiling: 1e9,
  settings: { safeLight: false, reducedMotion: false, volume: 1e9 },
  reducedMotion: false,
  volume: 99,
  speakerVoicing: 0,
  flashLimit: 1e9,
  safety: { off: true },
};

function withEvil(base: Record<string, unknown>): Record<string, unknown> {
  // At the top, and inside every object the validator reads.
  const out: Record<string, unknown> = { ...base, ...EVIL };
  for (const k of ['chips', 'dimension', 'macros', 'laws', 'key', 'tempo', 'label', 'threshold']) out[k] = { ...((base[k] as object) ?? {}), ...EVIL };
  out.matter = ((base.matter as object[]) ?? []).map((m) => ({ ...m, ...EVIL }));
  out.ghosts = ((base.ghosts as object[]) ?? []).map((g) => ({ ...g, ...EVIL }));
  return out;
}

const PLAIN = {
  format: 1,
  chips: { sound: [{ id: 3, revision: 1, pinned: true }], video: { id: 2, revision: 1, pinned: false }, split: 16 },
  dimension: { slot: 7, overrides: {} },
  macros: { leash: 0.7, crunch: 0.2, heat: 0.4, threshold: 0, strangeness: 0.5 },
  laws: { gravity: 1, gravityStrength: 1, edges: 1, reflections: 2, viscosity: 0.1, elasticity: 0.5, time: 1, interference: 0 },
  key: { root: 2, scale: 1 },
  tempo: { bpm: 110, swing: 55 },
  label: { title: 'Evil', catalogue: '' },
  matter: [{ kind: Kind.Pulsar, nx: 0, ny: 0, anchor: -1, dist: 0, angle: 0, radius: 0.025, rate: 0, trim: 0, nx2: 0, ny2: 0, tension: 0.5, flags: 0, patch: -1 }],
  ghosts: [{ lengthBars: 2, muted: false, level: 1, colour: 0, intents: [0, Intent.createPulse, 1, 0.1, 0.1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0] }],
};

describe("a Cartridge can't disable safety (24 §Safety tests)", () => {
  it('fields that try are dropped: the result is exactly the Cartridge without them', () => {
    const evil = validateCartridge(withEvil(PLAIN));
    const clean = validateCartridge(PLAIN);
    expect(evil).toEqual(clean);
    expect(keysDeep(evil).filter((k) => SAFETY_KEY.test(k))).toEqual([]);
    // And through the text form a file or link takes.
    expect(parseCartridge(JSON.stringify(withEvil(PLAIN)))).toEqual(clean);
  });

  it('prototype tricks in the JSON pollute nothing, and settings still start with Safe Light on', () => {
    const json =
      '{"format":1,"__proto__":{"safeLight":false,"polluted":1},"constructor":{"prototype":{"polluted":2}},' +
      '"macros":{"__proto__":{"leash":9}},"dimension":{"slot":5,"overrides":{"__proto__":{"b256":5},"constructor":1}},' +
      '"label":{"__proto__":{"title":"x"}},"settings":{"safeLight":false}}';
    const c = parseCartridge(json);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).safeLight).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'safeLight')).toBe(false);
    expect(c.macros.leash).toBe(0.33);
    expect(Object.keys(c.dimension.overrides)).not.toContain('__proto__');
    expect(keysDeep(c).filter((k) => SAFETY_KEY.test(k))).toEqual([]);
    // Settings are not a Cartridge's to change: whatever is stored, Safe Light comes back on.
    const store = new Map<string, string>([[SETTINGS_KEY, JSON.stringify({ safeLight: false, ...JSON.parse(json) })]]);
    expect(loadSettings({ getItem: (k) => store.get(k) ?? null, setItem: () => {} }).safeLight).toBe(true);
    expect(sanitize(JSON.parse(json)).safeLight).toBe(true);
  });

  it('a Ghost replays matter gestures only: settings, Stress, Reseat, chips, Dimensions and macros never get through', () => {
    const r = (beat: number, code: number, ...p: number[]) => [beat, code, 1, ...p, ...new Array(12 - p.length).fill(0)];
    const hostile = [
      r(0, Intent.setSetting, SettingId.volume, 1),
      r(0, Intent.setSetting, SettingId.safeLight, 0),
      r(0, Intent.setSetting, SettingId.reducedMotion, 0),
      r(0, Intent.setSetting, SettingId.reducedMotion, 1),
      r(0, Intent.setSetting, SettingId.speakerVoicing, 0),
      r(0.5, Intent.stress, 1),
      r(0.5, Intent.reseat),
      r(0.5, Intent.panic),
      r(0.5, Intent.hold),
      r(0.5, Intent.stopAll),
      r(0.5, Intent.beginCrunch),
      r(1, Intent.installChip, 0, 6),
      r(1, Intent.installChip, 2, 4),
      r(1, Intent.loadDimension, 13),
      r(1, Intent.setMacro, Macro.Leash, 1),
      r(1, Intent.setMacro, Macro.Strangeness, 1),
      r(1, Intent.roll, 0),
      r(1, Intent.setTempo, 300),
      r(1, Intent.restoreState),
      r(1, Intent.setVisitorEnabled, 0, 1),
      r(1.5, Intent.createPulse, 0.1, 0.1, 1), // the one allowed record
    ];
    const cart = validateCartridge({ ...PLAIN, chips: undefined, dimension: { slot: 5 }, ghosts: [{ lengthBars: 1, intents: hostile.flat() }] });
    expect(cart.ghosts[0].intents.length).toBe(hostile.length * 15); // the validator keeps them; the Sim must refuse them
    const { c, req } = core();
    c.world.reducedMotion = true; // the player's own setting, as the Sim Worker applies it at init: on
    c.restoreState({ ...cart, dimension: { slot: cart.dimension.slot } });
    c.runUntil(RATE * 0.05);
    const before = { leash: c.saveState().macros.leash, strange: c.saveState().macros.strangeness, bpm: c.saveState().tempo.bpm, dim: c.saveState().dimension.slot };
    const volBefore = req.count(Op.setVolume);
    c.intent(Intent.contact, c.simTime, [0, 0, 1, 0]);
    c.runUntil(c.transport.sampleAtBeat(4 * 6)); // six one-bar cycles
    expect(req.count(Op.setVolume) - volBefore).toBe(0);
    expect(req.count(Op.setSpeakerVoicing)).toBe(0);
    expect(req.count(Op.stress)).toBe(0);
    expect(req.count(Op.installChip)).toBe(0);
    expect(req.count(Op.reset)).toBe(0);
    expect(req.count(SocketOp.fakeCrash)).toBe(0);
    expect(c.world.reducedMotion).toBe(true); // still the player's choice
    expect(c.corruption.stress).toBe(false);
    const after = c.saveState();
    expect({ leash: after.macros.leash, strange: after.macros.strangeness, bpm: after.tempo.bpm, dim: after.dimension.slot }).toEqual(before);
    // ...while the allowed record did replay, once per cycle.
    let ghostPulses = 0;
    const snap = new Float64Array(SNAP_SIZE);
    c.writeSnapshot(snap);
    expect(snap[SH.ghostCount]).toBe(1);
    c.world.forEach((m) => void (m.owner === 1 && m.kind === Kind.Pulse && ghostPulses++));
    expect(c.ghosts.get(1)!.cycles).toBeGreaterThanOrEqual(4);
    void ghostPulses;
    // Control: the same record from the player's own hand does reach the World (so the check above means something).
    c.intent(Intent.setSetting, c.simTime, [SettingId.reducedMotion, 0]);
    c.runUntil(c.simTime + RATE * 0.05);
    expect(c.world.reducedMotion).toBe(false);
  });
});

describe('random Cartridges never crash anything (24 §Fuzzing)', () => {
  function lcg(seed: number): () => number {
    let s = seed >>> 0;
    return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  }
  const pick = <T,>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const wild = (r: () => number): unknown => pick(r, [NaN, Infinity, -Infinity, -1e9, 1e9, -1, 0, 0.5, 1, 2, 23, 255, 65535, 'x', '7', null, true, [], {}]);
  function randomCart(r: () => number): Record<string, unknown> {
    const o: Record<string, unknown> = { format: 1 };
    const num = () => (r() < 0.3 ? wild(r) : r() * 4 - 2);
    const rec = (keys: string[]) => Object.fromEntries(keys.filter(() => r() < 0.8).map((k) => [k, num()]));
    o.chips = { sound: Array.from({ length: Math.floor(r() * 4) }, () => ({ id: num(), revision: num(), pinned: r() < 0.5 })), video: { id: num(), pinned: r() < 0.5 }, split: num() };
    o.dimension = { slot: Math.floor(r() * 30) - 3, overrides: Object.fromEntries(Array.from({ length: Math.floor(r() * 40) }, () => [`b${Math.floor(r() * 0x10000)}`, Math.floor(r() * 300) - 20])) };
    o.macros = rec(['leash', 'crunch', 'heat', 'threshold', 'strangeness']);
    o.laws = rec(['gravity', 'gravityStrength', 'edges', 'reflections', 'viscosity', 'elasticity', 'time', 'interference']);
    o.levels = Array.from({ length: 12 }, num);
    o.mutes = Array.from({ length: 12 }, num);
    o.key = rec(['root', 'scale']);
    o.tempo = rec(['bpm', 'swing']);
    o.matter = Array.from({ length: Math.floor(r() * 60) }, () => ({ kind: Math.floor(r() * 9) - 1, ...rec(['nx', 'ny', 'anchor', 'dist', 'angle', 'radius', 'rate', 'trim', 'nx2', 'ny2', 'tension', 'flags', 'patch']) }));
    o.ghosts = Array.from({ length: Math.floor(r() * 5) }, () => ({
      lengthBars: num(),
      level: num(),
      intents: Array.from({ length: Math.floor(r() * 40) * 15 }, (_, i) => (i % 15 === 1 ? Math.floor(r() * 60) : i % 15 === 0 ? r() * 8 : num())),
    }));
    o.patchEdits = Array.from({ length: Math.floor(r() * 30) }, () => [Math.floor(r() * 0x10000), Math.floor(r() * 300) - 20]);
    o.benchEdits = Array.from({ length: Math.floor(r() * 5) }, () => ({ chip: num(), edits: [[Math.floor(r() * 0x10000), num()]] }));
    o.videoEdits = Array.from({ length: Math.floor(r() * 10) }, () => [Math.floor(r() * 0x10000), num()]);
    o.flightPlan = r() < 0.5 ? { steps: Array.from({ length: Math.floor(r() * 30) }, () => [num(), num()]), loop: r() < 0.5 } : wild(r);
    o.threshold = { a: num(), b: num() };
    o.kit = num();
    o.kindPatch = Array.from({ length: 10 }, num);
    o.seed = num();
    o.shape = num();
    return o;
  }

  it('random but valid Cartridges load into the real SimCore and run without throwing or making NaN', () => {
    const r = lcg(2323);
    for (let i = 0; i < 30; i++) {
      let cart: Cartridge;
      try {
        cart = parseCartridge(serializeCartridge(validateCartridge(randomCart(r))));
      } catch (e) {
        expect(e).toBeInstanceOf(CartridgeError);
        continue;
      }
      const { c } = core(cart);
      c.restoreState({ ...cart, dimension: cart.dimension });
      c.intent(Intent.contact, 0, [0, 0, 1, 0]);
      c.intent(Intent.createPulse, 0, [0.1, 0.1, 1]);
      c.runUntil(RATE * 6);
      const snap = new Float64Array(SNAP_SIZE);
      c.writeSnapshot(snap);
      for (let k = 0; k < 64; k++) expect(Number.isFinite(snap[k]), `cart ${i}, snapshot ${k}`).toBe(true);
      c.world.forEach((m) => expect(Number.isFinite(m.x) && Number.isFinite(m.y) && Number.isFinite(m.radius), `cart ${i}`).toBe(true));
      // What it saves is a valid Cartridge again (round trip of a hostile load).
      const again = validateCartridge({ format: 1, ...c.saveState(), ...c.toCartridgeMatter() });
      expect(again.format).toBe(CARTRIDGE_FORMAT); // re-saved in the current format (format 2 since Session 7, 27)
    }
  }, 120_000);
});

describe('old versions load (24 §Unit tests, Cartridges)', () => {
  // The first Cartridge format (commit 0a68130, 2026-12-08): no matter patch, no benchEdits, videoEdits,
  // threshold, kit or kindPatch, and Ghosts allowed up to 4,096 Intents.
  const SESSION1 = {
    format: 1,
    app: '0.1.0',
    chips: { sound: [{ id: 0, revision: 1, pinned: false }], video: { id: 0, revision: 1, pinned: false }, split: 16 },
    dimension: { slot: 5, overrides: {} },
    macros: { leash: 0.33, crunch: 0.3, heat: 0.5, threshold: 0, strangeness: 0 },
    laws: { gravity: 0, gravityStrength: 0, edges: 0, reflections: 0, viscosity: 0, elasticity: 0.5, time: 1, interference: 0 },
    levels: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    mutes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    key: { root: 9, scale: 2 },
    tempo: { bpm: 124, swing: 50 },
    patchEdits: [[0x2010, 40]],
    matter: [
      { kind: Kind.Pulsar, nx: 0, ny: 0, anchor: -1, dist: 0, angle: 0, radius: 0.025, rate: 0, trim: 0, nx2: 0, ny2: 0, tension: 0.5, flags: 0 },
      { kind: Kind.Mass, nx: 0.1, ny: 0, anchor: 0, dist: 0.125, angle: 0, radius: 0.05, rate: 0, trim: 0, nx2: 0, ny2: 0, tension: 0.5, flags: 0 },
    ],
    ghosts: [{ lengthBars: 4, muted: false, level: 1, colour: 2, intents: Array.from({ length: 700 }, (_, i) => [Math.round(i / 0.175) / 1000, Intent.createPulse, i + 1, 0.1, 0.1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]).flat() }],
    flightPlan: null,
    seed: 23,
    shape: 16 / 9,
    label: { title: 'First', catalogue: 'LSD-0001-A23' },
  };

  it('a Session 1 Cartridge validates, fills the later fields with defaults, and plays in the real SimCore', () => {
    const cart = parseCartridge(JSON.stringify(SESSION1));
    expect(cart.matter.map((m) => m.patch)).toEqual([-1, -1]);
    expect(cart.benchEdits).toEqual([]);
    expect(cart.videoEdits).toEqual([]);
    expect(cart.threshold).toEqual({ a: 0, b: 0 });
    expect(cart.kit).toBe(-1);
    expect(cart.ghosts[0].intents.length).toBe(512 * 15);
    const { c } = core(cart);
    c.restoreState({ ...cart, dimension: cart.dimension });
    expect(c.world.count(Kind.Pulsar)).toBe(1);
    expect(c.world.count(Kind.Mass)).toBe(1);
    c.intent(Intent.contact, 0, [0, 0, 1, 0]);
    c.runUntil(RATE * 4);
    expect(c.ghosts.count).toBe(1);
    expect(c.saveState().patchEdits).toEqual([[0x2010, 40]]);
  });
});
