import { describe, it, expect } from 'vitest';
import { SNAP_SIZE, EVT_SLOT, EF, Evt, SH, REPORT_SIZE } from '../../core/protocol';
import { SpscRing } from '../../core/channels';
import { EventQueue, VoiceMap } from '../../render/events';
import { FakeScene } from '../../render/fake-scene';
import { profileFor } from '../../render/quality';
import { NebulaScene, INJECTORS } from './nebula/scene';
import { newPalette, readPalette, installPalettes, STYLE_PALETTES } from './palette';
import { PALETTE_BASE, MEM_SIZE } from '../../memory/map';
import type { VideoFrame } from './types';

function frame(snap: Float64Array, report: Float64Array | null, extra: Partial<VideoFrame> = {}): VideoFrame {
  const voices = new VoiceMap();
  voices.update(report);
  return {
    sample: snap[SH.time],
    time: snap[SH.time] / 48000,
    sampleRate: 48000,
    dt: 1 / 60,
    wall: 1,
    hasWorld: true,
    snap,
    report,
    voices,
    fired: { count: 0, data: new Float64Array(EVT_SLOT * 4) },
    touches: { count: 0, data: new Float64Array(84), nowMs: 0 },
    firstTouch: { active: false, x: 0, y: 0, age: 0 },
    touched: true,
    palette: newPalette(),
    screen: { pxW: 1280, pxH: 720, worldW: 16 / 9, worldH: 1, pxPerSu: 720, cssPerSu: 720 },
    crunch: 0.3,
    quality: profileFor(0),
    safeLight: true,
    reducedMotion: false,
    memory: null,
    ...extra,
  };
}

describe('Deferred Flash queue', () => {
  it('fires events when the audible time reaches them, in order', () => {
    const ring = new SpscRing(64, EVT_SLOT, false);
    const q = new EventQueue();
    for (const t of [100, 300, 200]) ring.push([Evt.flash, t, 0, 0, 1, 7, 0, 0, 0, 0]);
    q.drain(ring, 0);
    expect(q.fire(150, 0).count).toBe(1);
    const f = q.fire(300, 0);
    expect(f.count).toBe(2);
    expect([f.data[EF.time], f.data[EVT_SLOT + EF.time]]).toEqual([300, 200]);
    expect(q.size).toBe(0);
  });
  it('fires at once without an audio clock, and gives up waiting after MAX_WAIT_S', () => {
    const q = new EventQueue();
    q.push([Evt.flash, 1e12], 0);
    expect(q.fire(0, 1).count).toBe(0);
    expect(q.fire(0, 5).count).toBe(1);
    q.push([Evt.flash, 5], 0);
    expect(q.fire(NaN, 0).count).toBe(1);
  });
});

describe('Nebula scene builder', () => {
  it('uses at most 23 injectors; beyond that objects share and light goes muddy', () => {
    const fs = new FakeScene({ crowd: 40 });
    const snap = new Float64Array(SNAP_SIZE);
    const rep = new Float64Array(REPORT_SIZE);
    fs.writeSnapshot(48000 * 5, snap);
    fs.writeReport(48000 * 5, rep);
    const sc = new NebulaScene(256);
    sc.build(frame(snap, rep));
    expect(sc.injectorsUsed).toBe(INJECTORS);
    expect(sc.sharing).toBeGreaterThan(20);
    const calm = new NebulaScene(256);
    const fs2 = new FakeScene();
    fs2.writeSnapshot(48000 * 5, snap);
    calm.build(frame(snap, rep));
    expect(calm.injectorsUsed).toBeLessThan(INJECTORS);
    expect(calm.sharing).toBe(0);
  });

  it('draws every kind (rings for Pulses and Beat Rings, quads for the rest) and collects Voids', () => {
    const fs = new FakeScene();
    const snap = new Float64Array(SNAP_SIZE);
    fs.writeSnapshot(48000 * 5, snap);
    const sc = new NebulaScene(256);
    sc.build(frame(snap, null));
    expect(sc.rings.count).toBeGreaterThan(5);
    expect(sc.quads.count).toBeGreaterThan(20);
    expect(sc.g.voidCount).toBe(1);
  });

  it('before the first touch: only the breathing point, no tint', () => {
    const sc = new NebulaScene(256);
    sc.build(frame(new Float64Array(SNAP_SIZE), null, { hasWorld: false, touched: false }));
    expect(sc.g.black).toBe(true);
    expect(sc.quads.count).toBe(1);
    expect(sc.rings.count).toBe(0);
    expect(sc.g.presence).toBe(0);
  });

  it('touch glow appears on the very next frame with no world and no audio', () => {
    const sc = new NebulaScene(256);
    const touches = new Float64Array(84);
    touches[1] = 1;
    touches[4 + 1] = 0.1;
    touches[4 + 2] = 0.2;
    sc.build(frame(new Float64Array(SNAP_SIZE), null, { hasWorld: false, touched: true, touches: { count: 1, data: touches, nowMs: 0 } }));
    expect(sc.quads.count).toBeGreaterThanOrEqual(1);
    expect(sc.quads.data[0]).toBeCloseTo(0.1);
  });
});

describe('palettes in the Shared Zone', () => {
  it('defaults before memory, decodes palette 0, keeps Visitors mint for any bytes', () => {
    const p = newPalette();
    expect(p.fromMemory).toBe(false);
    const mem = new Uint8Array(MEM_SIZE);
    expect(readPalette(mem, p)).toBe(false); // all zero → default
    installPalettes(mem);
    expect(readPalette(mem, p)).toBe(true);
    expect(Math.round(p.accent[0] * 255)).toBe((STYLE_PALETTES[4][1] >> 16) & 255);
    for (let i = 0; i < 96; i++) mem[PALETTE_BASE + i] = (i * 97) & 255;
    readPalette(mem, p);
    expect([p.kinds[21], p.kinds[22], p.kinds[23]].map((v) => Math.round(v * 255))).toEqual([0x7d, 0xff, 0xcf]);
  });
});
