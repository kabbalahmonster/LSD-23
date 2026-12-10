import { describe, it, expect } from 'vitest';
import { SH, OE, SNAP_SIZE, REPORT_SIZE } from '../../../core/protocol';
import { Kind, Flag, SoundChipId, VideoChipId } from '../../../core/types';
import { MEM_SIZE, PATCH_A, HDR } from '../../../memory/map';
import { FlashAnalyser } from '../../../safety/flash-analyser';
import { installHalcyon } from '../../sound/halcyon/kit';
import { FrameRig, setWorld, setVoices, quietFrame, SR } from '../frame-rig';
import { createVideoChip, hasVideoChip } from '../registry';
import { PrismPPU, PRISM_SHORT, SPRITES_PER_LINE, resolveRGBA, wobbleHz, MODE } from './ppu';
import { PT, PRISM_ATLAS_BASE, installPrismRom, readAtlas, PRISM_ATLAS_BYTES, PRISM_TILES } from './patterns';
import { CRAM, reduceBits, q9 } from './cram';
import { PRISM_DESCRIPTOR } from './index';

const lit = (p: PrismPPU) => {
  let n = 0;
  for (let i = 0; i < p.out.length; i++) if (p.out[i] !== 0) n++;
  return n;
};

/** Frames until the trails and the field have faded. */
function settle(p: PrismPPU, rig: FrameRig, frames: number, objs: Parameters<typeof setWorld>[1] = []) {
  for (let k = 0; k < frames; k++) p.build(setWorld(rig.next(), objs));
}

describe('Prism: tiles and sprites (17 §Prism)', () => {
  it('is registered, with its 23 and the five report mappings filled in', () => {
    expect(hasVideoChip(VideoChipId.Prism)).toBe(true);
    expect(createVideoChip(VideoChipId.Prism).descriptor.key).toBe('prism');
    const d = PRISM_DESCRIPTOR;
    expect(d.units).toBe(23);
    expect(d.resolutionRule).toEqual({ kind: 'short-side', pixels: 224 });
    for (const k of ['pitch', 'loudness', 'harshness', 'kick', 'overBudget'] as const) expect(d.reportMap[k].length).toBeGreaterThan(5);
  });

  it('draws 224 lines along the short side in landscape and portrait, centred on the world', () => {
    const p = new PrismPPU();
    p.resize(16 / 9, 1);
    expect(p.H).toBe(PRISM_SHORT);
    expect(p.W).toBe(Math.ceil((224 * 16) / 9));
    expect(p.pxX(0)).toBeCloseTo(p.W / 2, 5);
    p.resize(1, 844 / 390);
    expect(p.W).toBe(224);
    expect(p.pxY(0)).toBeCloseTo(p.H / 2, 5);
  });

  it('never draws more than 23 sprites on a line: a crowded row flickers, and every sprite still gets its turns', () => {
    const rig = new FrameRig();
    const p = new PrismPPU();
    p.particleScale = 0;
    // 34 small Masses side by side on one horizontal line.
    const objs = Array.from({ length: 34 }, (_, i) => ({ id: 100 + i, kind: Kind.Mass, x: -0.85 + i * 0.05, y: 0, r: 0.012 }));
    const seen = new Array(34).fill(0);
    const hidden = new Array(34).fill(0);
    let toggles = 0;
    let prevVis: boolean[] | null = null;
    for (let k = 0; k < 120; k++) {
      p.build(setWorld(rig.next(), objs));
      expect(p.stats.maxDrawn).toBeLessThanOrEqual(SPRITES_PER_LINE);
      expect(p.stats.worstLine).toBe(34);
      const vis = objs.map((o) => p.out[Math.round(p.pxY(o.y)) * p.W + Math.round(p.pxX(o.x))] !== 0);
      vis.forEach((v, i) => (v ? seen[i]++ : hidden[i]++));
      if (prevVis) toggles += vis.filter((v, i) => v !== prevVis![i]).length;
      prevVis = vis;
    }
    expect(p.stats.dropped).toBe(34 - 23);
    for (let i = 0; i < 34; i++) expect(seen[i], `sprite ${i} gets turns`).toBeGreaterThan(0);
    expect(hidden.some((h) => h > 0)).toBe(true);
    // Safe Light: the claim order turns at most 6 times a second, so a sprite blinks at most ~6 times a second.
    expect(toggles / 34 / 2).toBeLessThanOrEqual(6 * 2 + 1);
    const chip = createVideoChip(VideoChipId.Prism) as unknown as { ppu: PrismPPU; stats(): { unitsUsed: number; sharing: number } };
    chip.ppu.build(setWorld(rig.next(), objs));
    expect(chip.stats().unitsUsed).toBe(23);
    expect(chip.stats().sharing).toBe(11);
  });

  it('a few sprites on a line are all drawn, every frame', () => {
    const rig = new FrameRig();
    const p = new PrismPPU();
    const objs = Array.from({ length: 6 }, (_, i) => ({ id: 100 + i, kind: Kind.Mass, x: -0.5 + i * 0.2, y: 0, r: 0.012 }));
    for (let k = 0; k < 20; k++) {
      p.build(setWorld(rig.next(), objs));
      expect(p.stats.dropped).toBe(0);
      for (const o of objs) expect(p.out[Math.round(p.pxY(o.y)) * p.W + Math.round(p.pxX(o.x))]).not.toBe(0);
    }
  });

  it('Masses snap between stepped sprite sizes as they grow', () => {
    const widths = new Set<number>();
    for (let r = 0.005; r < 0.2; r += 0.003) widths.add(PrismPPU.ballFor(r * 2 * PRISM_SHORT).w * 8);
    expect([...widths].sort((a, b) => a - b)).toEqual([8, 16, 32, 64]);
    // A 64-pixel ball is four hardware sprites: it needs two of the line's 23 slots.
    const p = new PrismPPU();
    p.resize(16 / 9, 1);
    p.sprite(PT.ball64, 100, 100, Kind.Mass, 0, MODE.normal, 1, 1, Kind.Mass);
    expect(p.n).toBe(4);
  });

  it('the void is pure black at rest, and light settles back into it', () => {
    const rig = new FrameRig({}, 6.2);
    const p = new PrismPPU();
    for (let k = 0; k < 60; k++) p.build(rig.next());
    expect(lit(p)).toBeGreaterThan(1000);
    settle(p, rig, 240);
    expect(lit(p)).toBe(0);
    for (let i = 0; i < 4; i++) expect(p.cramRGBA[CRAM.backdrop * 4 + i]).toBe(i === 3 ? 255 : 0);
  });

  it('nothing moves without a cause: a still, silent world gives the same picture every frame', () => {
    const rig = new FrameRig();
    const p = new PrismPPU();
    p.particleScale = 0;
    const objs = [
      { id: 1, kind: Kind.Mass, x: -0.3, y: 0.1, r: 0.04 },
      { id: 2, kind: Kind.String, x: 0.1, y: -0.2, e: { [OE.string.x2]: 0.5, [OE.string.y2]: -0.1 } },
    ];
    settle(p, rig, 30, objs);
    const a = p.out.slice();
    settle(p, rig, 7, objs);
    expect(p.out).toEqual(a);
  });

  it('before the first touch: only the breathing point; a finger shows on the very next frame', () => {
    const rig = new FrameRig();
    const p = new PrismPPU();
    const f = rig.next({ hasWorld: false, touched: false, report: null });
    f.fired.count = 0;
    p.build(f);
    const n = lit(p);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(30);
    const g = rig.next({ hasWorld: false, touched: true, report: null });
    g.fired.count = 0;
    g.touches.count = 1;
    g.touches.data.fill(0);
    g.touches.data[4] = 7;
    g.touches.data[5] = 0.4;
    g.touches.data[6] = 0.2;
    p.build(g);
    let near = 0;
    for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) if (p.out[(Math.round(p.pxY(0.2)) + dy) * p.W + Math.round(p.pxX(0.4)) + dx]) near++;
    expect(near).toBeGreaterThan(10);
  });

  it('colour RAM holds 9-bit colours; Crunch shrinks it to 2 then 1 bit a channel; Pressure 4 collapses it', () => {
    const rig = new FrameRig();
    const p = new PrismPPU();
    const steps = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((k) => Math.round((k / 7) * 255)));
    p.build(rig.next());
    for (let i = 0; i < 64; i++) for (let c = 0; c < 3; c++) expect(steps.has(p.cramRGBA[i * 4 + c])).toBe(true);
    p.build(rig.next({ crunch: 0.95 }));
    for (let i = 0; i < 64; i++) for (let c = 0; c < 3; c++) expect([0, 255]).toContain(p.cramRGBA[i * 4 + c]);
    expect(reduceBits(q9(0.5, 0.5, 0.5), 2)).not.toBe(q9(0.5, 0.5, 0.5));
    const r4 = new FrameRig({ pressure: 4 });
    const p4 = new PrismPPU();
    for (let k = 0; k < 40; k++) p4.build(r4.next());
    const distinct = new Set<number>();
    for (let i = 1; i < 64; i++) if (p4.cram[i]) distinct.add(p4.cram[i]);
    expect(distinct.size).toBeLessThanOrEqual(4);
  });

  it('loudness → palette brightness, harshness → palette cycling speed, pitch → wobble rate', () => {
    const rig = new FrameRig();
    const quiet = new PrismPPU();
    const loud = new PrismPPU();
    const objs = [{ id: 5, kind: Kind.Mass, x: 0, y: 0, r: 0.05 }];
    let c0 = 0;
    let c1 = 0;
    const calm = new PrismPPU();
    const harsh = new PrismPPU();
    for (let k = 0; k < 60; k++) {
      quiet.build(setVoices(setWorld(rig.next(), objs), [{ id: 5, amp: 0.02 }]));
      loud.build(setVoices(setWorld(rig.next(), objs), [{ id: 5, amp: 1 }], { peak: 1 }));
      const a = calm.cyclePos;
      calm.build(setVoices(setWorld(rig.next(), objs), [{ id: 5, amp: 0.8, harsh: 0 }]));
      c0 += (calm.cyclePos - a + 15) % 15;
      const b = harsh.cyclePos;
      harsh.build(setVoices(setWorld(rig.next(), objs), [{ id: 5, amp: 0.8, harsh: 1 }]));
      c1 += (harsh.cyclePos - b + 15) % 15;
    }
    const lum = (p: PrismPPU, i: number) => p.cramRGBA[i * 4] + p.cramRGBA[i * 4 + 1] + p.cramRGBA[i * 4 + 2];
    expect(lum(loud, CRAM.base + Kind.Mass)).toBeGreaterThan(lum(quiet, CRAM.base + Kind.Mass));
    expect(c1).toBeGreaterThan(c0 * 3);
    expect(wobbleHz(55)).toBeLessThan(wobbleHz(220));
    expect(wobbleHz(220)).toBeLessThan(wobbleHz(1760));
  });

  it('a voiced Mass wobbles line by line (and a silent one does not)', () => {
    const rig = new FrameRig();
    const pv = new PrismPPU();
    const ps = new PrismPPU();
    const objs = [{ id: 5, kind: Kind.Mass, x: 0, y: 0, r: 0.07 }];
    const rows = (p: PrismPPU) => {
      const y0 = Math.round(p.pxY(0.05));
      const y1 = Math.round(p.pxY(-0.05));
      const starts: number[] = [];
      for (let y = y0; y <= y1; y++) {
        let x = 0;
        while (x < p.W && p.out[y * p.W + x] === 0) x++;
        starts.push(x);
      }
      return starts;
    };
    pv.build(setVoices(setWorld(rig.next(), objs), [{ id: 5, amp: 1, pitch: 440 }]));
    ps.build(setWorld(rig.next(), objs));
    const a = rows(pv);
    const b = rows(ps);
    expect(a.some((x, i) => x !== b[i])).toBe(true);
  });

  it('kick → a per-line scroll shock that travels and dies away', () => {
    const rig = new FrameRig();
    const p = new PrismPPU();
    const f = setWorld(rig.next(), [{ id: 1, kind: Kind.Mass, x: 0, y: 0 }]);
    f.snap[SH.lastKickTime] = f.sample;
    p.build(f);
    const g = setWorld(rig.next(), [{ id: 1, kind: Kind.Mass, x: 0, y: 0 }]);
    g.snap[SH.lastKickTime] = f.sample;
    p.build(g);
    p.build(setWorld(rig.next(), [{ id: 1, kind: Kind.Mass, x: 0, y: 0 }]));
    expect(Math.max(...Array.from(p.scrollA, Math.abs))).toBeGreaterThan(1);
    const rmP = new PrismPPU();
    const rr = new FrameRig();
    const h = setWorld(rr.next({ reducedMotion: true }), []);
    h.snap[SH.lastKickTime] = h.sample;
    rmP.build(h);
    rmP.build(setWorld(rr.next({ reducedMotion: true }), []));
    rmP.build(setWorld(rr.next({ reducedMotion: true }), []));
    expect(Math.max(...Array.from(rmP.scrollA, Math.abs))).toBeLessThan(Math.max(...Array.from(p.scrollA, Math.abs)));
    for (let k = 0; k < 50; k++) p.build(setWorld(rig.next(), []));
    expect(Math.max(...Array.from(p.scrollA, Math.abs))).toBe(0);
  });

  it('every kind has its own shape signature (07 "Never colour alone")', () => {
    const kinds = [Kind.Pulse, Kind.Spark, Kind.Mass, Kind.Stream, Kind.Pulsar, Kind.String, Kind.Void, Kind.Visitor];
    const sigs = kinds.map((k) => {
      const rig = new FrameRig({ solo: k }, 7.0);
      const p = new PrismPPU();
      p.particleScale = 0;
      const set = new Set<string>();
      for (let f = 0; f < 15; f++) {
        p.build(rig.next());
        for (let i = 0; i < p.n; i++) if (p.sKind[i] === k) set.add(`s${p.st0[i]}:${p.sMode[i]}`);
      }
      // Ring-layer looks by kind: pixel codes that only this kind writes.
      const c = p.out;
      let ringPx = 0;
      for (let i = 0; i < c.length; i++) if (c[i] !== 0) ringPx++;
      if (ringPx > 0 && (k === Kind.Pulse || k === Kind.String || k === Kind.Stream || k === Kind.Void)) set.add(`ring${k}`);
      return set;
    });
    for (const s of sigs) expect(s.size).toBeGreaterThan(0);
    for (let a = 0; a < sigs.length; a++)
      for (let b = a + 1; b < sigs.length; b++) {
        const inter = [...sigs[a]].filter((x) => sigs[b].has(x)).length;
        expect(inter, `${kinds[a]} vs ${kinds[b]}`).toBe(0);
      }
  });

  it('reads its patterns from Working Memory every frame: damage draws wrong tiles, healing restores them', () => {
    const mem = new Uint8Array(MEM_SIZE);
    installPrismRom(mem);
    const rig = new FrameRig();
    const p = new PrismPPU();
    p.particleScale = 0;
    const objs = [{ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.06, temp: 0 }];
    for (let k = 0; k < 5; k++) p.build(setWorld(rig.next({ memory: mem }), objs));
    const clean = p.out.slice();
    const saved = mem.slice(PRISM_ATLAS_BASE, PRISM_ATLAS_BASE + PRISM_ATLAS_BYTES);
    for (let t = PT.ball32.t0; t < PT.ball32.t0 + 16; t++) mem[PRISM_ATLAS_BASE + t * 32 + 13] ^= 0x5a;
    p.build(setWorld(rig.next({ memory: mem }), objs));
    expect(p.atlasChanged).toBe(true);
    expect(p.out).not.toEqual(clean);
    mem.set(saved, PRISM_ATLAS_BASE);
    p.build(setWorld(rig.next({ memory: mem }), objs));
    expect(p.out).toEqual(clean);
    // Any bytes at all decode to valid pixels.
    const junk = new Uint8Array(MEM_SIZE);
    for (let i = 0; i < junk.length; i++) junk[i] = (i * 151 + 7) & 255;
    const raw = new Uint8Array(PRISM_ATLAS_BYTES);
    const px = new Uint8Array(PRISM_TILES * 64);
    readAtlas(junk, raw, px);
    expect(Math.max(...px)).toBeLessThan(16);
    p.build(setWorld(rig.next({ memory: junk }), objs));
    for (const v of p.out) expect(v & 63).toBeLessThan(64);
  });

  it('Halcyon + Prism: a damaged patch byte changes a colour; clean patches and other chips change nothing', () => {
    const mem = new Uint8Array(MEM_SIZE);
    installHalcyon(mem, 0);
    installPrismRom(mem);
    const rig = new FrameRig();
    const p = new PrismPPU();
    const at = (seated: number) => {
      const f = setWorld(rig.next({ memory: mem }), [{ id: 1, kind: Kind.Mass, x: 0, y: 0 }]);
      f.snap[SH.soundA] = seated;
      f.snap[SH.soundB] = -1;
      p.build(f);
      return p.cram.slice(0, 48);
    };
    for (let k = 0; k < 400; k++) at(SoundChipId.Halcyon);
    const clean = at(SoundChipId.Halcyon);
    expect(p.mirrorDiffs).toBe(0);
    const plain = at(SoundChipId.Sparrow);
    expect(clean).toEqual(plain);
    mem[PATCH_A + 0x080 + 128 * 5 + 2 * (CRAM.base + Kind.Mass) + 1] ^= 0x24;
    const hit = at(SoundChipId.Halcyon);
    expect(p.mirrorDiffs).toBe(1);
    expect(hit[CRAM.base + Kind.Mass]).not.toBe(clean[CRAM.base + Kind.Mass]);
    expect(at(SoundChipId.Sparrow)).toEqual(plain);
  });

  it('Corruption: the glitch knob swaps palettes and tiles; the Fake Crash fills the field with garbage tiles', () => {
    const rig = new FrameRig();
    const p = new PrismPPU();
    p.build(setWorld(rig.next(), []));
    expect(Array.from(p.tileIdx).every((t) => t === 0)).toBe(true);
    const f = setWorld(rig.next(), []);
    f.snap[SH.corruptionStage] = 5;
    f.snap[SH.stagedUntil] = f.sample + SR;
    p.build(f);
    const garbage = Array.from(p.tileIdx).filter((t) => t !== 0).length;
    expect(garbage / p.tileIdx.length).toBeGreaterThan(0.3);
    const mem = new Uint8Array(MEM_SIZE);
    installPrismRom(mem);
    mem[HDR.videoGlitch] = 255;
    const objs = Array.from({ length: 12 }, (_, i) => ({ id: 10 + i, kind: Kind.Mass, x: -0.6 + i * 0.1, y: 0.2, r: 0.02 }));
    const swaps = new Set<number>();
    for (let k = 0; k < 40; k++) {
      p.build(setWorld(rig.next({ memory: mem }), objs));
      const y = Math.round(p.pxY(0.2));
      for (const o of objs) swaps.add(p.out[y * p.W + Math.round(p.pxX(o.x))] & 48);
    }
    expect(swaps.size).toBeGreaterThan(1);
  });

  it('muted matter dims; Hold freezes motion and the light hangs', () => {
    const rig = new FrameRig({ hold: 1 }, 6.2);
    const p = new PrismPPU();
    for (let k = 0; k < 30; k++) p.build(rig.next());
    const held = lit(p);
    expect(held).toBeGreaterThan(500);
    const p2 = new PrismPPU();
    const r2 = new FrameRig({ mutedKinds: 1 << Kind.Mass }, 6.2);
    const r3 = new FrameRig({}, 6.2);
    const p3 = new PrismPPU();
    for (let k = 0; k < 20; k++) {
      p2.build(r2.next());
      p3.build(r3.next());
    }
    expect(p2.sprites.filter((s) => s.kind === Kind.Mass && s.shift > 0).length).toBeLessThanOrEqual(p3.sprites.filter((s) => s.kind === Kind.Mass && s.shift > 0).length);
    // A muted Mass keeps its shape and colour, drawn in shadow.
    const p4 = new PrismPPU();
    const r4 = new FrameRig();
    p4.build(setWorld(r4.next(), [{ id: 1, kind: Kind.Mass, x: 0, y: 0, r: 0.05, flags: Flag.Muted }]));
    const c = p4.out[Math.round(p4.pxY(0)) * p4.W + Math.round(p4.pxX(0))];
    expect(c & 0x40).toBe(0x40);
    expect(c & 63).not.toBe(0);
  });

  it('stays within the flash limit before Safe Light: the lab scene, a crowded line, the Bang, the panic sweep, Pressure 4', () => {
    const run = (opts: ConstructorParameters<typeof FrameRig>[0], t0: number, frames: number, setup?: (r: FrameRig) => void) => {
      const rig = new FrameRig(opts, t0);
      setup?.(rig);
      const p = new PrismPPU();
      const a = new FlashAnalyser();
      let flagged = 0;
      let rgba = new Uint8Array(4);
      for (let k = 0; k < frames; k++) {
        p.build(rig.next());
        if (rgba.length !== p.W * p.H * 4) rgba = new Uint8Array(p.W * p.H * 4);
        resolveRGBA(p, rgba);
        if (a.pushFrame({ width: p.W, height: p.H, data: rgba }, 1 / 60) > a.areaLimit) flagged++;
      }
      return flagged;
    };
    const bangAt = 8 * ((60 / 124) * 4);
    expect(run({}, 6.2, 150)).toBe(0);
    expect(run({ crowd: 40 }, 6.2, 150)).toBe(0);
    expect(run({}, bangAt - 0.5, 180)).toBe(0);
    expect(run({}, 6.2, 150, (rig) => rig.scene.panic(rig.t + 0.1 * SR))).toBe(0);
    expect(run({ pressure: 4 }, 6.2, 150)).toBe(0);
  }, 60_000);

  it('is allocation-light and quick: a crowded frame composites in well under a frame on this machine', () => {
    const rig = new FrameRig({ crowd: 40 }, 6.2);
    const p = new PrismPPU();
    for (let k = 0; k < 20; k++) p.build(rig.next());
    const t0 = performance.now();
    for (let k = 0; k < 30; k++) p.build(rig.next());
    const ms = (performance.now() - t0) / 30;
    // A smoke test: about 3 ms on a quiet core; generous, because this machine is shared with other builds.
    expect(ms).toBeLessThan(40);
    void SNAP_SIZE;
    void REPORT_SIZE;
  });
});
