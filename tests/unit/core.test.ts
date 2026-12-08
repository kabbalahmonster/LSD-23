import { describe, it, expect } from 'vitest';
import { Transport } from '../../src/core/transport';
import { ringSpacing, lightSpeed, worldSize, degreeFromY, stereoWidth } from '../../src/core/units';
import { SpscRing, TripleBuffer } from '../../src/core/channels';
import { WorkingMemory } from '../../src/memory/working-memory';
import { installLawDefaults, readLaws, newLaws } from '../../src/memory/tables';

describe('space and time', () => {
  it('a pulse from centre reaches the nearest edge in one bar on any screen', () => {
    for (const [w, h] of [[390, 844], [844, 390], [1920, 1080], [3440, 1440], [800, 800]]) {
      const ws = worldSize(w, h);
      for (const bpm of [40, 124, 190]) {
        const v = lightSpeed(bpm, 4);
        const barS = (60 / bpm) * 4;
        expect((Math.min(ws.w, ws.h) / 2) / v).toBeCloseTo(barS, 9);
      }
    }
  });
  it('ring spacing is 0.125 su in 4/4 and follows the Time law', () => {
    expect(ringSpacing(4)).toBe(0.125);
    expect(ringSpacing(4, 2)).toBe(0.25);
  });
  it('degree and stereo width mapping', () => {
    expect(degreeFromY(0)).toBe(0);
    expect(degreeFromY(0.26)).toBe(3);
    expect(degreeFromY(-0.14)).toBe(-1);
    expect(stereoWidth(0.5)).toBe(0.6);
    expect(stereoWidth(1.4)).toBeCloseTo(0.8);
    expect(stereoWidth(2.4)).toBe(1);
  });
});

describe('transport', () => {
  it('grid with and without swing', () => {
    const t = new Transport(48000, 120);
    t.start(1000);
    const spb = t.samplesPerBeat;
    expect(t.nextGrid(1000)).toBe(1000);
    expect(t.nextGrid(1001)).toBeCloseTo(1000 + spb / 4);
    t.swing = 66;
    expect(t.nextGrid(1001)).toBeCloseTo(1000 + spb * 0.5 * 0.66);
    expect(t.nextDownbeat(1000)).toBeCloseTo(1000 + spb * 4);
    expect(t.nextDownbeat(1000, true)).toBe(1000);
  });
  it('tempo changes land on the next bar line', () => {
    const t = new Transport(48000, 120);
    t.start(0);
    t.setTempoAtNextBar(60, 10);
    const bar = t.samplesPerBar;
    t.update(bar - 1);
    expect(t.bpm).toBe(120);
    t.update(bar + 1);
    expect(t.bpm).toBe(60);
    expect(t.beatAt(bar)).toBeCloseTo(4);
    expect(t.beatAt(bar + 48000)).toBeCloseTo(5);
  });
});

describe('channels', () => {
  for (const shared of [true, false]) {
    it(`ring round-trip (shared=${shared})`, () => {
      const r = new SpscRing(8, 4, shared);
      for (let i = 0; i < 8; i++) expect(r.push([i, i * 2, 0, 0])).toBe(true);
      expect(r.push([9, 9, 9, 9])).toBe(false);
      for (let i = 0; i < 8; i++) {
        const o = r.peek();
        expect(r.data[o]).toBe(i);
        r.release();
      }
      expect(r.peek()).toBe(-1);
    });
    it(`triple buffer latest wins (shared=${shared})`, () => {
      const tb = new TripleBuffer(4, shared);
      tb.writeFrame()[0] = 1;
      tb.publish();
      tb.writeFrame()[0] = 2;
      tb.publish();
      expect(tb.read()[0]).toBe(2);
      expect(tb.fresh).toBe(true);
      tb.read();
      expect(tb.fresh).toBe(false);
    });
  }
  it('fallback ring transports via drain/ingest', () => {
    const a = new SpscRing(16, 2, false);
    const b = new SpscRing(16, 2, false);
    a.push([1, 2]);
    a.push([3, 4]);
    b.ingest(a.drainOutgoing()!);
    expect(b.size()).toBe(2);
    expect(a.drainOutgoing()).toBeNull();
  });
});

describe('working memory', () => {
  it('healing restores the clean image exactly, including legit changes', () => {
    const wm = WorkingMemory.create([installLawDefaults], false);
    wm.writeLegit(0x1004, 200); // player viscosity
    for (let i = 0; i < 500; i++) wm.writeDamage(0x1000 + ((i * 37) % 0x1000), (i * 91) & 255);
    let guard = 0;
    while (wm.countDamage() > 0 && guard++ < 10000) wm.heal(23);
    expect(wm.countDamage()).toBe(0);
    expect(wm.mem[0x1004]).toBe(200);
  });
  it('every law byte decodes to a safe value', () => {
    const wm = WorkingMemory.create([installLawDefaults], false);
    const out = newLaws();
    for (let b = 0; b < 256; b++) {
      wm.mem.fill(b, 0x1000, 0x1020);
      readLaws(wm.mem, out);
      for (const v of Object.values(out)) expect(Number.isFinite(Number(v))).toBe(true);
    }
  });
  it('poked bytes are skipped by healing', () => {
    const wm = WorkingMemory.create([], false);
    wm.writeDamage(0x4001, 9);
    wm.markPoked(0x4001);
    for (let i = 0; i < 4000; i++) wm.heal(23);
    expect(wm.mem[0x4001]).toBe(9);
    wm.clearPoked(0x4000, 0x4100);
    for (let i = 0; i < 4000; i++) wm.heal(23);
    expect(wm.mem[0x4001]).toBe(0);
  });
});
