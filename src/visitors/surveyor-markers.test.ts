/** Rule 1: the Surveyor's Pulsar is heard, so its markers are seen, by shape as well as colour. */
import { describe, it, expect } from 'vitest';
import { SH, OF, OE, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, EVT_SLOT } from '../core/protocol';
import { Kind } from '../core/types';
import { newPalette } from '../chips/video/palette';
import { VoiceMap } from '../render/events';
import { profileFor } from '../render/quality';
import { NebulaScene, INST_FLOATS } from '../chips/video/nebula/scene';
import { SHAPE } from '../chips/video/nebula/shaders';
import { GlyphRaster, CH } from '../chips/video/glyph/raster';
import type { VideoFrame } from '../chips/video/types';

const MASK = 0b0001_0001_0001_0001; // steps 0, 4, 8, 12
const PLACED = 1 << 4;

function frame(beat: number, placed = 0): VideoFrame {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.time] = 480000;
  s[SH.beat] = beat;
  s[SH.bpm] = 120;
  s[SH.beatsPerBar] = 4;
  s[SH.timeMul] = 1;
  s[SH.started] = 1;
  s[SH.elasticity] = 0.5;
  s[SH.lastKickTime] = -1;
  s[SH.objectCount] = 2;
  const put = (i: number, id: number, kind: number, x: number): number => {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    s[o + OF.id] = id;
    s[o + OF.kind] = kind;
    s[o + OF.x] = x;
    s[o + OF.radius] = 0.025;
    return o;
  };
  put(0, 7, Kind.Pulsar, 0);
  const v = put(1, 9, Kind.Visitor, 0.3);
  s[v + OE.visitor.type] = 1;
  s[v + OE.visitor.target] = 7;
  s[v + OF.e4] = MASK;
  s[v + OF.e5] = placed;
  const voices = new VoiceMap();
  voices.update(null);
  return {
    sample: 480000, time: 10, sampleRate: 48000, dt: 1 / 60, wall: 1, hasWorld: true, snap: s, report: null, voices,
    fired: { count: 0, data: new Float64Array(EVT_SLOT * 4) },
    touches: { count: 0, data: new Float64Array(84), nowMs: 0 },
    firstTouch: { active: false, x: 0, y: 0, age: 0 },
    touched: true, palette: newPalette(),
    screen: { pxW: 1280, pxH: 720, worldW: 16 / 9, worldH: 1, pxPerSu: 720, cssPerSu: 720 },
    crunch: 0.3, quality: profileFor(1), safeLight: true, reducedMotion: false, memory: null,
  };
}

function segs(f: VideoFrame): Float32Array[] {
  const sc = new NebulaScene(64);
  sc.build(f);
  const out: Float32Array[] = [];
  for (let i = 0; i < sc.quads.count; i++) {
    const o = i * INST_FLOATS;
    if ((sc.quads.data[o + 3] | 0) === SHAPE.seg) out.push(sc.quads.data.slice(o, o + INST_FLOATS));
  }
  return out;
}

describe('Surveyor markers', () => {
  it('Nebula: one radial tick per onset on the ring; the lit one is longer and brighter; a placed one gains a crossbar', () => {
    const t = segs(frame(20)); // step 0 is sounding
    expect(t.length).toBe(4);
    const len = (q: Float32Array): number => Math.hypot(q[8] - q[0], q[9] - q[1]);
    expect(len(t[0])).toBeGreaterThan(len(t[1]));
    expect(t[0][7]).toBeGreaterThan(t[1][7]);
    expect(Math.hypot((t[1][0] + t[1][8]) / 2, (t[1][1] + t[1][9]) / 2)).toBeCloseTo(0.085, 4);
    expect(segs(frame(20, PLACED)).length).toBe(5);
  });

  it('Glyph (GPU and Canvas 2D share this raster): o per onset, O on its step, x where the player placed one', () => {
    const count = (f: VideoFrame): Map<number, number> => {
      const r = new GlyphRaster();
      r.build(f);
      const m = new Map<number, number>();
      for (const code of [CH.o, CH.O, CH.x]) m.set(code, 0);
      for (const code of r.code) if (m.has(code)) m.set(code, m.get(code)! + 1);
      return m;
    };
    const plain = count(frame(20));
    expect(plain.get(CH.O)).toBeGreaterThanOrEqual(1);
    expect(plain.get(CH.o)).toBeGreaterThanOrEqual(3);
    expect(count(frame(20, PLACED)).get(CH.x)).toBeGreaterThanOrEqual(1);
  });
});
