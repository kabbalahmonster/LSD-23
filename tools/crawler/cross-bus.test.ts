/**
 * The Cross-Bus and Void capture through the real path: Sim → Governor → ring → host → chip.
 * Chip privates are read only to see what the chip did with what arrived.
 */
import { describe, it, expect } from 'vitest';
import { Harness, standardScript, ScriptBuilder } from './harness';
import { Op } from '../../src/core/protocol';
import { SocketOp } from '../../src/audio/ids';
import { SoundChipId as S, VideoChipId as V } from '../../src/core/types';
import { CROSS_TEXT_BASE, crossBusFor, VIDEO_MEMORY } from '../../src/data/cross-bus';
import { DAC_BASE, DAC_PAGE } from '../../src/memory/map';

type Priv = Record<string, Int32Array & Uint8Array & Int16Array & Int8Array & number>;
const priv = (c: unknown) => c as Priv;

const play = (slot: number, each: (h: Harness) => void, bars = 3, hooks: { beat: number; fn: (h: Harness) => void }[] = []) => {
  const h = new Harness({ slot, chip: S.Halcyon, pinChip: false, log: true });
  const host = h.renderer.host;
  const q = host.processQuantum.bind(host);
  host.processQuantum = (l: Float32Array, r: Float32Array, n: number) => {
    q(l, r, n);
    each(h);
  };
  const b = new ScriptBuilder();
  b.tap(0, 0.1, 0.05);
  b.pulsar(0.25, 0, 0);
  b.mass(0.5, 0.3, 0.1, 0.05);
  b.mass(1, -0.3, -0.2, 0.12);
  b.tap(2, 0.2, 0.2);
  b.tap(3, -0.2, 0.2);
  return { h, r: h.run(b.build(), bars, 0, hooks) };
};
const links = (log: number[][]) => log.filter((e) => e[0] === SocketOp.crossBus);

describe('Cross-Bus: reading video memory', () => {
  for (const [slot, video] of [[19, V.Glyph], [23, V.Nebula]] as const) {
    it(`Dust, seated with video chip ${video}: the op arrives, and grains read that region and no further`, () => {
      const [start, end] = VIDEO_MEMORY[video]!;
      let inside = 0;
      let over = 0;
      const { h, r } = play(slot, (x) => {
        const c = priv(x.renderer.host.chip);
        if (!c.gOn) return;
        for (let u = 0; u < 23; u++) {
          if (!c.gOn[u] || c.gIsHist[u] || c.gLerp[u] !== 0) continue;
          if (c.gBase[u] >= start && c.gBase[u] < end) {
            inside++;
            if (c.gBase[u] + c.gSpan[u] > end) over++;
          }
        }
      }, 6);
      expect(r.exceptions).toEqual([]);
      const last = links(r.log).at(-1)!;
      expect(last.slice(3, 6)).toEqual([0, start, end]);
      const chip = priv(h.renderer.host.chip);
      expect(chip.desc as unknown as { id: number }).toMatchObject({ id: S.Dust });
      expect(chip.cbStart).toBe(start);
      expect(inside).toBeGreaterThan(0);
      expect(over).toBe(0);
    }, 120000);
  }

  it('there is something to read: most of each region is not flat, on Glyph and on Nebula', () => {
    const h = new Harness({ slot: 19, chip: S.Halcyon, pinChip: false, log: false });
    const mem = h.renderer.wm.mem;
    for (const video of [V.Glyph, V.Nebula]) {
      const [start, end] = VIDEO_MEMORY[video]!;
      let live = 0;
      let all = 0;
      for (let a = start; a + 256 <= end; a += 16) {
        let lo = 255;
        let hi = 0;
        for (let i = 0; i < 16; i++) {
          const b = mem[a + i * 16];
          lo = Math.min(lo, b);
          hi = Math.max(hi, b);
        }
        all++;
        if (hi - lo >= 4) live++;
      }
      expect(live / all, `video ${video}`).toBeGreaterThan(0.5);
    }
  });

  it('Mnemosyne, seated with Glyph: the op arrives and heads read the region; a new video chip moves it', () => {
    const [start, end] = VIDEO_MEMORY[V.Glyph]!;
    let reads = 0;
    let mnemosyne: unknown = null;
    const { r } = play(14, (x) => {
      const c = priv(x.renderer.host.chip);
      if (c.desc && (c.desc as unknown as { id: number }).id === S.Mnemosyne && c.vCb) {
        mnemosyne = c;
        for (let v = 0; v < 64; v++) if (c.vOn[v] && c.vCb[v] >= 0) reads++;
      }
    }, 8, [
      { beat: 20, fn: (x) => x.gov.restoreChips([{ id: S.Mnemosyne, pinned: true }], { id: V.Nebula, pinned: true }, 23, x.renderer.host.frame) },
    ]);
    expect(r.exceptions).toEqual([]);
    const ops = links(r.log);
    expect(ops.some((e) => e[4] === start && e[5] === end)).toBe(true);
    const [ns, ne] = VIDEO_MEMORY[V.Nebula]!;
    expect(ops.at(-1)!.slice(3, 6)).toEqual([0, ns, ne]);
    expect(reads).toBeGreaterThan(0);
    expect(priv(mnemosyne).cbStart).toBe(ns);
  }, 120000);

  it('it stops when the pairing goes: Psalm writes only while Glyph is seated, and a chip with no link is told so', () => {
    const seat = (x: Harness, video: number) => x.gov.restoreChips([{ id: S.Psalm, pinned: true }], { id: video, pinned: true }, 23, x.renderer.host.frame);
    const head = (x: Harness) => x.renderer.wm.mem[CROSS_TEXT_BASE];
    const seen: number[] = [];
    const { h } = play(11, () => undefined, 10, [
      { beat: 2, fn: (x) => seen.push(head(x)) },
      { beat: 3, fn: (x) => seat(x, V.Glyph) },
      { beat: 18, fn: (x) => (seen.push(head(x)), seat(x, V.Nebula)) },
      { beat: 20, fn: (x) => seen.push(head(x)) },
    ]);
    expect(seen[0]).toBe(0);
    expect(seen[1]).toBeGreaterThan(0);
    expect(head(h)).toBe(seen[2]);
    const m = play(14, () => undefined, 4, [
      { beat: 6, fn: (x) => x.gov.restoreChips([{ id: S.Halcyon, pinned: true }], { id: V.Glyph, pinned: true }, 23, x.renderer.host.frame) },
    ]);
    expect(links(m.r.log).at(-1)![4]).toBe(-1);
  }, 180000);

  it('Mnemosyne and Dust read any video chip by the table; Halcyon has no link', () => {
    expect(crossBusFor(S.Mnemosyne, V.Glyph)).not.toBeNull();
    expect(crossBusFor(S.Dust, V.Nebula)).not.toBeNull();
    expect(crossBusFor(S.Halcyon, V.Glyph)).toBeNull();
  });
});

describe('Void capture with two sockets, from a real swallow', () => {
  /** Every capture and playback each socket's chip actually took, from a run with a Void that swallows a Mass. */
  const swallowed = (a: number, b: number, split = 12) => {
    const h = new Harness({ slot: 5, chip: a, chipB: b, split, log: true });
    const took = { capA: 0, capB: 0, playA: 0, playB: 0 };
    const spy = (c: unknown, cap: 'capA' | 'capB', pl: 'playA' | 'playB') => {
      const x = c as { captureInto(p: number, n: number, r: number): void; playDac(i: number, p: number, n: number, rate: number, l: number): void };
      const ci = x.captureInto.bind(x);
      const pd = x.playDac.bind(x);
      x.captureInto = (p, n, r) => {
        took[cap]++;
        ci(p, n, r);
      };
      x.playDac = (i, p, n, rate, l) => {
        took[pl]++;
        pd(i, p, n, rate, l);
      };
    };
    const hook = (x: Harness) => {
      spy(x.renderer.host.chip, 'capA', 'playA');
      spy(x.renderer.host.chipB, 'capB', 'playB');
    };
    const r = h.run(standardScript(12), 12, 0, [{ beat: 1, fn: hook }]);
    return { h, r, took, captures: r.log.filter((e) => e[0] === Op.captureVoid), plays: r.log.filter((e) => e[0] === Op.playDac) };
  };

  it('Halcyon in A, Mnemosyne in B: B takes the capture and the rim memory, and its kit pages are safe', () => {
    const { r, took, captures, plays } = swallowed(S.Halcyon, S.Mnemosyne);
    expect(r.exceptions).toEqual([]);
    expect(r.conservationFailures).toBe(0);
    expect(captures.length).toBeGreaterThan(0);
    expect(took.capB).toBe(captures.length);
    expect(took.capA).toBe(0);
    expect(plays.length, 'rim memory played').toBeGreaterThan(0);
    expect(took.playB).toBe(plays.length);
    expect(took.playA).toBe(0);
  }, 180000);

  it('Mnemosyne in A, Halcyon in B: A takes both', () => {
    const { took, captures, plays } = swallowed(S.Mnemosyne, S.Halcyon);
    expect(captures.length).toBeGreaterThan(0);
    expect(took.capA).toBe(captures.length);
    expect(took.capB).toBe(0);
    expect(took.playA).toBe(plays.length);
    expect(took.playB).toBe(0);
  }, 180000);

  it('two chips that keep no pages of their own: the first socket captures, into the pages the Void names', () => {
    const { h, r, took, captures } = swallowed(S.Halcyon, S.Sparrow);
    expect(captures.length).toBeGreaterThan(0);
    expect(r.conservationFailures).toBe(0);
    expect(took.capA).toBe(captures.length);
    const page = captures[0][4] | 0;
    let lit = 0;
    for (let i = 0; i < DAC_PAGE; i++) if (h.renderer.wm.mem[DAC_BASE + page * DAC_PAGE + i] !== 0) lit++;
    expect(lit).toBeGreaterThan(0);
  }, 180000);
});
