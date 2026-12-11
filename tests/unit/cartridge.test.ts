import { describe, it, expect } from 'vitest';
import { Intent } from '../../src/core/protocol';
import { capGhostIntents, MAX_GHOST_INTENTS } from '../../src/storage/cartridge';
import { validateCartridge, parseCartridge, serializeCartridge, encodeShareFragment, decodeShareFragment, CartridgeError, catalogueNumber } from '../../src/storage/cartridge';

const base = () => validateCartridge({ format: 1 });

describe('cartridges', () => {
  it('round trip through JSON and share links', async () => {
    const c = base();
    c.matter.push({ kind: 4, nx: 0.1, ny: -0.2, anchor: -1, dist: 0, angle: 0, radius: 0.025, rate: 0, trim: 0, nx2: 0, ny2: 0, tension: 0.5, flags: 0, patch: -1 });
    c.label.title = 'Hello';
    expect(parseCartridge(serializeCartridge(c))).toEqual(c);
    const frag = await encodeShareFragment(c);
    expect(frag).not.toBeNull();
    expect(await decodeShareFragment('#' + frag)).toEqual(c);
  });
  it('rejects non-cartridges and newer formats', () => {
    for (const bad of [null, 1, 'x', [], {}, { format: 'a' }, { format: 0 }, { format: 99 }]) expect(() => validateCartridge(bad)).toThrow(CartridgeError);
    expect(() => parseCartridge('{nope')).toThrow(CartridgeError);
  });
  it('rejects oversized data', () => {
    expect(() => parseCartridge('{"format":1,"x":"' + 'a'.repeat(70000) + '"}')).toThrow(/too large/);
    expect(() => validateCartridge({ format: 1, ghosts: [{ intents: new Array(4097 * 15).fill(0) }] })).toThrow(/too long/);
  });
  it('clamps numbers and strips markup-ish control chars, never stores safety', () => {
    const c = validateCartridge({ format: 1, macros: { leash: 9, crunch: -3, heat: NaN }, tempo: { bpm: 1e9 }, label: { title: 'a\u0000<b> ' }, safeLight: false, settings: { safeLight: false } });
    expect(c.macros.leash).toBe(1);
    expect(c.macros.crunch).toBe(0);
    expect(c.macros.heat).toBe(0.5);
    expect(c.tempo.bpm).toBe(330); // the top of the speed-of-light range (governor/tables BPM_MAX)
    expect(c.label.title).toBe('a<b>');
    expect('safeLight' in c).toBe(false);
    expect('settings' in c).toBe(false);
  });
  it('drops non-persistent matter and broken anchors; patch edits only in patch memory', () => {
    const c = validateCartridge({ format: 1, matter: [{ kind: 0 }, { kind: 2, anchor: 5 }, { kind: 4 }], patchEdits: [[0x1000, 1], [0x2100, 300], [0xffff, 3]] });
    expect(c.matter.map((m) => m.kind)).toEqual([2, 4]);
    expect(c.matter[0].anchor).toBe(-1);
    expect(c.patchEdits).toEqual([[0x2100, 255]]);
  });
  it('fuzz: random JSON never crashes the validator', () => {
    let s = 23;
    const r = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
    const rv = (d: number): unknown => {
      const t = r();
      if (d > 3 || t < 0.3) return [r() * 1e6 - 5e5, 'x', true, null, NaN][Math.floor(r() * 5)];
      if (t < 0.6) return Array.from({ length: Math.floor(r() * 6) }, () => rv(d + 1));
      const o: Record<string, unknown> = {};
      for (const k of ['format', 'chips', 'matter', 'ghosts', 'macros', 'laws', 'label', 'flightPlan', 'patchEdits', 'zz']) if (r() < 0.5) o[k] = rv(d + 1);
      return o;
    };
    for (let i = 0; i < 3000; i++) {
      const v = rv(0);
      if (v && typeof v === 'object' && !Array.isArray(v) && r() < 0.5) (v as Record<string, unknown>).format = 1;
      try { validateCartridge(v); } catch (e) { expect(e).toBeInstanceOf(CartridgeError); }
    }
  });
  it('catalogue numbers are stable per seed', () => {
    expect(catalogueNumber(23)).toBe(catalogueNumber(23));
    expect(catalogueNumber(23)).toMatch(/^LSD-\d{4}-[A-W]23$/);
  });
});

describe('Ghost length limit', () => {
  const rec = (beat: number, code: number) => [beat, code, ...new Array(13).fill(0)];
  const count = (flat: number[]) => flat.length / 15;
  it('leaves a Ghost within the limit alone', () => {
    const flat = Array.from({ length: 100 }, (_, i) => rec(i, Intent.createPulse)).flat();
    expect(capGhostIntents(flat)).toEqual(flat);
  });
  it('thins what a Ghost can lose, evenly, and keeps begins and ends', () => {
    const list: number[][] = [rec(0, Intent.beginMass)];
    for (let i = 0; i < 2000; i++) list.push(rec(0.001 * i, Intent.createPulse));
    list.push(rec(3, Intent.releaseMass));
    const out = capGhostIntents(list.flat());
    expect(count(out)).toBe(MAX_GHOST_INTENTS);
    expect(out[1]).toBe(Intent.beginMass);
    expect(out[(count(out) - 1) * 15 + 1]).toBe(Intent.releaseMass);
    const beats = Array.from({ length: count(out) - 2 }, (_, i) => out[(i + 1) * 15]);
    expect(Math.max(...beats)).toBeGreaterThan(1.9); // spread over the whole Ghost, not just its start
  });
  it('an older Cartridge with a longer Ghost still loads, fitted to the limit', () => {
    const intents = Array.from({ length: 650 }, (_, i) => rec(i / 100, Intent.createSparks)).flat();
    const c = validateCartridge({ format: 1, ghosts: [{ lengthBars: 4, intents }] });
    expect(count(c.ghosts[0].intents)).toBe(MAX_GHOST_INTENTS);
  });
});
