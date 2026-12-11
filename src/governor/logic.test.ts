import { describe, it, expect } from 'vitest';
import { STYLE_A, STYLE_B } from '../memory/map';
import { L } from '../memory/tables';
import { Gravity } from '../core/types';
import { STYLES, styleBySlug } from '../data/styles';
import { blendLaws, blendMusic, thresholdSide, thresholdTaboos } from './threshold';
import { DiceScope, DICE, rollDice } from './dice';
import { FlightPlanPlayer, flightPlanAt, validateFlightPlan } from './flight-plan';
import { applyLoadPlan, noPins, planDimensionLoad } from './load';
import { decodeStyle, encodeStyle, readMusic, styleMusic, G, encBpm } from './tables';
import { Rng } from './rng';
import { Taboo, tabooMask } from './vocab';

const rec = (slug: string, base = STYLE_A) => {
  const mem = new Uint8Array(0x10000);
  encodeStyle(styleBySlug(slug)!, base, (a, b) => (mem[a] = b));
  return decodeStyle(mem, base);
};

describe('Threshold', () => {
  const fw = rec('footwork');
  const bb = rec('boom-bap');
  it('numbers interpolate', () => {
    expect(blendMusic(fw, bb, 0).bpm).toBe(160);
    expect(blendMusic(fw, bb, 0.5).bpm).toBe(120);
    expect(blendMusic(fw, bb, 1).bpm).toBe(80);
    expect(blendMusic(fw, bb, 0.5).swing).toBe(55);
    expect(blendLaws(fw, bb, 0.5).viscosity).toBeCloseTo(0.225, 2);
  });
  it('choices flip at 0.5', () => {
    expect(thresholdSide(0.49)).toBe(0);
    expect(thresholdSide(0.5)).toBe(1);
    expect(blendMusic(fw, bb, 0.49).scale).toBe(fw.scale);
    expect(blendMusic(fw, bb, 0.5).scale).toBe(bb.scale);
    expect(blendMusic(fw, bb, 0.7).pattern).toEqual(bb.pattern);
    expect(blendLaws(fw, bb, 0.6).edges).toBe(bb.laws.edges);
    // the side in force (set on bar lines) wins over t
    expect(blendMusic(fw, bb, 0.7, 0).scale).toBe(fw.scale);
  });
  it('Taboos are off between 0.4 and 0.6', () => {
    expect(thresholdTaboos(fw, bb, 0.3)).toBe(fw.taboos);
    expect(thresholdTaboos(fw, bb, 0.41)).toBe(0);
    expect(thresholdTaboos(fw, bb, 0.59)).toBe(0);
    expect(thresholdTaboos(fw, bb, 0.6)).toBe(bb.taboos);
    expect(bb.taboos).toBe(tabooMask(['requireSwing']));
  });
});

describe('the Dice', () => {
  const ctx = { music: styleMusic(STYLES[4]), kit: 0, chips: STYLES[4].chips };
  it('never touches the Leash, in any scope', () => {
    const r = new Rng(1);
    for (let i = 0; i < 200; i++) {
      const roll = rollDice(i % 5, r.fn(), ctx);
      expect(roll.macros && 'leash' in roll.macros).toBeFalsy();
      expect(JSON.stringify(roll)).not.toMatch(/leash/i);
    }
  });
  it('rolls from safe ranges', () => {
    const r = new Rng(2);
    for (let i = 0; i < 300; i++) {
      const s = rollDice(DiceScope.Scale, r.fn(), ctx).music!;
      expect(DICE.scales).toContain(s.scale);
      expect(s.key).toBeGreaterThanOrEqual(0);
      expect(s.key).toBeLessThan(12);
      const l = rollDice(DiceScope.Laws, r.fn(), ctx).laws!;
      expect(l.gravity).not.toBe(Gravity.Tilt);
      expect(l.viscosity!).toBeLessThanOrEqual(0.6);
      expect(l.reflections!).toBeLessThanOrEqual(4);
      expect(l.elasticity!).toBeGreaterThanOrEqual(0.3);
      const k = rollDice(DiceScope.Kit, r.fn(), ctx).kit!;
      expect(k).not.toBe(0);
      expect(k).toBeLessThan(3);
    }
  });
  it('rolling all starts from a random Dimension, respecting its swing Taboos', () => {
    const r = new Rng(3);
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) {
      const roll = rollDice(DiceScope.All, r.fn(), ctx);
      seen.add(roll.baseStyleId!);
      const base = STYLES[roll.baseStyleId!];
      expect(Math.abs(roll.music!.bpm! - base.bpm)).toBeLessThanOrEqual(Math.ceil(base.bpm * DICE.bpmJitter));
      if (base.taboos.includes('forbidSwing')) expect(roll.music!.swing).toBe(50);
    }
    expect(seen.size).toBeGreaterThan(15);
  });
  it('chip scope picks among available chips only (Halcyon + Nebula today)', () => {
    const roll = rollDice(DiceScope.Chip, new Rng(4).fn(), ctx);
    expect(roll.chips).toEqual({ soundA: 0, soundB: -1, video: 0, splitA: 23 });
    const all = rollDice(DiceScope.Chip, new Rng(4).fn(), { ...ctx, avail: () => true });
    expect(all.chips!.soundA).not.toBe(0);
  });
  it('chip scope keeps the Bay’s shape: one chip stays one, a Daughterboard gets a new B and keeps its split', () => {
    const avail = () => true;
    const r = new Rng(9);
    for (let i = 0; i < 200; i++) {
      const one = rollDice(DiceScope.Chip, r.fn(), { ...ctx, avail, chips: { soundA: 0, soundB: -1, video: 0, splitA: 23 } }).chips!;
      expect(one.soundB).toBe(-1);
      expect(one.soundA).not.toBe(0);
      const cur = { soundA: 0, soundB: 1, video: 0, splitA: 16 };
      const two = rollDice(DiceScope.Chip, r.fn(), { ...ctx, avail, chips: cur }).chips!;
      expect(two.soundB).toBeGreaterThanOrEqual(0); // never emptied
      expect(two.soundB).not.toBe(two.soundA);
      expect(two.soundA).not.toBe(0);
      expect(two.soundB).not.toBe(1);
      expect(two.splitA).toBe(16);
    }
  });
  it('chip scope keeps clear of pinned sockets, and never asks for one chip in both', () => {
    const avail = () => true;
    const r = new Rng(11);
    const cur = { soundA: 2, soundB: 5, video: 3, splitA: 9 };
    for (let i = 0; i < 200; i++) {
      const pinA = rollDice(DiceScope.Chip, r.fn(), { ...ctx, avail, chips: cur, pinned: 1 }).chips!;
      expect(pinA.soundA).toBe(2);
      expect([2, 5]).not.toContain(pinA.soundB);
      const pinB = rollDice(DiceScope.Chip, r.fn(), { ...ctx, avail, chips: cur, pinned: 2 }).chips!;
      expect(pinB.soundB).toBe(5);
      expect([2, 5]).not.toContain(pinB.soundA);
      expect(pinB.splitA).toBe(9);
      const pinV = rollDice(DiceScope.Chip, r.fn(), { ...ctx, avail, chips: cur, pinned: 4 }).chips!;
      expect(pinV.video).toBe(3);
    }
    // Only two sound chips built: a Daughterboard swaps them rather than lose one.
    const two = (k: 'sound' | 'video', id: number) => id <= 1 || k === 'video';
    const roll = rollDice(DiceScope.Chip, new Rng(3).fn(), { ...ctx, avail: two, chips: { soundA: 0, soundB: 1, video: 0, splitA: 16 } }).chips!;
    expect(roll).toMatchObject({ soundA: 1, soundB: 0, splitA: 16 });
  });
  it('is repeatable from a seed', () => {
    expect(rollDice(0, new Rng(23).fn(), ctx)).toEqual(rollDice(0, new Rng(23).fn(), ctx));
  });
});

describe('Flight Plan', () => {
  const plan = { steps: [{ slot: 5, bars: 2 }, { slot: 12, bars: 1 }], loop: false };
  it('loads each step on its first bar line, once', () => {
    const p = new FlightPlanPlayer(plan);
    expect([p.onBar(), p.onBar(), p.onBar(), p.onBar(), p.onBar()]).toEqual([5, -1, 12, -1, -1]);
    expect(p.done).toBe(true);
  });
  it('loops', () => {
    const p = new FlightPlanPlayer({ ...plan, loop: true });
    expect(Array.from({ length: 7 }, () => p.onBar())).toEqual([5, -1, 12, 5, -1, 12, 5]);
  });
  it('positions and validation', () => {
    expect(flightPlanAt(plan, 1)).toMatchObject({ index: 0, slot: 5, barInStep: 1, done: false });
    expect(flightPlanAt(plan, 3).done).toBe(true);
    expect(validateFlightPlan({ steps: [{ slot: 99, bars: -3 }], loop: false }).steps[0]).toEqual({ slot: 23, bars: 1 });
    expect(new FlightPlanPlayer({ steps: [], loop: true }).onBar()).toBe(-1);
  });
});

describe('Loading a Dimension (plan)', () => {
  it('laws, macros and chips go to defaults unless pinned; matter is not touched', () => {
    const p = planDimensionLoad(12, noPins(), true);
    expect(p.style.slug).toBe('dubstep');
    expect(p.laws).toMatchObject({ viscosity: 0.6, reflections: 2 });
    expect(p.macros).toMatchObject({ leash: 0.3 });
    expect(p.chips!.soundA).toBe(0); // Marrow unbuilt → Halcyon
    expect(p.requestAnchor).toBe(false);
    const pinned = planDimensionLoad(12, { laws: true, macros: true, chips: true }, true);
    expect([pinned.laws, pinned.macros, pinned.chips]).toEqual([null, null, null]);
  });
  it('requests an anchor Pulsar only when the pattern has steps and no Pulsar exists', () => {
    expect(planDimensionLoad(5, noPins(), false).requestAnchor).toBe(true);
    expect(planDimensionLoad(23, noPins(), false).requestAnchor).toBe(false); // Ambient: empty pattern
  });
  it('applies as bytes: Style A, live music, laws and macros', () => {
    const mem = new Uint8Array(0x10000);
    applyLoadPlan(planDimensionLoad(20, noPins(), true), (a, b) => (mem[a] = b));
    expect(decodeStyle(mem, STYLE_A).id).toBe(19);
    expect(readMusic(mem).bpm).toBe(85);
    expect(mem[L.reflections]).toBe(6);
    expect((readMusic(mem).taboos >> Taboo.noBusyMix) & 1).toBe(1);
    expect(mem[G.bpm]).toBe(encBpm(85));
    expect(decodeStyle(mem, STYLE_B).id).toBe(0); // B untouched
  });
});
