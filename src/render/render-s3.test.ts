/** Session 3 host logic: the Threshold chip plan and the Déjà vu ring. */
import { describe, it, expect } from 'vitest';
import { SH, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, OF, EVT_SLOT, EF, Evt } from '../core/protocol';
import { VideoChipId } from '../core/types';
import { MEM_SIZE, STYLE_A, STYLE_B } from '../memory/map';
import { ChipPlan, STYLE_VIDEO_OFFSET, pairChips } from './chip-plan';
import { GpuPacer, PACER_WATCHDOG_S, PACER_BACKLOG_S, maxInFlight } from './pacer';
import { AdaptiveQuality } from './quality';
import { DejaVuRing } from './dejavu';
import { FakeScene } from './fake-scene';

const has = (id: number) => id === VideoChipId.Nebula || id === VideoChipId.Glyph;

function snapAt(beat: number, t: number, pair: boolean): Float64Array {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.bpm] = 120;
  s[SH.beatsPerBar] = 4;
  s[SH.sampleRate] = 48000;
  s[SH.beat] = beat;
  s[SH.threshold] = t;
  s[SH.video] = VideoChipId.Nebula;
  if (pair) {
    s[SH.thresholdA] = 3;
    s[SH.thresholdB] = 9;
  }
  return s;
}

function mem(a: number, b: number): Uint8Array {
  const m = new Uint8Array(MEM_SIZE);
  m[STYLE_A + STYLE_VIDEO_OFFSET] = a;
  m[STYLE_B + STYLE_VIDEO_OFFSET] = b;
  return m;
}

describe('Threshold between Dimensions with different video chips', () => {
  it('reads the pair chips from the Style slots, only while a pair is set', () => {
    expect(pairChips(snapAt(0, 0.5, true), mem(0, 3))).toEqual([0, 3]);
    expect(pairChips(snapAt(0, 0.5, false), mem(0, 3))).toEqual([-1, -1]);
    expect(pairChips(snapAt(0, 0.5, true), mem(7, 10))).toEqual([0, 3]); // decoded b % 7
  });

  it('dissolves on a capable device: both chips, band at the Threshold position', () => {
    const p = new ChipPlan(0);
    const m = mem(VideoChipId.Nebula, VideoChipId.Glyph);
    let o = p.update(snapAt(0, 0, true), true, m, 0, false, has);
    expect(o.primary).toBe(0);
    expect(o.secondary).toBe(-1);
    o = p.update(snapAt(0, 0.4, true), true, m, 0, false, has);
    expect(o.primary).toBe(VideoChipId.Nebula);
    expect(o.secondary).toBe(VideoChipId.Glyph);
    expect(o.mix).toBeCloseTo(0.4);
    o = p.update(snapAt(0, 1, true), true, m, 0, false, has);
    expect(o.primary).toBe(VideoChipId.Glyph);
    expect(o.secondary).toBe(-1);
    expect(o.thresholdCut).toBe(true); // no boot screen for a crossing
  });

  it('cuts on a bar line on a weak device', () => {
    const p = new ChipPlan(0);
    const m = mem(VideoChipId.Nebula, VideoChipId.Glyph);
    let o = p.update(snapAt(1, 0.2, true), true, m, 0, true, has);
    expect(o.primary).toBe(0);
    expect(o.secondary).toBe(-1);
    // Past the middle mid-bar: still A until the next bar line.
    o = p.update(snapAt(1.5, 0.7, true), true, m, 0, true, has);
    expect(o.primary).toBe(0);
    o = p.update(snapAt(3.9, 0.7, true), true, m, 0, true, has);
    expect(o.primary).toBe(0);
    o = p.update(snapAt(4.01, 0.7, true), true, m, 0, true, has);
    expect(o.primary).toBe(VideoChipId.Glyph);
    expect(o.thresholdCut).toBe(true);
  });

  it('follows the installed chip (SH.video) without a pair, and ignores unbuilt chips', () => {
    const p = new ChipPlan(0);
    expect(p.update(snapAt(0, 0, false), true, null, VideoChipId.Glyph, false, has).primary).toBe(VideoChipId.Glyph);
    expect(p.update(snapAt(0, 0, false), true, null, VideoChipId.Prism, false, has).primary).toBe(VideoChipId.Glyph);
    // Same chip on both sides: no dissolve.
    const o = p.update(snapAt(0, 0.5, true), true, mem(3, 3), 3, false, has);
    expect(o.secondary).toBe(-1);
  });
});

describe('Déjà vu: the last bar of light', () => {
  it('keeps the last bar in a preallocated ring and replays it one bar late', () => {
    const r = new DejaVuRing();
    const sc = new FakeScene();
    const s = new Float64Array(SNAP_SIZE);
    const sr = 48000;
    const bar = sc.spBar;
    let t = 10 * sr;
    for (let i = 0; i < 60 * 4; i++) {
      sc.writeSnapshot(t, s);
      r.record(s, t);
      t += sr / 60;
    }
    const [a, b] = r.span();
    expect(b - a).toBeGreaterThan(bar);
    r.trigger(t, bar);
    expect(r.strength(t)).toBe(0);
    expect(r.strength(t + bar * 0.5)).toBe(1);
    const out = new Float64Array(SNAP_SIZE);
    expect(r.ghostAt(t + bar * 0.25, out)).toBe(true);
    // The ghost shows the world one bar earlier: compare with the scene written at that time.
    const ref = new Float64Array(SNAP_SIZE);
    sc.writeSnapshot(t + bar * 0.25 - bar, ref);
    expect(out[SH.time]).toBeCloseTo(t + bar * 0.25 - bar, 0);
    const n = ref[SH.objectCount] | 0;
    let maxErr = 0;
    for (let i = 0; i < n; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (out[o + OF.id] !== ref[o + OF.id]) continue;
      maxErr = Math.max(maxErr, Math.abs(out[o + OF.x] - ref[o + OF.x]));
    }
    expect(maxErr).toBeLessThan(0.02);
    // After the bar it's over.
    expect(r.strength(t + bar * 1.01)).toBe(0);
  });

  it('replays the events of the bar before to the ghost', () => {
    const r = new DejaVuRing();
    const s = new Float64Array(SNAP_SIZE);
    s[SH.bpm] = 120;
    s[SH.beatsPerBar] = 4;
    s[SH.sampleRate] = 48000;
    const bar = 96000;
    for (let t = 0; t <= bar * 1.2; t += 800) r.record(s, t);
    const ev = new Float64Array(EVT_SLOT);
    ev[EF.type] = Evt.flash;
    ev[EF.time] = 0.5 * bar;
    r.recordEvents(ev, 1);
    r.trigger(bar, bar);
    const out = new Float64Array(SNAP_SIZE);
    let got = 0;
    for (let t = bar; t < 2 * bar; t += 800) {
      r.ghostAt(t, out);
      got += r.fired.count;
    }
    expect(got).toBe(1);
  });
});

describe('the Threshold pair from the snapshot', () => {
  it('prefers the published chips (id + 1) over the live Style bytes, so damage cannot flip the picture', () => {
    const s = snapAt(0, 0.5, true);
    s[SH.thresholdChipA] = VideoChipId.Glyph + 1;
    s[SH.thresholdChipB] = VideoChipId.Nebula + 1;
    expect(pairChips(s, mem(5, 6))).toEqual([VideoChipId.Glyph, VideoChipId.Nebula]);
    expect(pairChips(s, null)).toEqual([VideoChipId.Glyph, VideoChipId.Nebula]);
    s[SH.thresholdA] = -1;
    expect(pairChips(s, mem(5, 6))).toEqual([-1, -1]);
  });
});

/** A fake GL: fences signal when the test says so. */
class FakeFences {
  readonly SYNC_GPU_COMMANDS_COMPLETE = 1;
  readonly SYNC_STATUS = 2;
  readonly SIGNALED = 3;
  live: { done: boolean }[] = [];
  fenceSync() {
    const s = { done: false };
    this.live.push(s);
    return s as unknown as WebGLSync;
  }
  getSyncParameter(s: WebGLSync) {
    return (s as unknown as { done: boolean }).done ? this.SIGNALED : 0;
  }
  deleteSync(s: WebGLSync | null) {
    this.live = this.live.filter((x) => x !== (s as unknown));
  }
  flush() {}
}

describe('GPU back-pressure (rule 2: a slow GPU must not starve input)', () => {
  it('never skips on a healthy GPU, even when fences read a couple of ticks late', () => {
    const gl = new FakeFences();
    const p = new GpuPacer();
    let t = 0;
    for (let i = 0; i < 600; i++, t += 1 / 60) {
      if (gl.live.length > 2) gl.live[0].done = true; // status comes back 2 ticks late
      expect(p.behind(gl, t)).toBe(false);
      p.mark(gl, t);
    }
    expect(gl.live.length).toBeLessThanOrEqual(3);
  });

  it('never skips on a healthy 90 or 120 Hz phone whose fences read three ticks late (Session 6: the soft, zoomed look)', () => {
    for (const hz of [90, 120]) {
      const gl = new FakeFences();
      const p = new GpuPacer();
      let t = 0;
      for (let i = 0; i < hz * 10; i++, t += 1 / hz) {
        if (gl.live.length > 3) gl.live[0].done = true; // status comes back 3 ticks late
        expect(p.behind(gl, t)).toBe(false);
        p.mark(gl, t);
      }
    }
  });

  it('holds submissions when the GPU drains slower than rAF, so the queue stays bounded', () => {
    const gl = new FakeFences();
    const p = new GpuPacer();
    let drawn = 0;
    const FRAME_S = 0.3; // the GPU finishes one frame per 300 ms; rAF ticks at 60 Hz for 30 s
    let nextDone = FRAME_S;
    let worst = 0;
    for (let i = 0, t = 0; i < 1800; i++, t = i / 60) {
      if (t >= nextDone && gl.live.length) {
        gl.live[0].done = true;
        nextDone = t + FRAME_S;
      }
      if (!p.behind(gl, t)) {
        p.mark(gl, t);
        drawn++;
      }
      worst = Math.max(worst, gl.live.length);
    }
    expect(worst).toBeLessThanOrEqual(Math.ceil(PACER_BACKLOG_S * 60) + 1); // at most ~75 ms of frames queued, before the first fence reads back
    expect(drawn).toBeLessThan(30 / FRAME_S + 5); // never more frames than the GPU can finish
    expect(drawn).toBeGreaterThan(20); // and the picture keeps moving, with some rest
    expect(p.fenceMs).toBeGreaterThan(150);
    expect(gl.live.length).toBeLessThanOrEqual(maxInFlight(p.fenceMs));
  });

  it('a stuck fence never freezes the picture; fences that never signal switch the pacer off', () => {
    const gl = new FakeFences();
    const p = new GpuPacer();
    let t = 0;
    for (let i = 0; i < 3; i++, t += 1 / 60) p.mark(gl, t);
    expect(p.behind(gl, t + 0.1)).toBe(true);
    expect(p.behind(gl, PACER_WATCHDOG_S + 1)).toBe(false);
    expect(p.disabled).toBe(true);
    expect(gl.live.length).toBe(0);
  });
});

describe('adaptive quality on very slow frames', () => {
  it('seconds per frame: straight to the lowest level within one window', () => {
    const q = new AdaptiveQuality(1);
    q.set(1, 0);
    let t = 0;
    while (t < 4) q.sample(1900, (t += 1.9));
    expect(q.level).toBe(4);
  });

  it('20 fps steps down one level per window, without waiting out the 10 s gap', () => {
    const q = new AdaptiveQuality(0);
    q.set(0, 0);
    let t = 0;
    for (; t < 2.2; t += 0.06) q.sample(60, t);
    expect(q.level).toBe(1);
    for (; t < 4.4; t += 0.06) q.sample(60, t);
    expect(q.level).toBe(2);
  });

  it('a compile hitch inside a healthy window does not step down', () => {
    const q = new AdaptiveQuality(0);
    q.set(0, 0);
    let t = 0;
    for (; t < 1; t += 1 / 60) q.sample(10, t);
    q.sample(500, t);
    for (; t < 5; t += 1 / 60) q.sample(10, t);
    expect(q.level).toBe(0);
  });
});

describe('the fake scene stages a Fake Crash (lab E, browser Safe Light scenes)', () => {
  it('carries SH.stagedUntil from the next downbeat for the bars asked, and 0 outside it', () => {
    const sc = new FakeScene();
    const bar = sc.spBar;
    const s = new Float64Array(SNAP_SIZE);
    const start = sc.crashSoon(2.5 * bar, 2);
    expect(start).toBeCloseTo(3 * bar, 3);
    const at = (t: number) => {
      sc.writeSnapshot(t, s);
      return s[SH.stagedUntil];
    };
    expect(at(2.9 * bar)).toBe(0);
    expect(at(start)).toBeCloseTo(5 * bar, 3);
    expect(at(4.99 * bar)).toBeCloseTo(5 * bar, 3);
    expect(at(5.01 * bar)).toBe(0);
    expect(sc.stagedUntilAt(6 * bar)).toBe(0);
    // 1 or 2 bars, as the Corruption engine stages it.
    sc.crashSoon(9.2 * bar, 7);
    expect(sc.stagedUntilAt(10.5 * bar)).toBeCloseTo(12 * bar, 3);
  });
});
