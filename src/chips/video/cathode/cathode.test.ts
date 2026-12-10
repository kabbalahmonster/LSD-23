import { describe, it, expect } from 'vitest';
import { SH, OE } from '../../../core/protocol';
import { Kind, VideoChipId } from '../../../core/types';
import { MEM_SIZE, HDR } from '../../../memory/map';
import { FlashAnalyser } from '../../../safety/flash-analyser';
import { FrameRig, setWorld, setVoices, SR } from '../frame-rig';
import { createVideoChip, hasVideoChip } from '../registry';
import { STYLE_PALETTES } from '../palette';
import { CathodeBeam, BEAM_SCREENS, waveform } from './beam';
import { CathodeRef } from './ref';
import { CATHODE_ROM_BASE, CATHODE_ROM_BYTES, CR, VECTOR_ROM_USED, installCathodeRom, VectorRom, SH_, glyphOf, FONT_CHARS, MAX_POINTS } from './rom';
import { phosphorColours, P_AMBER, P_GREEN, P_WHITE } from './phosphor';
import { CATHODE_DESCRIPTOR } from './index';

/** Emitted segments of a beam as [ax, ay, bx, by] (su). */
function segs(b: CathodeBeam): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < b.ne; k++) out.push([b.emit[k * 8], b.emit[k * 8 + 1], b.emit[k * 8 + 2], b.emit[k * 8 + 3], b.emit[k * 8 + 4]]);
  return out;
}
const len = (s: number[]) => Math.hypot(s[2] - s[0], s[3] - s[1]);
const near = (b: CathodeBeam, x: number, y: number, r: number) => segs(b).filter((s) => Math.hypot(s[0] - x, s[1] - y) < r || Math.hypot(s[2] - x, s[3] - y) < r).length;

function romMem(scope = 0, phosphor = 0): Uint8Array {
  const mem = new Uint8Array(MEM_SIZE);
  installCathodeRom(mem);
  mem[CATHODE_ROM_BASE + CR.scope] = scope;
  mem[CATHODE_ROM_BASE + CR.phosphor] = phosphor;
  return mem;
}

describe('Cathode: vector beam (17 §Cathode)', () => {
  it('is registered, with its 23 and the five report mappings filled in', () => {
    expect(hasVideoChip(VideoChipId.Cathode)).toBe(true);
    expect(createVideoChip(VideoChipId.Cathode).descriptor.key).toBe('cathode');
    const d = CATHODE_DESCRIPTOR;
    expect(d.units).toBe(23);
    for (const k of ['pitch', 'loudness', 'harshness', 'kick', 'overBudget'] as const) expect(d.reportMap[k].length).toBeGreaterThan(5);
    expect(d.tables[0]).toMatchObject({ start: 0x8800, end: 0x9000 });
  });

  it('its vector ROM fits its 2 KB, holds the font for every boot line, and decodes any bytes safely', () => {
    expect(VECTOR_ROM_USED).toBeLessThanOrEqual(CATHODE_ROM_BYTES);
    for (const ch of 'LSD-23 MODEL 23 CATHODE VB23 REV.1 VECTOR ROM $8800 OK ?? BEAM SCREENS WARMING THE TUBE'.replace(/ /g, '')) expect(glyphOf(ch), ch).toBeGreaterThan(0);
    const rom = new VectorRom();
    rom.read(null);
    for (let s = 0; s < 16 + FONT_CHARS.length; s++) {
      let n = 0;
      rom.shape(s, () => n++);
      if (s <= SH_.chevron || s >= 16) expect(n, `shape ${s}`).toBeGreaterThan(1);
    }
    const junk = new Uint8Array(MEM_SIZE);
    for (let i = 0; i < junk.length; i++) junk[i] = (i * 197 + 11) & 255;
    rom.read(junk);
    expect(rom.damaged).toBe(true);
    for (let s = 0; s < 64; s++) {
      let n = 0;
      rom.shape(s, (x, y) => {
        n++;
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      });
      expect(n).toBeLessThanOrEqual(MAX_POINTS);
    }
    expect(rom.phosphor).toBeLessThan(5);
    expect(rom.scope).toBeLessThan(3);
  });

  it('never strikes more than 23 screen-lengths of beam per frame; past that the refresh falls', () => {
    const rig = new FrameRig({ crowd: 40 }, 6.2);
    const b = new CathodeBeam();
    let over = 0;
    for (let k = 0; k < 40; k++) {
      b.build(rig.next());
      const drawn = segs(b).reduce((a, s) => a + len(s), 0) / b.Lscr;
      expect(drawn).toBeLessThanOrEqual(BEAM_SCREENS + 1e-3);
      expect(b.stats.drawn).toBeLessThanOrEqual(BEAM_SCREENS + 1e-6);
      if (b.stats.needed > BEAM_SCREENS) over++;
    }
    expect(over).toBeGreaterThan(30);
    expect(b.stats.refresh).toBeLessThan(1);
    const chip = createVideoChip(VideoChipId.Cathode) as unknown as { beam: CathodeBeam; stats(): { unitsUsed: number; sharing: number; refreshHz: number } };
    chip.beam.build(rig.next());
    expect(chip.stats().unitsUsed).toBe(23);
    expect(chip.stats().sharing).toBeGreaterThan(0);
    expect(chip.stats().refreshHz).toBeLessThan(60);
  });

  it('a small scene is drawn whole every frame, and burns brighter than a crowded one ("faster lines are dimmer")', () => {
    const rig = new FrameRig();
    const small = new CathodeBeam();
    const objs = [
      { id: 1, kind: Kind.Mass, x: -0.3, y: 0, r: 0.05 },
      { id: 2, kind: Kind.Mass, x: 0.3, y: 0.1, r: 0.04 },
    ];
    for (let k = 0; k < 5; k++) small.build(setWorld(rig.next(), objs));
    expect(small.stats.refresh).toBe(1);
    expect(small.stats.needed).toBeLessThan(2);
    const busy = new CathodeBeam();
    const r2 = new FrameRig({ crowd: 40 }, 6.2);
    for (let k = 0; k < 5; k++) busy.build(r2.next());
    expect(small.stats.dwell).toBeGreaterThan(busy.stats.dwell);
  });

  it('over budget, the rolling refresh still reaches every part of the picture within a few frames', () => {
    const rig = new FrameRig();
    const b = new CathodeBeam();
    // 60 big rings: more beam than a frame has, so each frame draws only part of them.
    const objs = Array.from({ length: 60 }, (_, i) => ({ id: 10 + i, kind: Kind.Mass, x: -0.7 + (i % 10) * 0.15, y: -0.4 + Math.floor(i / 10) * 0.16, r: 0.09 }));
    const seen = new Array(60).fill(0);
    for (let k = 0; k < 12; k++) {
      b.build(setWorld(rig.next(), objs));
      objs.forEach((o, i) => {
        if (near(b, o.x + o.r, o.y, 0.012) > 0) seen[i]++;
      });
    }
    expect(b.stats.needed).toBeGreaterThan(BEAM_SCREENS);
    for (let i = 0; i < 60; i++) expect(seen[i], `object ${i}`).toBeGreaterThan(0);
    expect(Math.min(...seen)).toBeLessThan(12);
  });

  it('the finger is always drawn, first, even when the beam is over budget (rule 2)', () => {
    const rig = new FrameRig({ crowd: 40 }, 6.2);
    const b = new CathodeBeam();
    for (let k = 0; k < 10; k++) {
      const f = rig.next();
      f.touches.count = 1;
      f.touches.data.fill(0);
      f.touches.data[4] = 3;
      f.touches.data[5] = 0.2;
      f.touches.data[6] = -0.25;
      b.build(f);
      expect(near(b, 0.2, -0.25, 0.04)).toBeGreaterThanOrEqual(4);
    }
  });

  it('the void is pure black at rest: nothing drawn, and the phosphor fades all the way to zero', () => {
    const rig = new FrameRig({}, 6.2);
    const b = new CathodeBeam();
    const ref = new CathodeRef(160, 90);
    for (let k = 0; k < 40; k++) {
      const f = rig.next();
      b.build(f);
      ref.frame(b, f);
    }
    expect(ref.E.some((e) => e > 0)).toBe(true);
    for (let k = 0; k < 180; k++) {
      const f = setWorld(rig.next(), []);
      b.build(f);
      ref.frame(b, f);
    }
    expect(b.ne).toBe(0);
    expect(ref.E.every((e) => e === 0)).toBe(true);
    expect(ref.rgba.every((v, i) => (i & 3) === 3 || v === 0)).toBe(true);
  });

  it('nothing moves without a cause: a still, silent world is the same display list every frame', () => {
    const rig = new FrameRig();
    const b = new CathodeBeam();
    const objs = [
      { id: 1, kind: Kind.Mass, x: -0.3, y: 0.1, r: 0.04 },
      { id: 2, kind: Kind.String, x: 0.1, y: -0.2, e: { [OE.string.x2]: 0.5, [OE.string.y2]: -0.1 } },
    ];
    b.build(setWorld(rig.next(), objs));
    const a = JSON.stringify(segs(b));
    b.build(setWorld(rig.next(), objs));
    expect(JSON.stringify(segs(b))).toBe(a);
  });

  it('pitch → a wave drawn on the line; louder is taller; higher notes have more cycles', () => {
    const rig = new FrameRig();
    const outline = (pitch: number, amp: number) => {
      const b = new CathodeBeam();
      const f = setVoices(setWorld(rig.next(), [{ id: 5, kind: Kind.Mass, x: 0, y: 0, r: 0.12 }]), amp > 0 ? [{ id: 5, amp, pitch }] : []);
      b.build(f);
      const r = segs(b)
        .filter((s) => Math.hypot(s[0], s[1]) > 0.09)
        .map((s) => Math.hypot(s[0], s[1]) - 0.12);
      let crossings = 0;
      for (let i = 1; i < r.length; i++) if (Math.sign(r[i]) !== Math.sign(r[i - 1])) crossings++;
      return { spread: Math.max(...r) - Math.min(...r), crossings };
    };
    const silent = outline(220, 0);
    const quiet = outline(220, 0.2);
    const loud = outline(220, 1);
    const high = outline(1760, 1);
    expect(silent.spread).toBeLessThan(0.002);
    expect(loud.spread).toBeGreaterThan(quiet.spread);
    expect(high.crossings).toBeGreaterThan(loud.crossings);
  });

  it('harshness → the line turns jagged; a String is drawn as its own wave', () => {
    const turn = (step: number) => {
      let sharp = 0;
      let prev = waveform(0, step, 0);
      let pd = 0;
      for (let k = 1; k < 400; k++) {
        const v = waveform((k / 400) * Math.PI * 8, step, k);
        const d = v - prev;
        if (Math.abs(d - pd) > 0.15) sharp++;
        pd = d;
        prev = v;
      }
      return sharp;
    };
    expect(turn(3)).toBeGreaterThan(turn(2));
    expect(turn(2)).toBeGreaterThan(turn(0));
    const rig = new FrameRig();
    const b = new CathodeBeam();
    const str = { id: 7, kind: Kind.String, x: -0.4, y: 0, e: { [OE.string.x2]: 0.4, [OE.string.y2]: 0, [OE.string.amp]: 0.03, [OE.string.phase]: 0 } };
    b.build(setWorld(rig.next(), [str]));
    const dev = Math.max(...segs(b).map((s) => Math.abs(s[1])));
    expect(dev).toBeGreaterThan(0.02);
  });

  it('kick → the whole picture jumps, less under reduced motion, then settles', () => {
    const jump = (rm: boolean) => {
      const rig = new FrameRig();
      const b = new CathodeBeam();
      const f = setWorld(rig.next({ reducedMotion: rm }), [{ id: 1, kind: Kind.Mass, x: 0, y: 0 }]);
      f.snap[SH.lastKickTime] = f.sample;
      b.build(f);
      const j = Math.abs(b.jumpY) + Math.abs(b.jumpX);
      for (let k = 0; k < 40; k++) b.build(setWorld(rig.next({ reducedMotion: rm }), [{ id: 1, kind: Kind.Mass, x: 0, y: 0 }]));
      return { j, after: Math.abs(b.jumpY) + Math.abs(b.jumpX) };
    };
    const a = jump(false);
    const r = jump(true);
    expect(a.j).toBeGreaterThan(0.005);
    expect(r.j).toBeLessThan(a.j);
    expect(a.after).toBe(0);
  });

  it('every kind is drawn with its own strokes (07 "Never colour alone")', () => {
    const kinds = [Kind.Pulse, Kind.Spark, Kind.Mass, Kind.Stream, Kind.Pulsar, Kind.String, Kind.Void, Kind.Visitor];
    const sigs = kinds.map((k) => {
      const rig = new FrameRig({ solo: k }, 7.0);
      const b = new CathodeBeam();
      b.tags = new Set();
      for (let i = 0; i < 10; i++) b.build(rig.next());
      return new Set([...b.tags].filter((t) => t.startsWith(`${k}:`)).map((t) => t.slice(t.indexOf(':') + 1)));
    });
    for (const s of sigs) expect(s.size).toBeGreaterThan(0);
    for (let a = 0; a < sigs.length; a++)
      for (let c = a + 1; c < sigs.length; c++) expect([...sigs[a]].sort().join(','), `${kinds[a]} vs ${kinds[c]}`).not.toBe([...sigs[c]].sort().join(','));
  });

  it('Corruption: a damaged coordinate sends the beam off across the screen; healing restores the shape', () => {
    const mem = romMem();
    const rig = new FrameRig();
    const b = new CathodeBeam();
    const pulsar = [{ id: 1, kind: Kind.Pulsar, x: 0, y: 0 }];
    b.build(setWorld(rig.next({ memory: mem }), pulsar));
    const cleanMax = Math.max(...segs(b).map(len));
    expect(cleanMax).toBeLessThan(0.05);
    const t = CATHODE_ROM_BASE + CR.table + SH_.star * 2;
    const at = CATHODE_ROM_BASE + (mem[t] | (mem[t + 1] << 8)) + 6;
    const saved = mem[at];
    mem[at] |= 0x40; // the LONG flag
    b.build(setWorld(rig.next({ memory: mem }), pulsar));
    expect(Math.max(...segs(b).map(len))).toBeGreaterThan(0.2);
    mem[at] = saved;
    b.build(setWorld(rig.next({ memory: mem }), pulsar));
    expect(Math.max(...segs(b).map(len))).toBeLessThan(0.05);
    // The glitch knob damages the deflection: stray long lines.
    mem[HDR.videoGlitch] = 255;
    const rig2 = new FrameRig({}, 6.2);
    let strays = 0;
    for (let k = 0; k < 20; k++) {
      b.build(rig2.next({ memory: mem }));
      strays += segs(b).filter((s) => len(s) > 0.3).length;
    }
    expect(strays).toBeGreaterThan(0);
  });

  it('Scope overlay: the stereo sound steers the beam; no sound, no trace; mono stands upright; the world stays drawn', () => {
    const rig = new FrameRig();
    const b = new CathodeBeam();
    b.scopePts = 300;
    const overlay = romMem(1);
    const objs = [
      { id: 1, kind: Kind.Mass, x: -0.6, y: 0 },
      { id: 2, kind: Kind.Mass, x: 0.6, y: 0 },
    ];
    b.build(setWorld(rig.next({ memory: romMem(0) }), objs));
    const worldOnly = b.ne;
    expect(worldOnly).toBeGreaterThan(0);
    b.build(setVoices(setWorld(rig.next({ memory: overlay }), objs), [
      { id: 1, amp: 0.8, pitch: 220 },
      { id: 2, amp: 0.8, pitch: 330 },
    ]));
    expect(b.stats.scopePoints).toBe(300);
    expect(b.ne).toBeGreaterThan(worldOnly + 250);
    b.build(setWorld(rig.next({ memory: overlay }), objs));
    expect(b.stats.scopePoints).toBe(0);
    expect(b.ne).toBeGreaterThan(0);
  });

  it('Scope (D57): the trace leads at full strength and the world stays faint behind it', () => {
    const rig = new FrameRig();
    const b = new CathodeBeam();
    b.scopePts = 300;
    const objs = [
      { id: 1, kind: Kind.Mass, x: -0.6, y: 0 },
      { id: 2, kind: Kind.Mass, x: 0.6, y: 0 },
    ];
    b.build(setWorld(rig.next({ memory: romMem(0) }), objs));
    const plain = b.ne;
    b.build(setVoices(setWorld(rig.next({ memory: romMem(2) }), objs), [
      { id: 1, amp: 0.8, pitch: 220 },
      { id: 2, amp: 0.8, pitch: 330 },
    ]));
    expect(b.stats.scopePoints).toBe(300);
    expect(b.ne).toBeGreaterThan(plain + 250);
    // With no sound there's no trace, and the world is still there, faint.
    b.build(setWorld(rig.next({ memory: romMem(2) }), objs));
    expect(b.stats.scopePoints).toBe(0);
    expect(b.ne).toBeGreaterThan(0);
  });

  it('rule 1 (D57): no scope byte, damaged or not, stops the world being drawn', () => {
    const rig = new FrameRig();
    const b = new CathodeBeam();
    const objs = [{ id: 1, kind: Kind.Mass, x: 0.2, y: 0.1 }];
    for (let byte = 0; byte < 256; byte++) {
      // No sound, so no trace: anything on the beam is the world.
      b.build(setWorld(rig.next({ memory: romMem(byte) }), objs));
      expect(b.ne).toBeGreaterThan(0);
    }
  });

  it('phosphors: auto follows the Dimension (warm → amber, green → green, cool or grey → white); duo is green and amber', () => {
    const out = new Float32Array(9);
    const rgb = (hex: number) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
    const A = () => Array.from(out.subarray(0, 3)).map((v) => Math.round(v * 100));
    const r = (p: readonly number[]) => p.map((v) => Math.round(v * 100));
    phosphorColours(0, rgb(0xffb36b), out);
    expect(A()).toEqual(r(P_AMBER));
    phosphorColours(0, rgb(0x6cf08a), out);
    expect(A()).toEqual(r(P_GREEN));
    phosphorColours(0, rgb(0x39c8ff), out);
    expect(A()).toEqual(r(P_WHITE));
    phosphorColours(0, rgb(0xc7c7c7), out);
    expect(A()).toEqual(r(P_WHITE));
    phosphorColours(4, rgb(0xffb36b), out);
    expect(A()).toEqual(r(P_GREEN));
    expect(Array.from(out.subarray(3, 6)).map((v) => Math.round(v * 100))).toEqual(r(P_AMBER));
    // Every Style palette gets a tube.
    for (const [, acc] of STYLE_PALETTES) {
      phosphorColours(0, rgb(acc), out);
      expect(out[0] + out[1] + out[2]).toBeGreaterThan(1);
    }
  });

  it('Pressure 4 makes every curve chunky; Crunch blooms the beam and coarsens its steps', () => {
    const r1 = new FrameRig({}, 6.2);
    const r4 = new FrameRig({ pressure: 4 }, 6.2);
    const b1 = new CathodeBeam();
    const b4 = new CathodeBeam();
    for (let k = 0; k < 30; k++) {
      b1.build(r1.next());
      b4.build(r4.next());
    }
    expect(b4.np).toBeLessThan(b1.np * 0.7);
    const bc = new CathodeBeam();
    const rc = new FrameRig({}, 6.2);
    bc.build(rc.next({ crunch: 0.95 }));
    expect(bc.widthMul).toBeGreaterThan(b1.widthMul * 1.5);
  });

  it('Hold: the light hangs (the phosphor barely fades)', () => {
    const rig = new FrameRig({ hold: 1 }, 6.2);
    const b = new CathodeBeam();
    for (let k = 0; k < 10; k++) b.build(rig.next());
    expect(b.decayMul).toBeLessThan(0.3);
  });

  it('stays within the flash limit before Safe Light: the lab scene, a crowd, the Bang, the panic sweep, scope mode', () => {
    const run = (opts: ConstructorParameters<typeof FrameRig>[0], t0: number, frames: number, mem: Uint8Array | null = null, setup?: (r: FrameRig) => void) => {
      const rig = new FrameRig(opts, t0, 16 / 9, 1, 120);
      setup?.(rig);
      const b = new CathodeBeam();
      const ref = new CathodeRef(213, 120);
      const a = new FlashAnalyser();
      let flagged = 0;
      for (let k = 0; k < frames; k++) {
        const f = rig.next({ memory: mem });
        b.build(f);
        ref.frame(b, f);
        if (a.pushFrame({ width: ref.W, height: ref.H, data: ref.rgba }, 1 / 60) > a.areaLimit) flagged++;
      }
      return flagged;
    };
    const bangAt = 8 * ((60 / 124) * 4);
    expect(run({}, 6.2, 120)).toBe(0);
    expect(run({ crowd: 40 }, 6.2, 120)).toBe(0);
    expect(run({}, bangAt - 0.5, 150)).toBe(0);
    expect(run({}, 6.2, 120, null, (rig) => rig.scene.panic(rig.t + 0.1 * SR))).toBe(0);
    expect(run({}, 6.2, 120, romMem(2))).toBe(0);
  }, 120_000);
});
