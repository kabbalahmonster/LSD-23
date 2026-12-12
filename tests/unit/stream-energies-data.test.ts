/**
 * Stream energies as data (27-stream-energies.md, D60; rules 8 and 9): the recipe table's safe decoders for
 * every byte, the shipped recipes, Corruption's reach and healing, the Cartridge field and format, the
 * ENERGY key's input path (IntentWriter, V) and the Inspector's ENERGY item.
 */
import { describe, it, expect } from 'vitest';
import { ENERGY_BASE, ENERGY_END, ENERGY_STRIDE, ENERGY_DEFAULTS, EF_, readEnergy, newEnergyRecipe, installEnergyDefaults, ENERGY_CHIPS, ENERGY_ROW2_BASE, ENERGY_ROW2_END, energyPatchAddr } from '../../src/memory/energies';
import { isSoundChipBuilt } from '../../src/chips/sound';
import { installLawDefaults } from '../../src/memory/tables';
import { ZONES, Z } from '../../src/memory/corruption';
import { regionOf } from '../../src/memory/map';
import { ENERGY_COUNT, Energy, Kind, toEnergy } from '../../src/core/types';
import { CARTRIDGE_FORMAT, validateCartridge, serializeCartridge, parseCartridge, CartridgeError } from '../../src/storage/cartridge';
import { IntentWriter } from '../../src/input/intents';
import { SpscRing } from '../../src/core/channels';
import { INTENT_SLOT, TOUCH_SLOT, IF, Intent, SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_SIZE } from '../../src/core/protocol';
import { KEY_MAP, KeyController } from '../../src/input/keys';
import { readTarget, ringItems, stepIntent, applyLocal } from '../../src/ui/inspector';
import { ENERGY_ICONS, nextEnergy, energyLabel } from '../../src/ui/energy';

const ALL = Array.from({ length: 256 }, (_, i) => i);

describe('energy recipe table: every byte of every field decodes to a legal value (rule 8)', () => {
  it('sweeps all 256 values of each of the 32 bytes of all 4 records, with garbage around them', () => {
    let s = 7;
    const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 16) & 255;
    const mem = new Uint8Array(0x10000);
    const r = newEnergyRecipe();
    let checks = 0;
    const bad: string[] = [];
    for (let e = 0; e < ENERGY_COUNT; e++) {
      for (let off = 0; off < ENERGY_STRIDE; off++) {
        for (const v of ALL) {
          for (let a = ENERGY_BASE; a < ENERGY_ROW2_END; a++) mem[a] = rnd();
          mem[ENERGY_BASE + e * ENERGY_STRIDE + off] = v;
          readEnergy(mem, e, r);
          // One expect at the end: 32,768 decodes × 30 fields would be slow as individual expects.
          const inRange = (x: number, lo: number, hi: number) => Number.isFinite(x) && x >= lo - 1e-9 && x <= hi + 1e-9;
          const int = (x: number, lo: number, hi: number) => Number.isInteger(x) && x >= lo && x <= hi;
          const ok =
            int(r.move, 0, 3) &&
            int(r.act, 0, 3) &&
            inRange(r.headTau, 0.02, 1) &&
            inRange(r.coast, 0.1, 8) &&
            inRange(r.trailLaw, -1, 1.5) &&
            int(r.trailPoints, 8, 64) &&
            inRange(r.halfLife, 0.25, 63.75) &&
            int(r.lifeBars, 0, 8) &&
            int(r.fadeBeats, 0, 8) &&
            int(r.dripBars, 0, 4) &&
            inRange(r.strength, 0, 2) &&
            inRange(r.reach, 0, 0.3) &&
            inRange(r.contact, 0, 0.1) &&
            inRange(r.kick, 0, 2) &&
            inRange(r.buoy, -0.5, 0.5) &&
            [r.sustainMul, r.harshAdd, r.harshJitter, r.attackHarsh, r.contactGain].every((u) => inRange(u, 0, 1)) &&
            inRange(r.bendSemis, 0, 4) &&
            inRange(r.lfoHz, 0.1, 12) &&
            inRange(r.lfoCents, 0, 100) &&
            int(r.detune, -128, 127) &&
            r.patch.length === ENERGY_CHIPS &&
            r.patch.every((p) => int(p, -1, 7));
          if (!ok) bad.push(`energy ${e} byte +${off} = ${v}`);
          checks++;
        }
      }
    }
    expect(bad).toEqual([]);
    expect(checks).toBe(4 * 32 * 256);
  });

  it('the second row\'s patch bytes (28: sound 7..13, $10A0–$10BB) decode the same way, every value', () => {
    const mem = new Uint8Array(0x10000);
    const r = newEnergyRecipe();
    expect(ENERGY_ROW2_BASE).toBe(ENERGY_END);
    expect(ENERGY_ROW2_END).toBe(ENERGY_END + 4 * 7);
    expect(ENERGY_ROW2_END).toBeLessThanOrEqual(0x1100); // under the Governor's table
    const bad: string[] = [];
    for (let e = 0; e < ENERGY_COUNT; e++)
      for (let c = 0; c < ENERGY_CHIPS; c++)
        for (const v of ALL) {
          mem[energyPatchAddr(e, c)] = v;
          readEnergy(mem, e, r);
          if (r.patch[c] !== (v % 9) - 1) bad.push(`energy ${e} chip ${c} = ${v}`);
        }
    expect(bad).toEqual([]);
    // Addresses: the first row inside the records, the second row in its own rows, none shared.
    const addrs = new Set<number>();
    for (let e = 0; e < ENERGY_COUNT; e++) for (let c = 0; c < ENERGY_CHIPS; c++) addrs.add(energyPatchAddr(e, c));
    expect(addrs.size).toBe(ENERGY_COUNT * ENERGY_CHIPS);
    expect(energyPatchAddr(0, 6)).toBe(ENERGY_BASE + EF_.patch + 6);
    expect(energyPatchAddr(3, 13)).toBe(ENERGY_ROW2_END - 1);
  });

  it('any energy code reads a record (junk codes wrap), and toEnergy makes any value legal', () => {
    const mem = new Uint8Array(0x10000);
    installEnergyDefaults(mem);
    const r = newEnergyRecipe();
    for (const e of [-1, 4, 99, NaN, Infinity, 2.5]) expect(() => readEnergy(mem, e, r)).not.toThrow();
    for (const v of [-1, 4, 99, NaN, Infinity, '2', null, undefined, {}]) expect([0, 1, 2, 3]).toContain(toEnergy(v));
    expect(toEnergy(2)).toBe(Energy.Lightning);
  });
});

describe('the shipped recipes (27 table)', () => {
  const mem = new Uint8Array(0x10000);
  installLawDefaults(mem); // the energies come with the law defaults
  const rec = (e: number) => readEnergy(mem, e, newEnergyRecipe());
  it('Plasma is today’s Stream: follows the finger, drifts with the Laws, 64 points, 4 s, no touch, the lead’s own patch', () => {
    const p = rec(Energy.Plasma);
    expect(p.move).toBe(0);
    // Exactly today's numbers (bit for bit: a Plasma world must not change).
    expect(p.trailLaw).toBe(1);
    expect(p.trailPoints).toBe(64);
    expect(p.halfLife).toBe(4);
    expect(p.act).toBe(0);
    expect(p.buoy).toBe(0);
    expect(p.sustainMul).toBe(1);
    expect(p.harshAdd + p.bendSemis + p.lfoCents + Math.abs(p.detune) + p.attackHarsh).toBe(0);
    expect(p.patch.every((x) => x === -1)).toBe(true);
  });
  it('Fire, Lightning and Acid match the spec’s numbers', () => {
    const f = rec(Energy.Fire);
    expect(f.trailPoints).toBe(32);
    expect(f.halfLife).toBeCloseTo(1.5, 1);
    expect(f.trailLaw).toBeCloseTo(-0.5, 1);
    expect(f.coast).toBeCloseTo(1, 1);
    const l = rec(Energy.Lightning);
    expect(l.lifeBars).toBe(1);
    expect(l.fadeBeats).toBe(1);
    expect(l.reach).toBeCloseTo(0.15, 2);
    expect(l.kick).toBeCloseTo(0.6, 2);
    expect(l.trailLaw).toBeCloseTo(0, 1);
    const a = rec(Energy.Acid);
    expect(a.halfLife).toBeCloseTo(6, 1);
    expect(a.headTau).toBeCloseTo(0.15, 2);
    expect(a.dripBars).toBe(1);
    // Every non-Plasma energy picks a patch on every built chip (data, no chip code). A second-row chip's column is
    // filled by its specialist when it's registered; until then it reads −1, the lead's own patch.
    for (const e of [f, l, a])
      for (let c = 0; c < ENERGY_CHIPS; c++) {
        if (isSoundChipBuilt(c)) expect(e.patch[c], `chip ${c}`).toBeGreaterThanOrEqual(0);
        else expect(e.patch[c], `chip ${c}`).toBe(-1);
        expect(e.patch[c]).toBeLessThanOrEqual(7);
      }
    void ENERGY_DEFAULTS;
  });
});

describe('Corruption and healing (rule 9)', () => {
  it('the table lives in a healing region and Corruption can reach it (an energy garbles, then heals)', () => {
    expect(regionOf(ENERGY_BASE).heals).toBe(true);
    expect(regionOf(ENERGY_END - 1).heals).toBe(true);
    expect(regionOf(ENERGY_ROW2_END - 1).heals).toBe(true);
    const z = ZONES[Z.energies];
    expect(z.name).toBe('energies');
    expect(z.ranges).toEqual([
      [ENERGY_BASE, ENERGY_END],
      [ENERGY_ROW2_BASE, ENERGY_ROW2_END],
    ]);
    expect(z.heals).toBe(true);
    // Never overlaps the laws or macros the World reads.
    expect(ENERGY_BASE).toBeGreaterThan(0x1014);
    expect(ENERGY_ROW2_END).toBeLessThanOrEqual(0x1100);
    void EF_;
  });
});

describe('Cartridges: the energy for new Streams (format 2)', () => {
  const base = { format: 2, matter: [], ghosts: [] };
  it('round-trips the energy, and refuses a Cartridge from a newer machine', () => {
    expect(CARTRIDGE_FORMAT).toBeGreaterThanOrEqual(2);
    for (const e of [0, 1, 2, 3]) {
      const c = validateCartridge({ ...base, energy: e });
      expect(c.energy).toBe(e);
      expect(parseCartridge(serializeCartridge(c)).energy).toBe(e);
    }
    expect(() => validateCartridge({ ...base, format: CARTRIDGE_FORMAT + 1 })).toThrow(CartridgeError);
  });
  it('a format 1 Cartridge (no energy) still opens, as Plasma; junk clamps', () => {
    expect(validateCartridge({ format: 1 }).energy).toBe(0);
    expect(validateCartridge({ ...base, energy: 9 }).energy).toBe(3);
    expect(validateCartridge({ ...base, energy: -4 }).energy).toBe(0);
    expect(validateCartridge({ ...base, energy: 'x' }).energy).toBe(0);
    expect(validateCartridge({ ...base, energy: 1.6 }).energy).toBe(2);
  });
  it('per-object energy is validated (Streams only; the persistent kinds carry none)', () => {
    const c = validateCartridge({ ...base, matter: [{ kind: Kind.Mass, nx: 0, ny: 0, radius: 0.05, energy: 3 }] });
    expect(c.matter[0].energy).toBeUndefined();
  });
});

describe('the ENERGY key and V', () => {
  it('every beginStream from this page carries the chosen energy (touch, keys, gamepad and MIDI share the writer)', () => {
    const ring = new SpscRing(16, INTENT_SLOT, false);
    const w = new IntentWriter(ring, new SpscRing(16, TOUCH_SLOT, false), null);
    w.streamEnergy = Energy.Acid;
    w.write(Intent.beginStream, 1, 0.1, 0.2);
    w.write(Intent.extendStream, 1, 0.2, 0.2);
    w.write(Intent.createPulse, 2, 0, 0, 1);
    const recs: Float64Array[] = [];
    for (;;) {
      const o = ring.peek();
      if (o < 0) break;
      recs.push(ring.data.slice(o, o + INTENT_SLOT));
      ring.release();
    }
    expect(recs[0][IF.type]).toBe(Intent.beginStream);
    expect(recs[0][IF.p0 + 2]).toBe(Energy.Acid);
    expect(recs[1][IF.p0 + 2]).toBe(0);
    expect(recs[2][IF.p0 + 2]).toBe(1); // a Pulse's strength is left alone
  });

  it('V cycles the energy on desktop; the key cycles Plasma → Fire → Lightning → Acid with a 3-letter label and an icon each', () => {
    expect(KEY_MAP.KeyV).toBe('energy');
    let n = 0;
    const k = new KeyController({ intent: () => undefined }, { width: 400, height: 400, nextHandle: () => 1 }, { energy: () => n++ });
    expect(k.keyDown('KeyV', 0)).toBe(true);
    expect(n).toBe(1);
    expect([0, 1, 2, 3].map(nextEnergy)).toEqual([1, 2, 3, 0]);
    expect([0, 1, 2, 3].map(energyLabel)).toEqual(['PLS', 'FIR', 'BLT', 'ACD']);
    expect(new Set(ENERGY_ICONS.map((a) => a.join('/'))).size).toBe(4); // four different shapes
  });
});

describe('Inspector: ENERGY on a Stream', () => {
  const snap = new Float64Array(SNAP_SIZE);
  snap[SH.seq] = 1;
  snap[SH.objectCount] = 2;
  const put = (i: number, id: number, kind: number, e = 0) => {
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    snap[b + OF.id] = id;
    snap[b + OF.kind] = kind;
    snap[b + OE.stream.energy] = e;
  };
  put(0, 5, Kind.Stream, Energy.Lightning);
  put(1, 6, Kind.Mass);
  it('a Stream offers ENERGY (stepping wraps and sends setEnergy); other kinds do not', () => {
    const t = readTarget(snap, 5)!;
    expect(t.energy).toBe(Energy.Lightning);
    const item = ringItems(t).find((i) => i.id === 'energy')!;
    expect(item.value).toBe('BLT');
    const call = stepIntent(t, 'energy', 1)!;
    expect(call).toEqual([Intent.setEnergy, 5, Energy.Acid]);
    applyLocal(t, call);
    expect(t.energy).toBe(Energy.Acid);
    expect(stepIntent(t, 'energy', 1)).toEqual([Intent.setEnergy, 5, Energy.Plasma]);
    const m = readTarget(snap, 6)!;
    expect(ringItems(m).some((i) => i.id === 'energy')).toBe(false);
  });
});
