/** Rule 1: the Saucer's beam is heard as a rising sweep, so it is seen, by shape as well as colour. */
import { describe, it, expect } from 'vitest';
import { SH, OF, OE, SNAP_SIZE, SNAP_HEADER, OBJ_STRIDE, EVT_SLOT } from '../../core/protocol';
import { Kind } from '../../core/types';
import { VState, Visitor } from '../../visitors/types';
import { newPalette } from './palette';
import { VoiceMap } from '../../render/events';
import { profileFor } from '../../render/quality';
import { NebulaScene, INST_FLOATS } from './nebula/scene';
import { SHAPE } from './nebula/shaders';
import { GlyphRaster, CH } from './glyph/raster';
import type { VideoFrame } from './types';

function frame(state: number, sweep: number): VideoFrame {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.time] = 480000;
  s[SH.beat] = 20;
  s[SH.bpm] = 120;
  s[SH.beatsPerBar] = 4;
  s[SH.timeMul] = 1;
  s[SH.started] = 1;
  s[SH.elasticity] = 0.5;
  s[SH.lastKickTime] = -1;
  s[SH.objectCount] = 2;
  const put = (i: number, id: number, kind: number, x: number, y: number): number => {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    s[o + OF.id] = id;
    s[o + OF.kind] = kind;
    s[o + OF.x] = x;
    s[o + OF.y] = y;
    s[o + OF.radius] = 0.025;
    return o;
  };
  put(0, 7, Kind.Mass, 0, 0);
  const v = put(1, 9, Kind.Visitor, 0, 0.2);
  s[v + OE.visitor.type] = Visitor.Saucer;
  s[v + OE.visitor.state] = state;
  s[v + OE.visitor.target] = 7;
  s[v + OF.e4] = sweep;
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

const codes = (f: VideoFrame, code: number): { row: number; n: number } => {
  const r = new GlyphRaster();
  r.build(f);
  let n = 0;
  let row = -1;
  r.code.forEach((c, i) => {
    if (c === code) {
      n++;
      row = Math.floor(i / r.cols);
    }
  });
  return { row, n };
};

describe('the Saucer beam', () => {
  it('Nebula: two cone edges and a bar, only while Scanning; the bar climbs from the target to the Saucer', () => {
    expect(segs(frame(VState.Hovering, 0)).length).toBe(0);
    const low = segs(frame(VState.Scanning, 0.1));
    const high = segs(frame(VState.Scanning, 0.8));
    expect(low.length).toBe(3);
    expect(high[2][1]).toBeGreaterThan(low[2][1]);
    const w = (q: Float32Array): number => Math.hypot(q[8] - q[0], q[9] - q[1]);
    expect(w(high[2])).toBeLessThan(w(low[2])); // the bar narrows with the cone
  });

  it('Glyph (GPU and Canvas 2D share this raster): a cone of / and \\ with a row of = climbing', () => {
    expect(codes(frame(VState.Hovering, 0), CH.eq).n).toBe(0);
    expect(codes(frame(VState.Scanning, 0.5), CH.slash).n + codes(frame(VState.Scanning, 0.5), CH.back).n).toBeGreaterThan(0);
    const low = codes(frame(VState.Scanning, 0.05), CH.eq);
    const high = codes(frame(VState.Scanning, 0.9), CH.eq);
    expect(low.n).toBeGreaterThan(0);
    expect(high.n).toBeGreaterThan(0);
    expect(high.row).toBeLessThan(low.row); // rows count down from the top of the screen
  });
});
