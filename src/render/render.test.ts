import { describe, it, expect } from 'vitest';
import { SharedBlock } from '../core/channels';
import { CK, CKF, CLOCK_F64, CLOCK_I32, SH, OF, OE, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE } from '../core/protocol';
import { Kind } from '../core/types';
import { AudibleClock, audibleSampleAt } from './clock';
import { SnapshotHistory, lerpSnapshot } from './snapshots';
import { AdaptiveQuality, profileFor, probeStartLevel } from './quality';

describe('audible time from the clock block', () => {
  it('extrapolates from the sync point at the sample rate', () => {
    const sync = new Float64Array(CLOCK_F64);
    sync[CKF.perfMs] = 1_000_000;
    sync[CKF.audibleFrame] = 48_000;
    sync[CKF.latencyFrames] = 1_920;
    sync[CKF.sampleRate] = 48_000;
    expect(audibleSampleAt(sync, 1_000_000, true)).toBe(48_000);
    expect(audibleSampleAt(sync, 1_000_500, true)).toBe(72_000);
    // Suspended audio: time stops.
    expect(audibleSampleAt(sync, 1_000_500, false)).toBe(48_000);
    // No sync yet.
    expect(audibleSampleAt(new Float64Array(CLOCK_F64), 5, true)).toBeNaN();
  });

  it('reads the seqlock block, never assumes a sample rate, and does not run backwards on jitter', () => {
    const block = new SharedBlock(CLOCK_I32, CLOCK_F64, false);
    const clock = new AudibleClock(block);
    expect(clock.now(10)).toBeNaN();
    block.store(CK.running, 1);
    block.writeF64(CK.seq, [2_000, 44_100, 0, 44_100]);
    expect(clock.now(3_000)).toBe(88_200);
    expect(clock.sampleRate).toBe(44_100);
    // A re-sync 10 ms behind the extrapolation: hold, don't go backwards.
    block.writeF64(CK.seq, [3_000, 88_200 - 441, 0, 44_100]);
    expect(clock.now(3_000)).toBe(88_200);
    // A large reset is accepted.
    block.writeF64(CK.seq, [3_000, 0, 0, 44_100]);
    expect(clock.now(3_000)).toBe(0);
  });
});

function snap(time: number, objs: Array<{ id: number; kind: number; x: number; y: number; r?: number }>, seq = time): Float64Array {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.seq] = seq;
  s[SH.time] = time;
  s[SH.beat] = time / 24_000;
  s[SH.worldW] = 1.6;
  s[SH.worldH] = 1;
  s[SH.objectCount] = objs.length;
  objs.forEach((o, i) => {
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    s[b + OF.id] = o.id;
    s[b + OF.kind] = o.kind;
    s[b + OF.x] = o.x;
    s[b + OF.y] = o.y;
    s[b + OF.radius] = o.r ?? 0.05;
  });
  return s;
}

describe('snapshot interpolation', () => {
  it('interpolates the two snapshots bracketing the audible time, matched by id', () => {
    const h = new SnapshotHistory();
    h.push(snap(1000, [{ id: 1, kind: Kind.Mass, x: 0, y: 0 }, { id: 2, kind: Kind.Pulse, x: 0, y: 0, r: 0.1 }]));
    // Order changes between snapshots; id 3 is new.
    h.push(snap(1800, [{ id: 3, kind: Kind.Spark, x: 0.4, y: 0 }, { id: 2, kind: Kind.Pulse, x: 0, y: 0, r: 0.3 }, { id: 1, kind: Kind.Mass, x: 0.2, y: -0.1 }]));
    h.push(snap(2600, [{ id: 1, kind: Kind.Mass, x: 0.4, y: -0.2 }]));
    const out = new Float64Array(SNAP_SIZE);
    expect(h.interpolate(1400, out)).toBe(true);
    expect(out[SH.time]).toBe(1400);
    expect(out[SH.objectCount]).toBe(3);
    const m = SNAP_HEADER + 2 * OBJ_STRIDE;
    expect(out[m + OF.id]).toBe(1);
    expect(out[m + OF.x]).toBeCloseTo(0.1);
    expect(out[m + OF.y]).toBeCloseTo(-0.05);
    const p = SNAP_HEADER + 1 * OBJ_STRIDE;
    expect(out[p + OF.radius]).toBeCloseTo(0.2);
    // New object appears where the newer snapshot has it.
    expect(out[SNAP_HEADER + OF.x]).toBe(0.4);
    // Between the second pair.
    h.interpolate(2200, out);
    expect(out[SNAP_HEADER + OF.x]).toBeCloseTo(0.3);
  });

  it('clamps outside the history and uses the newest without a clock', () => {
    const h = new SnapshotHistory();
    const out = new Float64Array(SNAP_SIZE);
    expect(h.interpolate(5, out)).toBe(false);
    h.push(snap(1000, [{ id: 1, kind: Kind.Mass, x: 0, y: 0 }]));
    h.push(snap(2000, [{ id: 1, kind: Kind.Mass, x: 1, y: 0 }]));
    h.interpolate(5000, out);
    expect(out[SNAP_HEADER + OF.x]).toBe(1);
    h.interpolate(10, out);
    expect(out[SNAP_HEADER + OF.x]).toBe(0);
    h.interpolate(NaN, out);
    expect(out[SNAP_HEADER + OF.x]).toBe(1);
  });

  it('ignores duplicate pushes and resets on a backwards jump', () => {
    const h = new SnapshotHistory();
    const s = snap(1000, []);
    expect(h.push(s)).toBe(true);
    expect(h.push(s)).toBe(false);
    h.push(snap(2000, []));
    expect(h.length).toBe(2);
    h.push(snap(10, [], 99));
    expect(h.length).toBe(1);
  });

  it('does not sweep wrapped objects across the screen, and lerps String ends', () => {
    const a = snap(0, [{ id: 1, kind: Kind.Spark, x: 0.79, y: 0 }, { id: 2, kind: Kind.String, x: 0, y: 0 }]);
    const b = snap(100, [{ id: 1, kind: Kind.Spark, x: -0.79, y: 0 }, { id: 2, kind: Kind.String, x: 0, y: 0 }]);
    a[SNAP_HEADER + OBJ_STRIDE + OE.string.x2] = 0;
    b[SNAP_HEADER + OBJ_STRIDE + OE.string.x2] = 0.4;
    const out = new Float64Array(SNAP_SIZE);
    lerpSnapshot(a, b, 0.5, out);
    expect(out[SNAP_HEADER + OF.x]).toBe(-0.79);
    expect(out[SNAP_HEADER + OBJ_STRIDE + OE.string.x2]).toBeCloseTo(0.2);
  });
});

describe('adaptive quality (20 §5)', () => {
  const run = (q: AdaptiveQuality, ms: number, from: number, to: number, fps = 60) => {
    let t = from;
    for (; t < to; t += 1 / fps) q.sample(ms, t);
    return t;
  };

  it('steps down one level per 10 s while over 18 ms, to level 4 and no further', () => {
    const q = new AdaptiveQuality(0);
    run(q, 25, 0, 1.9, 40);
    expect(q.level).toBe(0); // 2 s average not yet available
    run(q, 25, 1.9, 2.1, 40);
    expect(q.level).toBe(1);
    run(q, 25, 2.1, 11.9, 40);
    expect(q.level).toBe(1); // waits 10 s between changes
    run(q, 25, 11.9, 12.2, 40);
    expect(q.level).toBe(2);
    run(q, 25, 12.2, 60, 40);
    expect(q.level).toBe(4);
  });

  it('does not step down at exactly 18 ms or with a short spike', () => {
    const q = new AdaptiveQuality(0);
    run(q, 18, 0, 30);
    expect(q.level).toBe(0);
    let t = run(q, 14, 30, 40);
    for (let i = 0; i < 10; i++, t += 1 / 60) q.sample(60, t); // one 160 ms hitch
    run(q, 14, t, 50);
    expect(q.level).toBe(0);
  });

  it('steps back up after 60 s under 12 ms', () => {
    const q = new AdaptiveQuality(2);
    run(q, 10, 0, 61.5);
    expect(q.level).toBe(2);
    run(q, 10, 61.5, 62.5);
    expect(q.level).toBe(1);
    // 12–18 ms is a dead band: no change either way.
    const r = new AdaptiveQuality(2);
    run(r, 15, 0, 200);
    expect(r.level).toBe(2);
  });

  it('backs off when a step up has to be undone', () => {
    const q = new AdaptiveQuality(1, { backoff: true });
    let t = run(q, 8, 0, 63);
    expect(q.level).toBe(0);
    t = run(q, 30, t, t + 12);
    expect(q.level).toBe(1);
    // Now it needs 120 s under 12 ms, not 60.
    const t2 = run(q, 8, t, t + 100);
    expect(q.level).toBe(1);
    run(q, 8, t2, t2 + 30);
    expect(q.level).toBe(0);
  });

  it('profiles follow the ladder', () => {
    const p = [0, 1, 2, 3, 4].map(profileFor);
    expect(p[0].renderScale).toBe(1);
    expect(p[1].renderScale).toBe(0.75);
    expect(p[2].fluidShort).toBe(p[1].fluidShort / 2);
    expect(p[2].particles).toBe(p[1].particles / 2);
    expect(p[3].renderScale).toBe(0.5);
    expect(p[3].bloomSimple).toBe(true);
    expect(p[4].particles).toBe(0);
    expect(p[4].fluidShort).toBeLessThan(p[3].fluidShort);
  });

  it('probes a sensible start', () => {
    expect(probeStartLevel({ renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070)' })).toBe(0);
    expect(probeStartLevel({ renderer: 'Apple M2' })).toBe(0);
    expect(probeStartLevel({ renderer: 'Adreno (TM) 740' })).toBe(1);
    expect(probeStartLevel({ renderer: 'Mesa DRI Intel(R) HD Graphics 4400 (HSW GT2)' })).toBe(3);
    expect(probeStartLevel({ renderer: 'Google SwiftShader' })).toBe(4);
    expect(probeStartLevel({ renderer: 'Mali-G52' })).toBe(2);
  });
});
