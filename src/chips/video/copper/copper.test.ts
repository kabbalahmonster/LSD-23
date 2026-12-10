import { describe, it, expect } from 'vitest';
import { SH, OE, RH, Evt } from '../../../core/protocol';
import { Kind, Flag, VideoChipId, SoundChipId } from '../../../core/types';
import { MEM_SIZE, HDR, R, SCRATCH_SHARED_DELTA, SCRATCH_SHARED_DELTA_BYTES } from '../../../memory/map';
import { crossBusFor, CROSS_TEXT_BASE, CROSS_TEXT_BYTES, CROSS_WIRE_BASE, CROSS_WIRE_BYTES, CROSS_WIRE_DATA, CROSS_WIRE_MAGIC, VIDEO_MEMORY } from '../../../data/cross-bus';
import { FlashAnalyser } from '../../../safety/flash-analyser';
import { installPalettes } from '../palette';
import { FrameSignals } from '../signals';
import { createVideoChip, hasVideoChip } from '../registry';
import type { VideoFrame } from '../types';
import { CopperList, COPPER_WRITES, LIST_STRIDE } from './list';
import { ListPacer, listEveryFor } from './index';
import { COPPER_BASE, CP, CLEAN_WIRE_MASK, installCopperProgram, newCopperProgram, readCopperProgram, cleanCopperProgram } from './program';
import { WIRE_STALE } from './wire';
import { Rig, World } from './testkit';

/** Build the list for a frame (program from the frame's memory). */
class Copper {
  list = new CopperList();
  prog = newCopperProgram();
  sig = new FrameSignals();
  px = new Uint8Array(4);
  frame(f: VideoFrame): this {
    readCopperProgram(f.memory, this.prog);
    this.sig.update(f);
    this.list.build(f, this.prog, this.sig);
    const n = this.list.width * this.list.lines * 4;
    if (this.px.length !== n) this.px = new Uint8Array(n);
    this.list.paint(this.px);
    return this;
  }
  /** RGB sum at a world position. */
  at(x: number, y: number): number {
    const c = Math.floor(this.list.px(x));
    const l = Math.floor(this.list.ln(y));
    if (c < 0 || l < 0 || c >= this.list.width || l >= this.list.lines) return 0;
    const o = (l * this.list.width + c) * 4;
    return this.px[o] + this.px[o + 1] + this.px[o + 2];
  }
  lit(): number {
    let n = 0;
    for (let i = 0; i < this.px.length; i += 4) if (this.px[i] + this.px[i + 1] + this.px[i + 2] > 6) n++;
    return n;
  }
  /** Brightness down one pixel column (top line first). */
  column(x: number): number[] {
    const c = Math.floor(this.list.px(x));
    const out: number[] = [];
    for (let l = 0; l < this.list.lines; l++) {
      const o = (l * this.list.width + c) * 4;
      out.push(this.px[o] + this.px[o + 1] + this.px[o + 2]);
    }
    return out;
  }
}

/** Indices of local maxima above a floor. */
function peaks(v: number[], floor: number): number[] {
  const p: number[] = [];
  for (let i = 1; i < v.length - 1; i++) if (v[i] > floor && v[i] >= v[i - 1] && v[i] > v[i + 1]) p.push(i);
  return p;
}

function memory(): Uint8Array {
  const m = new Uint8Array(MEM_SIZE);
  installPalettes(m);
  installCopperProgram(m);
  return m;
}

describe('Copper: the list (17 §Copper)', () => {
  it('has 240 lines along the short side, landscape and portrait, centred on the world', () => {
    const c = new Copper();
    c.list.resize(16 / 9, 1);
    expect(c.list.lines).toBe(240);
    expect(c.list.width).toBe(427);
    c.list.resize(1, 19.5 / 9);
    expect(c.list.width).toBe(240);
    expect(c.list.lines).toBe(520);
    expect(Math.round(c.list.px(0))).toBe(120);
    expect(Math.round(c.list.ln(0))).toBe(260);
  });

  it('never runs more than 23 writes on any line, whatever the scene', () => {
    const rig = new Rig({ crowd: 20 }, 6.2);
    const c = new Copper();
    let worst = 0;
    let most = 0;
    let mismatch = 0;
    for (let k = 0; k < 60; k++) {
      c.frame(rig.next());
      for (let l = 0; l < c.list.lines; l++) {
        most = Math.max(most, c.list.used[l]);
        if (c.list.pos[l * LIST_STRIDE + 23] !== c.list.used[l]) mismatch++;
        worst = Math.max(worst, c.list.wanted[l]);
      }
    }
    expect(most).toBeLessThanOrEqual(COPPER_WRITES);
    expect(mismatch).toBe(0);
    expect(worst).toBeGreaterThan(COPPER_WRITES); // the crowd really does ask for more
  }, 60_000);

  it('over budget: a crowded line drops writes, and the last colour bleeds on to the right', () => {
    const w = new World();
    // Fifteen small Masses side by side on one line: each wants 4+ writes.
    for (let k = 0; k < 15; k++) w.objs.push({ id: k + 1, kind: Kind.Mass, x: -0.75 + k * 0.1, y: 0, r: 0.02 });
    const c = new Copper().frame(w.step());
    const l = Math.floor(c.list.ln(0));
    expect(c.list.wanted[l]).toBeGreaterThan(COPPER_WRITES);
    expect(c.list.used[l]).toBeLessThanOrEqual(COPPER_WRITES);
    expect(c.list.overLines).toBeGreaterThan(0);
    // Right of the last Mass, the line should be black, but its colour carries on (the restore never happened).
    expect(c.at(0.85, 0)).toBeGreaterThan(30);
    // One Mass alone: well within budget, black beside it.
    const w1 = new World();
    w1.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.02 });
    const c1 = new Copper().frame(w1.step());
    expect(c1.list.overLines).toBe(0);
    expect(c1.at(0.3, 0)).toBe(0);
    expect(c1.at(0, 0)).toBeGreaterThan(100);
  });

  it('is pure black at rest: nothing in the world and nothing sounding writes nothing', () => {
    const w = new World();
    const c = new Copper().frame(w.step());
    expect(c.lit()).toBe(0);
    for (let l = 0; l < c.list.lines; l++) expect(c.list.used[l]).toBe(0);
  });

  it('shows only a breathing point before the first touch', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Pulsar, x: 0.3, y: 0.2 });
    w.header[SH.started] = 0;
    const c = new Copper().frame(w.step({ touched: false }));
    w.header[SH.started] = 0;
    expect(c.lit()).toBeGreaterThan(0);
    expect(c.lit()).toBeLessThan(40);
    expect(c.at(0, 0)).toBeGreaterThan(0);
    expect(c.at(0.3, 0.2)).toBe(0);
  });

  it('settles to darkness when the sound stops (silence → black)', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Pulse, x: 0, y: 0, r: 0.1, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1 } });
    w.vox.push({ id: 1, amp: 0.9, pitch: 220 });
    const c = new Copper();
    c.frame(w.step());
    expect(c.lit()).toBeGreaterThan(500);
    w.objs = [];
    w.vox = [];
    for (let k = 0; k < 60; k++) c.frame(w.step());
    expect(c.lit()).toBe(0);
  });

  it('every sounding voice is a group of raster bars at its height: pitch → spacing, loudness → brightness', () => {
    const bars = (pitch: number, amp: number) => {
      const w = new World();
      w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
      w.vox.push({ id: 1, amp, pitch });
      const c = new Copper().frame(w.step());
      const col = c.column(0.4);
      const pk = peaks(col, 8);
      const gaps = pk.slice(1).map((p, i) => p - pk[i]);
      return { pk, gap: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0, max: Math.max(...col), centre: pk.length ? pk[Math.floor(pk.length / 2)] : -1, c };
    };
    const low = bars(55, 0.8);
    const high = bars(880, 0.8);
    expect(low.pk.length).toBeGreaterThanOrEqual(3);
    expect(high.pk.length).toBeGreaterThanOrEqual(3);
    expect(low.gap).toBeGreaterThan(high.gap * 1.8);
    // The group sits at the voice's height (line 120 = y 0).
    expect(Math.abs(low.centre - 120)).toBeLessThan(low.gap + 2);
    const quiet = bars(220, 0.25);
    const loud = bars(220, 0.9);
    expect(loud.max).toBeGreaterThan(quiet.max * 1.6);
  });

  it('harshness → bar noise (changes tick to tick); a clean bar holds still', () => {
    const run = (harsh: number) => {
      const w = new World();
      w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
      w.vox.push({ id: 1, amp: 0.8, pitch: 220, harsh });
      const c = new Copper();
      const a = c.frame(w.step()).column(0.4).slice();
      const b = c.frame(w.step()).column(0.4);
      let d = 0;
      for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
      return d;
    };
    expect(run(0)).toBe(0);
    expect(run(0.9)).toBeGreaterThan(200);
  });

  it('a kick makes the bars jump, and they settle back', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
    w.vox.push({ id: 1, amp: 0.8, pitch: 110 });
    const c = new Copper();
    const centreOf = () => {
      const col = c.column(0.4);
      let s = 0,
        m = 0;
      col.forEach((v, i) => {
        s += v * i;
        m += v;
      });
      return s / Math.max(1, m);
    };
    c.frame(w.step());
    const rest = centreOf();
    w.report[RH.lastKickTime] = w.t + (1 / 60) * 48000 - 10;
    w.report[RH.kickLevel] = 1;
    c.frame(w.step());
    const kicked = centreOf();
    expect(rest - kicked).toBeGreaterThan(2); // up the screen = fewer lines
    for (let k = 0; k < 40; k++) c.frame(w.step());
    expect(Math.abs(centreOf() - rest)).toBeLessThan(0.5);
  });

  it('a Mass bulges the bars around it', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Pulsar, x: -0.7, y: 0.02 });
    w.objs.push({ id: 2, kind: Kind.Mass, x: 0.3, y: 0, r: 0.08 });
    w.vox.push({ id: 1, amp: 0.9, pitch: 220 });
    const c = new Copper().frame(w.step());
    const far = c.column(-0.3);
    const near = c.column(0.3 - 0.08 * 1.3);
    let diff = 0;
    for (let i = 60; i < 180; i++) diff += Math.abs(far[i] - near[i]);
    expect(diff).toBeGreaterThan(400);
  });

  it('keeps a Void core true black, even through bars and over matter', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.15 });
    w.objs.push({ id: 2, kind: Kind.Void, x: 0, y: 0, r: 0.06, e: { [OE.void.core]: 0.06 } });
    w.vox.push({ id: 1, amp: 0.9, pitch: 110 });
    const c = new Copper().frame(w.step());
    expect(c.at(0, 0)).toBe(0);
    expect(c.at(0.03, 0.03)).toBe(0);
    expect(c.at(0.11, 0)).toBeGreaterThan(50); // the Mass around it still shows
  });

  it('draws every kind, each by its own shape (07 "Never colour alone")', () => {
    const one = (o: Parameters<World['objs']['push']>[0]) => {
      const w = new World();
      w.objs.push(o);
      return new Copper().frame(w.step());
    };
    // Pulse: a hollow ring.
    const p = one({ id: 1, kind: Kind.Pulse, x: 0, y: 0, r: 0.2, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1 } });
    expect(p.at(0.2, 0)).toBeGreaterThan(50);
    expect(p.at(0, 0.2)).toBeGreaterThan(50);
    expect(p.at(0, 0)).toBe(0);
    // Mass: a filled body, brighter in the core than at the rim.
    const m = one({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.1 });
    expect(m.at(0, 0)).toBeGreaterThan(m.at(0.08, 0));
    expect(m.at(0.08, 0)).toBeGreaterThan(20);
    // Spark: a short streak behind its head.
    const sp = one({ id: 1, kind: Kind.Spark, x: 0, y: 0, flags: Flag.Audible, e: { [OE.spark.life]: 1 }, r: 0.005 });
    sp.list.resize(16 / 9, 1);
    expect(sp.at(0, 0)).toBeGreaterThan(30);
    // String: a straight line between two pins.
    const st = one({ id: 1, kind: Kind.String, x: -0.4, y: -0.2, e: { [OE.string.x2]: 0.4, [OE.string.y2]: 0.2 } });
    expect(st.at(0, 0)).toBeGreaterThan(30);
    expect(st.at(0, 0.2)).toBe(0);
    // Pulsar: a core with arms across its line.
    const pu = one({ id: 1, kind: Kind.Pulsar, x: 0, y: 0 });
    expect(pu.at(0, 0)).toBeGreaterThan(100);
    expect(pu.at(0.05, 0)).toBeGreaterThan(10);
    // Visitor: a diamond, hollow at its heart.
    const v = one({ id: 1, kind: Kind.Visitor, x: 0, y: 0 });
    expect(v.lit()).toBeGreaterThan(20);
    // Void: a black disc with a lit rim.
    const vd = one({ id: 1, kind: Kind.Void, x: 0, y: 0, r: 0.05, e: { [OE.void.core]: 0.05, [OE.void.rim]: 1 } });
    expect(vd.at(0, 0)).toBe(0);
    expect(vd.at(0.055, 0)).toBeGreaterThan(20);
  });

  it('a touch lights its line on the very next frame, with no world and no audio (rule 2, touch guide)', () => {
    const w = new World();
    w.audio = false;
    w.touches.push({ x: 0.2, y: -0.1 });
    const f = w.step({ hasWorld: false, touched: true });
    const c = new Copper().frame(f);
    expect(c.at(0.2, -0.1)).toBeGreaterThan(300);
    expect(c.at(-0.7, -0.1)).toBeGreaterThan(0); // the guide across the line
    expect(c.at(-0.7, 0.3)).toBe(0);
  });

  it('a Pulse ripples the bars sideways as it passes', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
    w.objs.push({ id: 2, kind: Kind.Pulse, x: 0.6, y: 0.06, r: 0.05, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1 } });
    w.vox.push({ id: 1, amp: 0.9, pitch: 220 });
    // Plain bars have their horizontal steps at fixed x; with the Pulse, lines near its front move.
    const c = new Copper().frame(w.step());
    const without = new World();
    without.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
    without.vox.push({ id: 1, amp: 0.9, pitch: 220 });
    const c0 = new Copper().frame(without.step());
    let moved = 0;
    for (let l = 100; l < 130; l++) for (let k = 0; k < 6; k++) if (c.list.pos[l * LIST_STRIDE + k] !== c0.list.pos[l * LIST_STRIDE + k]) moved++;
    expect(moved).toBeGreaterThan(5);
  });
});

describe('Copper program in Working Memory (rules 8, 9)', () => {
  it('is installed at $9000 and decodes to the built-in program', () => {
    const m = memory();
    const p = newCopperProgram();
    readCopperProgram(m, p);
    expect(p.fromMemory).toBe(true);
    expect(p.damage).toBe(0);
    expect(m[COPPER_BASE]).toBe(0x43);
    const d = newCopperProgram();
    expect(Array.from(p.profile)).toEqual(Array.from(d.profile));
  });

  it('damage to the program makes the list run differently; healing brings it back', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
    w.vox.push({ id: 1, amp: 0.9, pitch: 220 });
    const m = memory();
    const clean = new Copper().frame(w.step({ memory: m })).px.slice();
    // A Bit Flip in the line wait table: line 120 runs another line's background (bars split and roll).
    m[COPPER_BASE + CP.wait + 120] = 0x10;
    // And one in the bar profile: the bars split.
    m[COPPER_BASE + CP.profile + 6] = 0;
    w.t -= 48000 / 60;
    w.wall -= 1 / 60;
    const hurt = new Copper().frame(w.step({ memory: m }));
    let d = 0;
    for (let i = 0; i < clean.length; i++) d += Math.abs(clean[i] - hurt.px[i]);
    expect(d).toBeGreaterThan(1000);
    expect(hurt.prog.damage).toBe(2);
    // Healing (the Clean Image copied back): identical again.
    m.set(cleanCopperProgram(), COPPER_BASE);
    w.t -= 48000 / 60;
    w.wall -= 1 / 60;
    const healed = new Copper().frame(w.step({ memory: m })).px;
    let same = true;
    for (let i = 0; i < clean.length; i++) if (healed[i] !== clean[i]) same = false;
    expect(same).toBe(true);
  }, 30_000);

  it('Corruption reaches the picture only through memory: bytes outside its tables change nothing', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Pulse, x: 0, y: 0, r: 0.2, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1 } });
    w.vox.push({ id: 1, amp: 0.9, pitch: 220 });
    const m = memory();
    const a = new Copper().frame(w.step({ memory: m })).px.slice();
    m[0x7000 + 5] ^= 0xff; // Glyph's ROM
    m[COPPER_BASE + 0x500 + 3] ^= 0xff; // just past Copper's program
    w.t -= 48000 / 60;
    w.wall -= 1 / 60;
    const b = new Copper().frame(w.step({ memory: m })).px;
    let same = true;
    for (let i = 0; i < a.length; i++) if (b[i] !== a[i]) same = false;
    expect(same).toBe(true);
  }, 30_000);

  it('the video glitch knob tears the bars, never the matter (positions stay true)', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
    w.objs.push({ id: 2, kind: Kind.Pulsar, x: 0.5, y: 0.3 });
    w.vox.push({ id: 1, amp: 0.9, pitch: 220 });
    const m = memory();
    m[HDR.videoGlitch] = 255;
    let changed = 0;
    const c = new Copper();
    for (let k = 0; k < 30; k++) {
      const clean = new Copper().frame(w.step({ memory: memory() }));
      w.t -= 48000 / 60;
      w.wall -= 1 / 60;
      c.frame(w.step({ memory: m }));
      for (let i = 0; i < clean.px.length; i++) if (clean.px[i] !== c.px[i]) changed++;
      expect(c.at(0.5, 0.3)).toBeGreaterThan(100); // the Pulsar is still where it is
    }
    expect(changed).toBeGreaterThan(100);
  }, 30_000);

  it('decodes any bytes safely: 23 writes a line, always (rule 7: the budget never comes from memory)', () => {
    const rig = new Rig({ crowd: 12 }, 6.2);
    const m = memory();
    let seed = 0x2323;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) & 255;
    const c = new Copper();
    let most = 0;
    for (let k = 0; k < 20; k++) {
      for (let i = 0; i < 0x500; i++) m[COPPER_BASE + i] = rnd();
      c.frame(rig.next({ memory: m }));
      for (let l = 0; l < c.list.lines; l++) most = Math.max(most, c.list.used[l], c.list.pos[l * LIST_STRIDE + 23]);
    }
    expect(most).toBeLessThanOrEqual(COPPER_WRITES);
  }, 60_000);
});

describe('Copper: the machine', () => {
  it('Crunch high: the bars lose sync and roll (stepped), and re-lock when Crunch falls', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
    w.vox.push({ id: 1, amp: 0.9, pitch: 220 });
    const c = new Copper();
    const centre = () => {
      const col = c.column(0.4);
      let best = 0,
        bi = 0;
      col.forEach((v, i) => {
        if (v > best) {
          best = v;
          bi = i;
        }
      });
      return bi;
    };
    c.frame(w.step({ crunch: 0.3 }));
    const rest = centre();
    for (let k = 0; k < 30; k++) c.frame(w.step({ crunch: 1 }));
    expect(centre()).not.toBe(rest);
    for (let k = 0; k < 120; k++) c.frame(w.step({ crunch: 0.3 }));
    expect(Math.abs(centre() - rest)).toBeLessThanOrEqual(1);
  });

  it('Pressure 4 collapses colours onto the ramp', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Pulse, x: 0, y: 0, r: 0.2, flags: Flag.Strikes, e: { [OE.pulse.strength]: 1 } });
    w.report[RH.pressure] = 4;
    const c = new Copper();
    for (let k = 0; k < 40; k++) c.frame(w.step());
    const colours = new Set<number>();
    for (let i = 0; i < c.px.length; i += 4) colours.add((c.px[i] << 16) | (c.px[i + 1] << 8) | c.px[i + 2]);
    expect(colours.size).toBeLessThanOrEqual(5);
  });

  it('a busy scene, the Bang and a strobe keep the raw picture mostly within the flash limit (Safe Light still follows)', () => {
    const run = (rig: Rig, frames: number) => {
      const c = new Copper();
      const a = new FlashAnalyser();
      let flagged = 0;
      for (let k = 0; k < frames; k++) {
        const f = rig.next();
        c.frame(f);
        if (a.pushFrame({ width: c.list.width, height: c.list.lines, data: c.px }, f.dt) > a.areaLimit) flagged++;
      }
      return flagged;
    };
    const bangAt = 8 * ((60 / 124) * 4);
    expect(run(new Rig({}, 6.2), 240)).toBe(0);
    expect(run(new Rig({}, bangAt - 0.5), 180)).toBe(0);
  }, 60_000);

  it('builds a crowded frame quickly on the CPU', () => {
    const rig = new Rig({ crowd: 20 }, 6.2, 1, 19.5 / 9);
    const c = new Copper();
    for (let k = 0; k < 10; k++) c.frame(rig.next());
    const t0 = performance.now();
    const N = 60;
    for (let k = 0; k < N; k++) {
      const f = rig.next();
      c.prog && readCopperProgram(null, c.prog);
      c.sig.update(f);
      c.list.build(f, c.prog, c.sig);
    }
    const ms = (performance.now() - t0) / N;
    console.log(`[copper] build ${ms.toFixed(2)} ms/frame, ${c.list.lines} lines, worst line wanted ${Math.max(...c.list.wanted)} writes`);
    expect(ms).toBeLessThan(40); // loose: this machine is shared; the number is in the log
  }, 60_000);

  it('is registered, and reports its 23', () => {
    expect(hasVideoChip(VideoChipId.Copper)).toBe(true);
    const chip = createVideoChip(VideoChipId.Copper);
    expect(chip.descriptor.key).toBe('copper');
    expect(chip.descriptor.units).toBe(23);
    expect(chip.descriptor.touchGuides).toBe(true);
    expect(chip.descriptor.resolutionRule).toEqual({ kind: 'short-side', pixels: 240 });
  });

  it('collisions flash as short streaks along their line', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0.3, r: 0.01 });
    w.event(Evt.collision, 0.2, -0.2, 1);
    const c = new Copper().frame(w.step());
    expect(c.at(0.2, -0.2)).toBeGreaterThan(200);
    expect(c.at(0.2, -0.3)).toBe(0);
  });
});

describe('Copper: Tin Whisker + Copper, the one-bit line flips raster colours (Cross-Bus)', () => {
  /** A ring as Tin Whisker writes it: magic, head, and `pattern(byteIndex)` in every data byte. */
  const ring = (mem: Uint8Array, head: number, pattern: (i: number) => number) => {
    mem[CROSS_WIRE_BASE] = CROSS_WIRE_MAGIC;
    mem[CROSS_WIRE_BASE + 1] = head;
    for (let i = CROSS_WIRE_DATA; i < CROSS_WIRE_BYTES; i++) mem[CROSS_WIRE_BASE + i] = pattern(i) & 255;
  };
  /** A world with one loud voice (bars on most lines) and Tin Whisker or another chip in socket A. */
  const scene = (chip: number) => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: -0.6, y: 0, r: 0.01 });
    w.vox.push({ id: 1, amp: 0.9, pitch: 110 });
    w.report[RH.chipA] = chip;
    w.report[RH.chipB] = -1;
    return w;
  };
  /** Run frames with the head moving each frame (a live wire). Returns the last frame's helper. */
  const run = (chip: number, pattern: (i: number) => number, frames = 4, extra: Partial<VideoFrame> = {}) => {
    const mem = new Uint8Array(MEM_SIZE);
    const w = scene(chip);
    const c = new Copper();
    for (let k = 0; k < frames; k++) {
      ring(mem, CROSS_WIRE_DATA + ((k * 29) % (CROSS_WIRE_BYTES - CROSS_WIRE_DATA)), pattern);
      c.frame(w.step({ memory: mem, ...extra }));
    }
    return { c, mem, w };
  };
  const lcg = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 24) & 255;

  it('is a row in the Cross-Bus table: a write range in scratch, clear of every other range', () => {
    const l = crossBusFor(SoundChipId.TinWhisker, VideoChipId.Copper)!;
    expect(l.kind).toBe('write');
    expect([l.start, l.end]).toEqual([CROSS_WIRE_BASE, CROSS_WIRE_BASE + CROSS_WIRE_BYTES]);
    expect(l.start).toBeGreaterThanOrEqual(R.scratch.start);
    expect(l.end).toBeLessThanOrEqual(R.scratch.end);
    expect(R.scratch.heals).toBe(false);
    expect(l.end <= CROSS_TEXT_BASE || l.start >= CROSS_TEXT_BASE + CROSS_TEXT_BYTES).toBe(true);
    expect(l.start).toBeGreaterThanOrEqual(SCRATCH_SHARED_DELTA + SCRATCH_SHARED_DELTA_BYTES);
    // Not inside any video chip's table (those heal; the wire is live data).
    for (const r of Object.values(VIDEO_MEMORY)) expect(l.end <= r![0] || l.start >= r![1]).toBe(true);
    // Only Tin Whisker writes it.
    for (const id of Object.values(SoundChipId)) if (id !== SoundChipId.TinWhisker) expect(crossBusFor(id, VideoChipId.Copper)?.kind ?? 'none').not.toBe('write');
  });

  it('Tin Whisker seated and the wire high on every line: lit writes change colour, black stays black, the 23 are the same writes', () => {
    const off = run(SoundChipId.TinWhisker, () => 0).c;
    const on = run(SoundChipId.TinWhisker, () => 0xff).c;
    expect(off.list.wire.on).toBe(true);
    expect(off.list.wire.high).toBe(0);
    expect(on.list.wire.on).toBe(true);
    expect(on.list.wire.high).toBe(on.list.lines);
    let lit = 0;
    let changed = 0;
    for (let i = 0; i < off.px.length; i += 4) {
      const a = off.px[i] + off.px[i + 1] + off.px[i + 2];
      if (a === 0) {
        expect(on.px[i] + on.px[i + 1] + on.px[i + 2]).toBe(0);
        continue;
      }
      lit++;
      if (on.px[i + 2] !== off.px[i + 2]) changed++;
      expect(on.px[i]).toBe(off.px[i]); // the clean mask flips blue only
      expect(on.px[i + 1]).toBe(off.px[i + 1]);
    }
    expect(lit).toBeGreaterThan(500);
    expect(changed).toBe(lit);
    for (let l = 0; l < on.list.lines; l++) expect(on.list.used[l]).toBeLessThanOrEqual(COPPER_WRITES);
  });

  it('stripes follow the bits: alternate bytes high and low give bands of lines', () => {
    const { c } = run(SoundChipId.TinWhisker, (i) => (i & 1 ? 0xff : 0));
    const b = c.list.wire.bits;
    let edges = 0;
    for (let l = 1; l < c.list.lines; l++) if (b[l] !== b[l - 1]) edges++;
    expect(c.list.wire.high).toBeGreaterThan(c.list.lines * 0.4);
    expect(c.list.wire.high).toBeLessThan(c.list.lines * 0.6);
    expect(edges).toBeGreaterThan(c.list.lines / 8 - 3);
  });

  it('only when that pair is seated: another chip, no report, or a ring left by a chip long gone shows nothing', () => {
    for (const chip of [SoundChipId.Sparrow, SoundChipId.Mnemosyne, SoundChipId.Dust, SoundChipId.Psalm, -1]) {
      const { c } = run(chip, () => 0xff);
      expect(c.list.wire.on, `chip ${chip}`).toBe(false);
    }
    // Socket B counts too (Daughterboard).
    const mem = new Uint8Array(MEM_SIZE);
    const w = scene(SoundChipId.Sparrow);
    w.report[RH.chipB] = SoundChipId.TinWhisker;
    const c = new Copper();
    for (let k = 0; k < 3; k++) {
      ring(mem, CROSS_WIRE_DATA + k, () => 0xff);
      c.frame(w.step({ memory: mem }));
    }
    expect(c.list.wire.on).toBe(true);
    // No report (before audio), or no memory (fallback before the Sim posts it).
    const w2 = scene(SoundChipId.TinWhisker);
    w2.audio = false;
    const c2 = new Copper();
    ring(mem, 9, () => 0xff);
    c2.frame(w2.step({ memory: mem }));
    ring(mem, 10, () => 0xff);
    c2.frame(w2.step({ memory: mem }));
    expect(c2.list.wire.on).toBe(false);
    c2.frame(scene(SoundChipId.TinWhisker).step({ memory: null }));
    expect(c2.list.wire.on).toBe(false);
    // A still head: the first look is old news, and a head that stops goes dark within WIRE_STALE.
    const w3 = scene(SoundChipId.TinWhisker);
    const c3 = new Copper();
    ring(mem, 40, () => 0xff);
    for (let k = 0; k < 10; k++) c3.frame(w3.step({ memory: mem }));
    expect(c3.list.wire.on).toBe(false);
    mem[CROSS_WIRE_BASE + 1] = 41;
    c3.frame(w3.step({ memory: mem }));
    expect(c3.list.wire.on).toBe(true);
    for (let k = 0; k < Math.ceil(WIRE_STALE * 60) + 1; k++) c3.frame(w3.step({ memory: mem }));
    expect(c3.list.wire.on).toBe(false);
    // Closed (magic cleared) shows nothing even while the head moves.
    mem[CROSS_WIRE_BASE] = 0;
    for (let k = 0; k < 3; k++) {
      mem[CROSS_WIRE_BASE + 1] = 50 + k;
      c3.frame(w3.step({ memory: mem }));
    }
    expect(c3.list.wire.on).toBe(false);
  });

  it('rule 5, one way: building the list writes nothing to Working Memory', () => {
    const mem = new Uint8Array(MEM_SIZE);
    installCopperProgram(mem);
    const rnd = lcg(7);
    const w = scene(SoundChipId.TinWhisker);
    const c = new Copper();
    for (let k = 0; k < 20; k++) {
      ring(mem, CROSS_WIRE_DATA + k, rnd);
      const before = mem.slice();
      c.frame(w.step({ memory: mem }));
      expect(mem).toEqual(before);
    }
    expect(c.list.wire.on).toBe(true);
  });

  it('safe for any bytes: garbage in the ring, its head and the wire mask never break the list', () => {
    const rnd = lcg(99);
    const mem = new Uint8Array(MEM_SIZE);
    installCopperProgram(mem);
    const w = scene(SoundChipId.TinWhisker);
    const c = new Copper();
    let shown = 0;
    for (let k = 0; k < 300; k++) {
      for (let i = 1; i < CROSS_WIRE_BYTES; i++) mem[CROSS_WIRE_BASE + i] = rnd();
      mem[CROSS_WIRE_BASE + 1] = k & 255; // every head value, in range or not
      mem[CROSS_WIRE_BASE] = k % 7 ? CROSS_WIRE_MAGIC : rnd();
      mem[COPPER_BASE + CP.wireMask] = rnd();
      c.frame(w.step({ memory: mem }));
      if (c.list.wire.on) shown++;
      let bad = 0;
      for (let l = 0; l < c.list.lines; l++) if (c.list.used[l] > COPPER_WRITES || c.list.pos[l * LIST_STRIDE + COPPER_WRITES] !== c.list.used[l]) bad++;
      expect(bad).toBe(0);
      expect(c.list.wire.high).toBeLessThanOrEqual(c.list.lines);
    }
    expect(shown).toBeGreaterThan(100);
  }, 60_000);

  it('the wire mask is a register in the program: clean, it decodes to the blue flip; damage there counts like the rest', () => {
    expect(cleanCopperProgram()[CP.wireMask]).toBe(CLEAN_WIRE_MASK);
    const p = newCopperProgram();
    expect(p.wireMask).toBe(CLEAN_WIRE_MASK);
    const mem = new Uint8Array(MEM_SIZE);
    installCopperProgram(mem);
    mem[COPPER_BASE + CP.wireMask] = 0xe0;
    readCopperProgram(mem, p);
    expect(p.wireMask).toBe(0xe0);
    expect(p.damage).toBe(1);
  });

  it('no allocation per frame: the wire keeps its buffer and the table lookup is remembered', () => {
    const mem = new Uint8Array(MEM_SIZE);
    const w = scene(SoundChipId.TinWhisker);
    const c = new Copper();
    ring(mem, 5, () => 0xaa);
    c.frame(w.step({ memory: mem }));
    const bits = c.list.wire.bits;
    const links = (c.list.wire as unknown as { links: unknown[] }).links;
    const link = links[0];
    expect(link).not.toBeNull();
    for (let k = 0; k < 30; k++) {
      ring(mem, CROSS_WIRE_DATA + k, () => 0xaa);
      c.frame(w.step({ memory: mem }));
    }
    expect(c.list.wire.bits).toBe(bits);
    expect((c.list.wire as unknown as { links: unknown[] }).links[0]).toBe(link);
  });

  it('a wire that changes every frame stays inside the flash limits (measured before Safe Light acts)', () => {
    const rnd = lcg(5);
    const mem = new Uint8Array(MEM_SIZE);
    installCopperProgram(mem);
    const w = scene(SoundChipId.TinWhisker);
    w.vox.push({ id: 2, amp: 0.9, pitch: 440 }, { id: 3, amp: 0.9, pitch: 880 });
    const c = new Copper();
    const a = new FlashAnalyser();
    let flagged = 0;
    for (let k = 0; k < 180; k++) {
      // Worst case: every line flips on alternate frames.
      ring(mem, CROSS_WIRE_DATA + (k % 200), k & 1 ? () => 0xff : () => 0);
      const f = w.step({ memory: mem });
      c.frame(f);
      if (a.pushFrame({ width: c.list.width, height: c.list.lines, data: c.px }, f.dt) > a.areaLimit) flagged++;
    }
    expect(c.list.wire.on).toBe(true);
    expect(flagged).toBe(0);
    void rnd;
  });

  it('reduced motion: the stripes are re-read about ten times a second, not every frame', () => {
    const mem = new Uint8Array(MEM_SIZE);
    const w = scene(SoundChipId.TinWhisker);
    const c = new Copper();
    let changes = 0;
    let last = -1;
    for (let k = 0; k < 60; k++) {
      ring(mem, CROSS_WIRE_DATA + k, () => (k & 1 ? 0xff : 0));
      c.frame(w.step({ memory: mem, reducedMotion: true }));
      if (c.list.wire.high !== last) changes++;
      last = c.list.wire.high;
    }
    expect(changes).toBeGreaterThan(4);
    expect(changes).toBeLessThan(16);
  });
});

describe('Copper: the quality ladder paces the list build (20 §5)', () => {
  it('builds every frame on levels 0-2, every 2nd on 3 and every 3rd on 4', () => {
    expect([0, 1, 2, 3, 4].map(listEveryFor)).toEqual([1, 1, 1, 2, 3]);
  });

  it('skips frames only while nothing urgent happens, and carries the skipped time to the next build', () => {
    const rig = new Rig({}, 6.2);
    const p = new ListPacer();
    p.every = 3;
    let built = 0;
    let dtSeen = 0;
    let dtAll = 0;
    let last = 0;
    for (let k = 0; k < 90; k++) {
      const f = rig.next();
      dtAll += f.dt;
      const urgent = f.fired.count > 0;
      const lf = p.next(f);
      if (urgent) expect(lf).not.toBeNull(); // events are never held back
      if (lf) {
        built++;
        dtSeen += lf.dt;
        last = dtAll;
      }
    }
    expect(built).toBeGreaterThanOrEqual(30);
    expect(built).toBeLessThan(50);
    expect(dtSeen).toBeCloseTo(last, 6); // no time lost between builds
  });

  it('level 0 builds every frame from the frame itself (no copy)', () => {
    const rig = new Rig({}, 6.2);
    const p = new ListPacer();
    for (let k = 0; k < 20; k++) {
      const f = rig.next();
      expect(p.next(f)).toBe(f);
    }
  });

  it('a touch rebuilds at once (rule 2)', () => {
    const w = new World();
    const p = new ListPacer();
    p.every = 3;
    w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.05 });
    p.force();
    expect(p.next(w.step())).not.toBeNull();
    expect(p.next(w.step())).toBeNull(); // nothing happening: held
    w.touches = [{ x: 0.2, y: 0.1 }];
    for (let k = 0; k < 6; k++) expect(p.next(w.step())).not.toBeNull();
  });
});
