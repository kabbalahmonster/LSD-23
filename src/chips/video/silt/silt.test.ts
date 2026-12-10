import { describe, it, expect } from 'vitest';
import { SH, OE, RH, Evt } from '../../../core/protocol';
import { Kind, Flag, VideoChipId } from '../../../core/types';
import { MEM_SIZE, HDR } from '../../../memory/map';
import { FlashAnalyser } from '../../../safety/flash-analyser';
import { installPalettes } from '../palette';
import { FrameSignals } from '../signals';
import { createVideoChip, hasVideoChip } from '../registry';
import type { VideoFrame } from '../types';
import { Rig, World } from '../copper/testkit';
import { SiltLcd, SILT_ROWS_PER_TICK, pitchPattern } from './lcd';
import { SILT_BASE, ST, ROW_DEAD, ROW_INVERT, installSiltTable, newSiltTable, readSiltTable, cleanSiltTable, tintFor, PAT } from './table';

class Silt {
  lcd = new SiltLcd();
  table = newSiltTable();
  sig = new FrameSignals();
  frame(f: VideoFrame): this {
    readSiltTable(f.memory, this.table);
    this.sig.update(f);
    this.lcd.build(f, this.table, this.sig);
    return this;
  }
  /** Crystal level at a world position. */
  at(x: number, y: number): number {
    const c = Math.floor(this.lcd.px(x));
    const r = Math.floor(this.lcd.py(y));
    if (c < 0 || r < 0 || c >= this.lcd.w || r >= this.lcd.h) return 0;
    return this.lcd.disp[r * this.lcd.w + c];
  }
  /** Crystal summed over a small box (dither makes single pixels unreliable). */
  box(x: number, y: number, rad = 2): number {
    const c = Math.floor(this.lcd.px(x));
    const r = Math.floor(this.lcd.py(y));
    let s = 0;
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const cc = c + dx, rr = r + dy;
      if (cc >= 0 && rr >= 0 && cc < this.lcd.w && rr < this.lcd.h) s += this.lcd.disp[rr * this.lcd.w + cc];
    }
    return s;
  }
  lit(): number {
    let n = 0;
    for (let i = 0; i < this.lcd.disp.length; i++) if (this.lcd.disp[i] > 0) n++;
    return n;
  }
  /** The panel as RGBA (like the shader, without grid or glow), for the flash analyser. */
  paint(tint = 0): Uint8Array {
    const L = this.lcd;
    const out = new Uint8Array(L.w * L.h * 4);
    const T = this.table.tints;
    for (let i = 0; i < L.w * L.h; i++) {
      const d = L.disp[i];
      for (let ch = 0; ch < 3; ch++) {
        const c1 = T[tint * 9 + ch], c2 = T[tint * 9 + 3 + ch], c3 = T[tint * 9 + 6 + ch];
        const v = d <= 0 ? 0 : d < 1 ? c1 * d : d < 2 ? c1 + (c2 - c1) * (d - 1) : c2 + (c3 - c2) * Math.min(1, d - 2);
        out[i * 4 + ch] = Math.round(v * 255);
      }
      out[i * 4 + 3] = 255;
    }
    return out;
  }
}

function memory(): Uint8Array {
  const m = new Uint8Array(MEM_SIZE);
  installPalettes(m);
  installSiltTable(m);
  return m;
}

const strike = { [OE.pulse.strength]: 1 };

describe('Silt: the slow LCD (17 §Silt)', () => {
  it('has 144 pixels along the short side, landscape and portrait, centred', () => {
    const s = new SiltLcd();
    s.resize(16 / 9, 1);
    expect([s.w, s.h]).toEqual([256, 144]);
    s.resize(1, 19.5 / 9);
    expect([s.w, s.h]).toEqual([144, 312]);
    expect(Math.round(s.px(0))).toBe(72);
    expect(Math.round(s.py(0))).toBe(156);
  });

  it('is pure black at rest: nothing in the world shows nothing', () => {
    const w = new World();
    const s = new Silt();
    for (let k = 0; k < 5; k++) s.frame(w.step());
    expect(s.lit()).toBe(0);
    expect(s.lcd.out.every((v) => v === 0)).toBe(true);
  });

  it('shows only a breathing point before the first touch', () => {
    const w = new World();
    w.header[SH.started] = 0;
    w.objs.push({ id: 1, kind: Kind.Pulsar, x: 0.4, y: 0.2 });
    const s = new Silt();
    for (let k = 0; k < 10; k++) s.frame(w.step({ touched: false }));
    expect(s.lit()).toBeGreaterThan(0);
    expect(s.lit()).toBeLessThan(20);
    expect(s.box(0.4, 0.2)).toBe(0);
  });

  it('never refreshes more than 23 rows a tick; a busy screen falls behind', () => {
    const rig = new Rig({ crowd: 12 }, 6.2);
    const s = new Silt();
    let most = 0;
    let behind = 0;
    for (let k = 0; k < 120; k++) {
      s.frame(rig.next());
      most = Math.max(most, s.lcd.refreshed);
      if (s.lcd.waiting > 0) behind++;
    }
    expect(most).toBeLessThanOrEqual(SILT_ROWS_PER_TICK);
    expect(most).toBe(SILT_ROWS_PER_TICK);
    expect(behind).toBeGreaterThan(30);
  }, 30_000);

  it('a whole-screen change rolls down as a band, 23 rows a tick', () => {
    const w = new World();
    const s = new Silt();
    s.frame(w.step());
    // A huge Mass covering the screen appears at once.
    w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 2 });
    s.frame(w.step());
    const lit = (r: number) => {
      let n = 0;
      for (let c = 0; c < s.lcd.w; c++) if (s.lcd.latched[r * s.lcd.w + c] > 0) n++;
      return n;
    };
    let rows = 0;
    for (let r = 0; r < s.lcd.h; r++) if (lit(r) > 0) rows++;
    expect(rows).toBeLessThanOrEqual(SILT_ROWS_PER_TICK);
    expect(rows).toBeGreaterThan(10);
    for (let k = 0; k < 12; k++) s.frame(w.step());
    rows = 0;
    for (let r = 0; r < s.lcd.h; r++) if (lit(r) > 0) rows++;
    expect(rows).toBe(s.lcd.h);
  });

  it('a calm screen keeps up: one small slow Mass never makes the refresh fall behind', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: -0.3, y: 0, r: 0.03 });
    const s = new Silt();
    let behind = 0;
    for (let k = 0; k < 60; k++) {
      w.objs[0].x += 0.002;
      s.frame(w.step());
      behind += s.lcd.waiting;
    }
    expect(behind).toBe(0);
  });

  it('ghosting: light lingers after the object goes, longer with more decay, and always reaches black', () => {
    const fade = (el: number) => {
      const w = new World();
      w.header[SH.elasticity] = el;
      w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.08 });
      const s = new Silt();
      for (let k = 0; k < 20; k++) s.frame(w.step());
      const before = s.box(0, 0);
      w.objs = [];
      let frames = 0;
      for (; frames < 600 && s.lit() > 0; frames++) s.frame(w.step());
      return { before, frames, lit: s.lit() };
    };
    const dry = fade(0.1);
    const wet = fade(0.95);
    expect(dry.before).toBeGreaterThan(8);
    expect(dry.frames).toBeGreaterThan(3); // not instant: the crystal is slow
    expect(wet.frames).toBeGreaterThan(dry.frames * 1.5);
    expect(wet.lit).toBe(0);
  });

  it('in Hold the light hangs', () => {
    const run = (hold: number) => {
      const w = new World();
      w.header[SH.hold] = hold;
      w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.08 });
      const s = new Silt();
      for (let k = 0; k < 20; k++) s.frame(w.step());
      w.objs = [];
      for (let k = 0; k < 45; k++) s.frame(w.step());
      let v = 0;
      for (let i = 0; i < s.lcd.disp.length; i++) v += s.lcd.disp[i];
      return v;
    };
    expect(run(1)).toBeGreaterThan(run(0) * 3 + 20);
  });

  it('pitch → dither pattern: low notes in coarse blobs, high notes in a fine checker', () => {
    expect(pitchPattern(50)).toBe(PAT.cluster);
    expect(pitchPattern(1800)).toBe(PAT.fine);
    const edges = (pitch: number) => {
      const w = new World();
      w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.15, temp: 0 });
      w.vox.push({ id: 1, amp: 0.1, pitch });
      const s = new Silt();
      for (let k = 0; k < 20; k++) s.frame(w.step());
      let n = 0;
      const L = s.lcd;
      const r0 = Math.floor(L.py(0));
      for (let r = r0 - 8; r < r0 + 8; r++) for (let c = Math.floor(L.px(-0.1)); c < Math.floor(L.px(0.1)); c++) if (L.latched[r * L.w + c] !== L.latched[r * L.w + c + 1]) n++;
      return n;
    };
    expect(edges(1600)).toBeGreaterThan(edges(55) * 1.4);
  });

  it('harshness → dither roughness (changes each tick); a clean sound holds still', () => {
    const run = (harsh: number) => {
      const w = new World();
      w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.12, temp: 0 });
      w.vox.push({ id: 1, amp: 0.2, pitch: 220, harsh });
      const s = new Silt();
      for (let k = 0; k < 10; k++) s.frame(w.step());
      const a = s.lcd.shade.slice();
      s.frame(w.step());
      let d = 0;
      for (let i = 0; i < a.length; i++) if (a[i] !== s.lcd.shade[i]) d++;
      return d;
    };
    expect(run(0)).toBe(0);
    expect(run(0.9)).toBeGreaterThan(50);
  });

  it('a kick jolts the crystal: the picture smears down, then settles', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.String, x: -0.4, y: 0, e: { [OE.string.x2]: 0.4, [OE.string.y2]: 0 } });
    const s = new Silt();
    for (let k = 0; k < 20; k++) s.frame(w.step());
    const below = () => {
      const L = s.lcd;
      const r0 = Math.floor(L.py(0));
      let v = 0;
      for (let r = r0 + 1; r <= r0 + 4; r++) for (let c = 0; c < L.w; c++) v += L.disp[r * L.w + c];
      return v;
    };
    const rest = below();
    w.report[RH.lastKickTime] = w.t + (1 / 60) * 48000 - 10;
    w.report[RH.kickLevel] = 1;
    s.frame(w.step());
    expect(below()).toBeGreaterThan(rest + 20);
    w.report[RH.lastKickTime] = -1;
    for (let k = 0; k < 120; k++) s.frame(w.step());
    expect(below()).toBeCloseTo(rest, 3);
  });

  it('keeps a Void core true black, even over matter', () => {
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.2 });
    w.objs.push({ id: 2, kind: Kind.Void, x: 0, y: 0, r: 0.06, e: { [OE.void.core]: 0.06 } });
    const s = new Silt();
    for (let k = 0; k < 20; k++) s.frame(w.step());
    expect(s.box(0, 0, 4)).toBe(0);
    expect(s.box(0.14, 0, 2)).toBeGreaterThan(5);
  });

  it('draws every kind, each by its own shape (07 "Never colour alone")', () => {
    const one = (o: World['objs'][number]) => {
      const w = new World();
      w.objs.push(o);
      const s = new Silt();
      for (let k = 0; k < 15; k++) s.frame(w.step());
      return s;
    };
    const p = one({ id: 1, kind: Kind.Pulse, x: 0, y: 0, r: 0.25, flags: Flag.Strikes, e: strike });
    expect(p.box(0.25, 0, 1)).toBeGreaterThan(0.5);
    expect(p.box(0, 0, 3)).toBe(0);
    const m = one({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.1 });
    expect(m.box(0, 0, 3)).toBeGreaterThan(5);
    const st = one({ id: 1, kind: Kind.String, x: -0.4, y: 0, e: { [OE.string.x2]: 0.4, [OE.string.y2]: 0 } });
    expect(st.box(0, 0, 1)).toBeGreaterThan(1);
    expect(st.box(0, 0.2, 2)).toBe(0);
    const pu = one({ id: 1, kind: Kind.Pulsar, x: 0, y: 0 });
    expect(pu.box(0, 0, 1)).toBeGreaterThan(8);
    expect(pu.box(0.03, 0, 0)).toBeGreaterThan(0);
    const sp = one({ id: 1, kind: Kind.Spark, x: 0, y: 0, flags: Flag.Audible, e: { [OE.spark.life]: 1 } });
    expect(sp.lit()).toBeGreaterThan(0);
    const v = one({ id: 1, kind: Kind.Visitor, x: 0, y: 0 });
    let mint = 0;
    for (let i = 0; i < v.lcd.latchedVis.length; i++) if (v.lcd.latchedVis[i]) mint++;
    expect(mint).toBeGreaterThan(8);
    const vd = one({ id: 1, kind: Kind.Void, x: 0, y: 0, r: 0.05, e: { [OE.void.core]: 0.05, [OE.void.rim]: 1 } });
    expect(vd.box(0, 0, 3)).toBe(0);
    expect(vd.lit()).toBeGreaterThan(10);
  });

  it('settles to black when the sound and the world go quiet', () => {
    const rig = new Rig({}, 6.2);
    const s = new Silt();
    for (let k = 0; k < 60; k++) s.frame(rig.next());
    expect(s.lit()).toBeGreaterThan(200);
    const w = new World();
    for (let k = 0; k < 400; k++) s.frame(w.step());
    expect(s.lit()).toBe(0);
  });

  it('collisions throw small dither specks', () => {
    const w = new World();
    const s = new Silt();
    s.frame(w.step());
    w.event(Evt.collision, 0.2, 0.1, 1);
    s.frame(w.step());
    s.frame(w.step());
    expect(s.box(0.2, 0.1, 6)).toBeGreaterThan(0);
  });
});

describe('Silt tables in Working Memory (rules 8, 9)', () => {
  it('is installed at $B800 and decodes to the built-in table', () => {
    const m = memory();
    const t = newSiltTable();
    readSiltTable(m, t);
    expect(t.fromMemory).toBe(true);
    expect(t.damage).toBe(0);
    expect(m[SILT_BASE]).toBe(0x53);
  });

  it('a damaged row driver gives a dead row or an inverted one; healing brings it back', () => {
    const m = memory();
    const w = new World();
    w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.3 });
    const s = new Silt();
    const row = Math.floor(s.lcd.py(0)) || 72;
    for (let k = 0; k < 20; k++) s.frame(w.step({ memory: m }));
    // Dead row: it stops refreshing; when the Mass leaves, that row keeps the old picture.
    m[SILT_BASE + ST.rows + (row & 255)] = ROW_DEAD;
    w.objs = [];
    for (let k = 0; k < 120; k++) s.frame(w.step({ memory: m }));
    let stale = 0;
    for (let c = 0; c < s.lcd.w; c++) if (s.lcd.disp[row * s.lcd.w + c] > 0) stale++;
    expect(stale).toBeGreaterThan(10);
    expect(s.table.damage).toBe(1);
    // Healed: the row refreshes again and goes black.
    m.set(cleanSiltTable(), SILT_BASE);
    for (let k = 0; k < 200; k++) s.frame(w.step({ memory: m }));
    expect(s.lit()).toBe(0);
    // Inverted row: lit shades swap 1 ↔ 3, black stays black.
    w.objs.push({ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.3, temp: 0 });
    w.vox.push({ id: 1, amp: 0, pitch: 220 });
    for (let k = 0; k < 20; k++) s.frame(w.step({ memory: m }));
    const before = s.lcd.latched.slice(row * s.lcd.w, (row + 1) * s.lcd.w);
    m[SILT_BASE + ST.rows + (row & 255)] = ROW_INVERT;
    for (let k = 0; k < 20; k++) s.frame(w.step({ memory: m }));
    const after = s.lcd.latched.slice(row * s.lcd.w, (row + 1) * s.lcd.w);
    for (let c = 0; c < before.length; c++) expect(after[c]).toBe(before[c] > 0 ? 4 - before[c] : 0);
  }, 30_000);

  it('Corruption reaches the panel only through memory: bytes outside its tables change nothing', () => {
    const run = (poke: boolean) => {
      const m = memory();
      if (poke) {
        m[0x7000 + 9] ^= 0xff;
        m[SILT_BASE + 0x200 + 1] ^= 0xff;
        m[0x9000 + 0x40] ^= 0xff;
      }
      const rig = new Rig({}, 6.2);
      const s = new Silt();
      for (let k = 0; k < 30; k++) s.frame(rig.next({ memory: m }));
      return s.lcd.out.slice();
    };
    const a = run(false);
    const b = run(true);
    let same = true;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) same = false;
    expect(same).toBe(true);
  }, 30_000);

  it('the glitch knob adds stuck pixels, dead rows and inverted bands', () => {
    const run = (glitch: number) => {
      const m = memory();
      m[HDR.videoGlitch] = glitch;
      const rig = new Rig({}, 6.2);
      const s = new Silt();
      for (let k = 0; k < 60; k++) s.frame(rig.next({ memory: m }));
      return s.lcd.out.slice();
    };
    const a = run(0);
    const b = run(255);
    let d = 0;
    for (let i = 0; i < a.length; i += 2) if (a[i] !== b[i]) d++;
    expect(d).toBeGreaterThan(30);
  }, 30_000);

  it('decodes any bytes safely: 23 rows a tick, always (rule 7: the budget never comes from memory)', () => {
    const rig = new Rig({ crowd: 8 }, 6.2);
    const m = memory();
    let seed = 0x5151;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) & 255;
    const s = new Silt();
    let most = 0;
    let bad = 0;
    for (let k = 0; k < 30; k++) {
      for (let i = 0; i < 0x200; i++) m[SILT_BASE + i] = rnd();
      s.frame(rig.next({ memory: m }));
      most = Math.max(most, s.lcd.refreshed);
      for (let i = 0; i < s.lcd.disp.length; i++) if (!(s.lcd.disp[i] >= 0 && s.lcd.disp[i] <= 3)) bad++;
    }
    expect(most).toBeLessThanOrEqual(SILT_ROWS_PER_TICK);
    expect(bad).toBe(0);
  }, 30_000);
});

describe('Silt: the machine', () => {
  it('picks its tint from the Dimension: olive, grey, or the sickly backlight blue', () => {
    expect(tintFor(new Float32Array([0x6c / 255, 0xf0 / 255, 0x8a / 255]))).toBe(0); // Coin Slot: olive
    expect(tintFor(new Float32Array([0.78, 0.78, 0.78]))).toBe(1); // grey
    expect(tintFor(new Float32Array([0x39 / 255, 0xc8 / 255, 1]))).toBe(2); // blue
  });

  it('softens flashes by design: a busy scene, the Bang and a strobe through the panel', () => {
    const run = (rig: Rig, frames: number) => {
      const s = new Silt();
      const a = new FlashAnalyser();
      let flagged = 0;
      for (let k = 0; k < frames; k++) {
        const f = rig.next();
        s.frame(f);
        if (a.pushFrame({ width: s.lcd.w, height: s.lcd.h, data: s.paint() }, f.dt) > a.areaLimit) flagged++;
      }
      return flagged;
    };
    const bangAt = 8 * ((60 / 124) * 4);
    expect(run(new Rig({}, 6.2), 240)).toBe(0);
    expect(run(new Rig({}, bangAt - 0.5), 180)).toBe(0);
    const strobe = run(new Rig({ strobe: true }, 3), 240);
    console.log(`[silt] strobe scene: ${strobe}/240 raw frames over the area limit (Safe Light still follows)`);
  }, 60_000);

  it('builds a frame cheaply on the CPU', () => {
    const rig = new Rig({ crowd: 20 }, 6.2, 1, 19.5 / 9);
    const s = new Silt();
    for (let k = 0; k < 10; k++) s.frame(rig.next());
    const t0 = performance.now();
    const N = 60;
    for (let k = 0; k < N; k++) s.frame(rig.next());
    const ms = (performance.now() - t0) / N;
    console.log(`[silt] build ${ms.toFixed(2)} ms/frame, ${s.lcd.w}×${s.lcd.h}`);
    expect(ms).toBeLessThan(40);
  }, 60_000);

  it('is registered, and reports its 23', () => {
    expect(hasVideoChip(VideoChipId.Silt)).toBe(true);
    const chip = createVideoChip(VideoChipId.Silt);
    expect(chip.descriptor.key).toBe('silt');
    expect(chip.descriptor.units).toBe(23);
    expect(chip.descriptor.resolutionRule).toEqual({ kind: 'short-side', pixels: 144 });
  });
});
