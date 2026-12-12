/**
 * Horizon's CPU side, per frame: turn the interpolated world, the fired events and the Chip Report
 * into flat-shaded triangles (view space) and the floor's sources (ripples, light pools, sags).
 * No GL here, so it can be unit-tested. Allocation-free in steady state.
 *
 * ITS 23 (rule 7): polygons per object. Every object is drawn with exactly 23 facets, never more and
 * never fewer. They are conserved: a facet is either in place on the body, or loose (an orbiting
 * mote, a shard thrown by a collision, a segment fallen to the floor), and loose facets always come
 * back. Pressure takes facets off every body (17: "Objects lose polygons"), so a big object stuck
 * with the same 23 looks crude; the facets it lost still circle it, or lie on the floor beneath it.
 *
 * How it shows the sound (17 §How each chip shows the sound):
 *   pitch     → ripple height across the floor (and wavelength: low notes roll long and low)
 *   loudness  → glow and fog (objects light the floor; the fog and the horizon glow with the mix)
 *   harshness → polygon jitter
 *   kick      → the floor heaves
 *   over budget → objects lose polygons
 *
 * The camera (26, N1): the scene works in SCREEN su, because the play plane is the image plane (camera.ts), so a
 * frame is first scaled by the zoom (chip-camera.ts ScreenFrame). What it keeps between frames in screen su (ripples,
 * debris, the kick's and the panic sweep's origins) is carried with the camera each frame; shock rings are kept in
 * anchored world su. World lengths (Beat Ring spacing, the shock and panic radii) take the zoom; the floor's grid
 * scrolls and scales with the camera (`grid`, read by the floor shader). The horizon itself stays put: it's at
 * infinity, and the camera only translates.
 *
 * The seam (26 N1: wavefronts wrap with the field): a Pulsar's Beat Rings are drawn again at each copy across the
 * field's seam that reaches the view (extra floor-shader entries, each clipped to its cell), and a Pulse's floor
 * ripple likewise (not clipped: the floor's sources have no room for a cell). A Pulse's crest keeps its 23 facets
 * (rule 7): each facet stands at the one copy where it's nearest the screen, so a ring crossing the seam shows its
 * facets on both sides and never more than 23. The Bang centres on Home (world 0, 0), where the World throws matter
 * from, at its world size; its bloom, flash and RGB split stay screen-wide.
 */
import { VState, Visitor } from '../../../visitors/types';
import { SH, OF, OE, EF, Evt, EVT_SLOT, RH, VF, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, TS } from '../../../core/protocol';
import { Kind, Flag, Role } from '../../../core/types';
import { HDR } from '../../../memory/map';
import type { ScreenInfo, VideoFrame } from '../types';
import { drawStreamEnergy, drawEnergyFx, type EnergySink } from '../energy-shapes';
import { harshStep, sharingIds, sharingTurn, sharingLit, rankOf, interferencePartners, interferenceFactor, snapSpacing, holdLook, PANIC_SPEED, hiveLive, hiveCellPos, swarmMote } from '../shared';
import { HorizonCamera, FOCAL, T_OBJ_MAX, T_FLOOR_MAX, FLOOR_CELL } from './camera';
import { ShockRings, isAnnihilation } from '../shock';
import { FACETS, MESH, MESH_COUNT, MESH_FLOATS, REST_BODY, readHorizonRom } from './mesh';
import { CameraTrack, ScreenFrame, zoomOf } from '../chip-camera';
import { homeInView, seamCell, seamImages } from '../view-anchor';

/** Floats per vertex: x, y, z (view), r, g, b, fog cap, unused. */
export const VERT_FLOATS = 8;
/**
 * OWNER'S KNOB: Horizon's ambient light (the fog, the sky glow above the horizon and the floor grid),
 * as a multiplier. 1 is the look as built. Horizon reads brighter than the other chips: on the video
 * crawl's scene about 76% of pixels are lit (Nebula 42%); see docs/PEAT-RUN.md for the measured table.
 * Lower it to darken the landscape without touching the matter on it. Measured on that scene at quality
 * 3: 1 → 76% lit, mean luminance 0.21; 0.6 → 66% lit, 0.17 (the rest is the floor lit by matter and
 * Pulses, which this leaves alone). Nebula: 42%, 0.13.
 * Measure with: node tools/peat/record.mjs --chips horizon,nebula --scenes crawl --q 3 --no-video
 */
export const HORIZON_AMBIENT = 1;
/** Floor sources (ripples, sags, light discs) and light pools: uniform array sizes. */
export const MAX_SOURCES = 24;
export const MAX_LIGHTS = 16;
export const MAX_PULSARS = 8;
/** Floor-shader Beat Ring entries: up to MAX_PULSARS Pulsars, plus their copies across the field's seam. */
export const MAX_PULSAR_SLOTS = 16;
/** Source types (floor vertex shader). */
export const SRC = { ring: 0, standing: 1, sag: 2, disc: 3 } as const;
/** Facets lost from every body at each Pressure stage (index = stage). */
export const PRESSURE_LOSS = [0, 0, 4, 8, 13] as const;
/** A body never keeps fewer than this many facets in place. */
export const MIN_BODY = 3;
/** Evenly spread loss order for the line kinds (rings and ribbons get gappy all round, not on one side). */
const SPREAD = [0, 12, 6, 18, 3, 15, 9, 21, 1, 13, 7, 19, 4, 16, 10, 22, 2, 14, 8, 20, 5, 17, 11];
/** Seconds a thrown shard is out before it is home again. */
export const SHARD_RETURN_S = 1.15;
const MARKER_SU = 0.085; // MIRRORS VT.markerSu (src/visitors), as nebula/scene.ts and glyph/raster.ts do
const MAX_OBJ = 256;
const RIPPLE_CAP = 40;
const DEBRIS_FLOATS = 12;

/** Loose-facet behaviour by kind. */
const enum Loose {
  Orbit = 0,
  Fall = 1,
  Sink = 2,
}

export class TriBuffer {
  data: Float32Array;
  /** Vertices written. */
  n = 0;
  constructor(readonly capTris: number) {
    this.data = new Float32Array(capTris * 3 * VERT_FLOATS);
  }
  get tris(): number {
    return (this.n / 3) | 0;
  }
  clear(): void {
    this.n = 0;
  }
  full(k = 1): boolean {
    return this.n + 3 * k > this.capTris * 3;
  }
  vert(x: number, y: number, z: number, r: number, g: number, b: number, fog: number): void {
    const o = this.n * VERT_FLOATS;
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = r;
    d[o + 4] = g;
    d[o + 5] = b;
    d[o + 6] = fog;
    d[o + 7] = 0;
    this.n++;
  }
}

/** Floor sources and light pools, as the floor shader reads them. Weakest is replaced when full. */
export class SourceList {
  readonly a = new Float32Array(MAX_SOURCES * 4);
  readonly b = new Float32Array(MAX_SOURCES * 4);
  readonly c = new Float32Array(MAX_SOURCES * 4);
  n = 0;
  clear(): void {
    this.n = 0;
  }
  /** ox, oy (screen su), R, w | height amp, light amp, type, kind | ext, phase, λ. */
  push(ox: number, oy: number, R: number, w: number, hAmp: number, lAmp: number, type: number, kind: number, ext = 0, phase = 0, lam = 0): void {
    let i = this.n;
    const weight = Math.abs(hAmp) * 20 + lAmp;
    if (i >= MAX_SOURCES) {
      let wi = -1;
      let ww = weight;
      for (let k = 0; k < MAX_SOURCES; k++) {
        const kw = Math.abs(this.b[k * 4]) * 20 + this.b[k * 4 + 1];
        if (kw < ww) {
          ww = kw;
          wi = k;
        }
      }
      if (wi < 0) return;
      i = wi;
    } else this.n++;
    const o = i * 4;
    this.a[o] = ox;
    this.a[o + 1] = oy;
    this.a[o + 2] = R;
    this.a[o + 3] = Math.max(1e-4, w);
    this.b[o] = hAmp;
    this.b[o + 1] = lAmp;
    this.b[o + 2] = type;
    this.b[o + 3] = kind;
    this.c[o] = ext;
    this.c[o + 1] = phase;
    this.c[o + 2] = lam;
    this.c[o + 3] = 0;
  }
}

export class LightList {
  readonly a = new Float32Array(MAX_LIGHTS * 4);
  readonly b = new Float32Array(MAX_LIGHTS * 4);
  n = 0;
  clear(): void {
    this.n = 0;
  }
  push(x: number, y: number, z: number, r3: number, r: number, g: number, b: number, I: number): void {
    if (!(I > 0.004)) return;
    let i = this.n;
    if (i >= MAX_LIGHTS) {
      let wi = -1;
      let ww = I;
      for (let k = 0; k < MAX_LIGHTS; k++) {
        const kw = this.b[k * 4 + 3];
        if (kw < ww) {
          ww = kw;
          wi = k;
        }
      }
      if (wi < 0) return;
      i = wi;
    } else this.n++;
    const o = i * 4;
    this.a[o] = x;
    this.a[o + 1] = y;
    this.a[o + 2] = z;
    this.a[o + 3] = Math.max(1e-4, r3);
    this.b[o] = r * I;
    this.b[o + 1] = g * I;
    this.b[o + 2] = b * I;
    this.b[o + 3] = I;
  }
}

/** Per-object state that persists between frames (orientation, loose facets, shards, flashes). */
export class ObjState {
  id = -1;
  stamp = 0;
  /** Orientation quaternion (x, y, z, w). */
  readonly q = new Float64Array([0, 0, 0, 1]);
  /** 0 = facet in place, 1 = loose. Eases toward its target. */
  readonly detach = new Float32Array(FACETS);
  /** Facet loss order (indices of facets that sit in place at rest, first lost first). */
  readonly order = new Uint8Array(FACETS);
  orderN = 0;
  orderKind = -1;
  throwT = -10;
  throwMask = 0;
  throwDist = 0;
  /** Facets loose by Pressure or by design (not counting thrown shards), as a bitmask. */
  pmask = 0;
  readonly throwDir = new Float64Array(3);
  flash = 0;
  flare = 0;
  morph = 0;
  seed = 0;
  reset(id: number): void {
    this.id = id;
    this.q.set([0, 0, 0, 1]);
    this.detach.fill(0);
    this.orderKind = -1;
    this.throwT = -10;
    this.throwMask = 0;
    this.pmask = 0;
    this.flash = 0;
    this.flare = 0;
    this.morph = 0;
    this.seed = hash01(id * 7.31 + 0.5);
  }
}

/** Field-wide values for the GPU passes. */
export interface HorizonGlobals {
  /** Before the first touch: only the breathing point. */
  black: boolean;
  presence: number;
  energy: number;
  fog: [number, number, number];
  fogDensity: number;
  /** Diffuse "sky light" on the floor's heave (colour × intensity). */
  sky: [number, number, number];
  /** Faint grid glow (presence × tint). */
  grid: [number, number, number];
  /** Kick: the whole floor lifts (su on screen). */
  lift: number;
  bloom: number;
  /** Bloom persistence per frame (light lingers like phosphor, by the audio decay). */
  bloomKeep: number;
  invert: number;
  split: number;
  /** Beat Rings: per Pulsar (x, y, alpha, 1 = anchor), the ring spacing, and the beat within the bar. */
  pulsars: Float32Array;
  pulsarN: number;
  /** Each Beat Ring entry's cell across the field's seam (half-size, screen su; 0, 0 = no clip: the field is closed). */
  cellHalf: [number, number];
  spacing: number;
  beatInBar: number;
  beatsPerBar: number;
  /** Video glitch 0..1 (HDR.videoGlitch). */
  glitch: number;
  /** Hold: decoration motion multiplier. */
  motion: number;
}

const hash01 = (x: number): number => {
  const s = Math.sin(x * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const ROLE_KIND = [Kind.Pulsar, Kind.Pulsar, Kind.Spark, Kind.Mass, Kind.Spark, Kind.Mass, Kind.Stream, Kind.Pulse, Kind.String, Kind.Pulse];

/** Pitch (Hz) → ripple height 0.1..1: high notes stand tall, low notes roll low (17: "Ripple height across the floor"). */
export function pitchHeight(pitch: number): number {
  if (!(pitch > 0)) return 0;
  return Math.max(0.1, Math.min(1, Math.log2(pitch / 55) / 6));
}

/** Pitch (Hz) → ripple wavelength in su: low notes make long, slow rings (04). */
export function pitchWavelength(pitch: number): number {
  if (!(pitch > 0)) return 0.06;
  return Math.min(0.18, Math.max(0.018, 0.045 * Math.sqrt(220 / pitch)));
}

/** Facets that leave each body at this Pressure stage, Crunch and Crunch phase gather (0..1). */
export function lossFor(stage: number, crunch: number, gather: number): number {
  const p = PRESSURE_LOSS[Math.max(0, Math.min(4, stage | 0))];
  const c = crunch > 0.7 ? Math.round(((crunch - 0.7) / 0.3) * 5) : 0;
  return p + c + Math.round(gather * 10);
}

/** Stream energies (27) in the Dimension's kind colours: Plasma the Stream's, Fire the Mass's ember, Lightning the Pulse's, Acid the String's. */
const ENERGY_KIND = [Kind.Stream, Kind.Mass, Kind.Pulse, Kind.String];

export class HorizonScene {
  /** Stream energies (27): shapes as glowing triangles hovering over the floor, in su (energy-shapes.ts). */
  private eKinds: ArrayLike<number> = new Float32Array(24).fill(1);
  private eK = Kind.Stream * 3;
  private readonly eA = new Float64Array(3);
  private readonly eB = new Float64Array(3);
  private readonly eSink: EnergySink = {
    line: (x0, y0, x1, y1, I, w) => this.eLine(x0, y0, x1, y1, Math.max(0.0015, w), I),
    dot: (x, y, r, I) => {
      if (!(I > 0.02)) return;
      const c = this.eKinds;
      const k = this.eK;
      this.diamond(x, y, Math.max(0.003, r), c[k], c[k + 1], c[k + 2], I);
    },
    ring: (x, y, r, I) => {
      if (!(I > 0.02)) return;
      const N = 16;
      for (let q = 0; q < N; q++) {
        const a0 = (q / N) * Math.PI * 2;
        const a1 = ((q + 1) / N) * Math.PI * 2;
        this.eLine(x + Math.cos(a0) * r, y + Math.sin(a0) * r, x + Math.cos(a1) * r, y + Math.sin(a1) * r, 0.002, I);
      }
    },
    tone: (e) => {
      this.eK = (ENERGY_KIND[e] ?? Kind.Stream) * 3;
    },
  };

  /** A thin glowing quad between two screen points, lifted to object height. */
  private eLine(x0: number, y0: number, x1: number, y1: number, w: number, I: number): void {
    if (!(I > 0.02) || this.glow.full(2)) return;
    const cam = this.cam;
    const A = this.eA;
    const B = this.eB;
    const t0 = cam.objectT(y0, w);
    const t1 = cam.objectT(y1, w);
    cam.point(x0, y0, t0, A);
    cam.point(x1, y1, t1, B);
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const d = Math.hypot(dx, dy);
    if (!(d > 1e-7)) return;
    const nx = (-dy / d) * w * 0.5;
    const ny = (dx / d) * w * 0.5;
    const c = this.eKinds;
    const k = this.eK;
    const r = c[k] * I;
    const g = c[k + 1] * I;
    const b = c[k + 2] * I;
    const n0 = t0, n1 = t1;
    const G = this.glow;
    G.vert(A[0] + nx * n0, A[1] + ny * n0, A[2], r, g, b, 0);
    G.vert(B[0] + nx * n1, B[1] + ny * n1, B[2], r, g, b, 0);
    G.vert(B[0] - nx * n1, B[1] - ny * n1, B[2], r, g, b, 0);
    G.vert(A[0] + nx * n0, A[1] + ny * n0, A[2], r, g, b, 0);
    G.vert(B[0] - nx * n1, B[1] - ny * n1, B[2], r, g, b, 0);
    G.vert(A[0] - nx * n0, A[1] - ny * n0, A[2], r, g, b, 0);
    this.decoTris += 2;
  }

  /** Annihilation shock rings (22 §Collisions): a shockwave across the floor and a ring of shards. */
  readonly shock = new ShockRings();
  readonly cam = new HorizonCamera();
  /** The camera from frame to frame, the frame in screen su, and the zoom this frame. */
  readonly track = new CameraTrack();
  private readonly screenFrame = new ScreenFrame();
  zoom = 1;
  /** The floor grid's camera transform for the shader: scale X, scale Z, offset X, offset Z (floor su). */
  readonly grid = new Float64Array([1, 1, 0, 0]);
  /** Annihilations in anchored world su (the rings outlive the frame they start in; the camera moves meanwhile). */
  private shockEv = new Float64Array(EVT_SLOT * 16);
  private readonly shockFired = { count: 0, data: this.shockEv };
  readonly solid = new TriBuffer(9000);
  readonly glow = new TriBuffer(7000);
  readonly sources = new SourceList();
  readonly lights = new LightList();
  readonly g: HorizonGlobals = {
    black: true,
    presence: 0,
    energy: 0,
    fog: [0, 0, 0],
    fogDensity: 0.03,
    sky: [0, 0, 0],
    grid: [0, 0, 0],
    lift: 0,
    bloom: 0.5,
    bloomKeep: 0.6,
    invert: 0,
    split: 0,
    pulsars: new Float32Array(MAX_PULSAR_SLOTS * 4),
    pulsarN: 0,
    cellHalf: [0, 0],
    spacing: 0.25,
    beatInBar: 0,
    beatsPerBar: 4,
    glitch: 0,
    motion: 1,
  };
  /** The live mesh table (from Working Memory, else built in). */
  readonly meshes = new Float32Array(MESH_COUNT * MESH_FLOATS);
  /** Accounting for the 23 (tests, stats): facets emitted for objects this frame, and how many were loose. */
  objects = 0;
  objectFacets = 0;
  looseFacets = 0;
  /** Facets in place on a body at the current Pressure (stats: "units in use"). */
  bodyFacets = FACETS;
  /** Decorative triangles (debris, the breathing point, touch marks): not anyone's 23. */
  decoTris = 0;
  /** Decorative debris capacity scale (quality; 0 = off). */
  debrisScale = 1;
  /** Clock for decoration motion (orbits, tumbling): frozen with the World in Hold. */
  clock = 0;

  private states = new Map<number, ObjState>();
  private pool: ObjState[] = [];
  private stamp = 0;
  private idIndex = new Map<number, number>();
  private V = new Float64Array(12);
  private P = new Float64Array(3);
  /** Scratch point for the Visitor helpers (swarmMote, hiveCellPos). */
  private readonly mp = { x: 0, y: 0 };
  private Q = new Float64Array(3);
  private M = new Float64Array(9);
  private energy = 0;
  private presence = 0;
  private lastKickSample = -1;
  private kickWall = -10;
  private kickLevel = 0;
  private kickX = 0;
  private kickY = 0;
  private bangWall = -10;
  /** The view's screen info this frame (before ScreenFrame): the seam and Home are read from it. */
  private viewScreen: ScreenInfo | null = null;
  /** The world's centre (Home) in this frame's view (su): where the Bang lands (26 N1, rule 1). */
  private readonly homeV = { x: 0, y: 0 };
  /** Copies across the field's seam (view su offsets), their cell, and a Pulse copy's centre on screen (x, y, z each). */
  private readonly seam = new Float64Array(18);
  private readonly seamHalf: [number, number] = [0, 0];
  private readonly copyP = new Float64Array(27);
  private panicWall = -10;
  private panicX = 0;
  private panicY = 0;
  private holdSince = -1;
  private gatherSince = -1;
  private gather = 0;
  private wall = 0;
  private shareIds = new Float64Array(48);
  private shareN = 0;
  private shareTurn = 0;
  private partner = new Int32Array(MAX_OBJ);
  /** Transient ripples: ox, oy, birth (clock), speed, hAmp, lAmp, width, kind, life. */
  private ripples = new Float32Array(RIPPLE_CAP * 9);
  private rippleN = 0;
  private debris: Float32Array;
  private debrisCap: number;
  private debrisAt = 0;
  private lastTouchIds = new Float64Array(16).fill(-1);
  private lastTouchCount = 0;
  private loss = 0;
  private harshJit = 0;
  private reduced = false;
  private rng = 0x2323;

  constructor(debrisCap = 384) {
    this.debrisCap = Math.max(1, debrisCap);
    this.debris = new Float32Array(this.debrisCap * DEBRIS_FLOATS);
    readHorizonRom(null, this.meshes);
  }

  setDebrisCap(cap: number): void {
    cap = Math.max(1, cap | 0);
    if (cap === this.debrisCap) return;
    this.debrisCap = cap;
    this.debris = new Float32Array(cap * DEBRIS_FLOATS);
    this.debrisAt = 0;
  }

  private rand(): number {
    // xorshift32: deterministic jitter, no allocation.
    let x = this.rng | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x;
    return (x >>> 0) / 4294967296;
  }

  // ───────────────────────── build ─────────────────────────

  build(f: VideoFrame): void {
    const tr = this.track.update(f.screen);
    this.zoom = tr.zoom;
    this.viewScreen = f.screen;
    homeInView(f.screen, this.homeV);
    seamCell(f.screen, this.seamHalf);
    f = this.screenFrame.of(f, tr.zoom);
    if (tr.moved) this.carry(tr.k, tr.ox, tr.oy);
    this.solid.clear();
    this.glow.clear();
    this.sources.clear();
    this.lights.clear();
    this.objects = 0;
    this.objectFacets = 0;
    this.looseFacets = 0;
    this.decoTris = 0;
    this.stamp++;
    const g = this.g;
    const s = f.snap;
    const cam = this.cam;
    cam.setWorld(f.screen.worldW, f.screen.worldH);
    cam.gridTransform(tr.zoom, tr.ax, tr.ay, FLOOR_CELL, this.grid);
    readHorizonRom(f.memory, this.meshes);
    g.glitch = f.memory ? Math.min(1, (f.memory[HDR.videoGlitch] ?? 0) / 255) : 0;
    this.reduced = f.reducedMotion;
    const motionK = f.reducedMotion ? 0.25 : 1;

    // Hold: the World is frozen and the light hangs.
    const holdState = f.hasWorld ? s[SH.hold] | 0 : 0;
    if (holdState > 0 && this.holdSince < 0) this.holdSince = f.wall;
    if (holdState === 0) this.holdSince = -1;
    const hl = holdLook(holdState, this.holdSince < 0 ? 0 : f.wall - this.holdSince);
    g.motion += (hl.motion - g.motion) * Math.min(1, f.dt * 10);
    this.clock += f.dt * g.motion;
    this.wall = f.wall;

    const n = f.hasWorld ? Math.min(MAX_OBJ, s[SH.objectCount] | 0) : 0;
    const rep = f.report;
    const dt = f.dt;
    const sr = f.sampleRate > 0 ? f.sampleRate : 48000;
    const started = f.touched || (f.hasWorld && s[SH.started] > 0);
    g.black = !started;
    this.idIndex.clear();
    for (let i = 0; i < n; i++) this.idIndex.set(s[SNAP_HEADER + i * OBJ_STRIDE + OF.id], i);

    // ── Loudness → glow and fog ──
    let voiceSum = 0;
    if (rep) {
      const vc = Math.min(48, rep[RH.voiceCount] | 0);
      for (let v = 0; v < vc; v++) voiceSum += rep[REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE + VF.amp];
    }
    const loud = rep ? Math.min(1, Math.max(rep[RH.peak], voiceSum * 0.25)) : 0;
    let heatSum = 0;
    for (let i = 0; i < n; i++) heatSum += s[SNAP_HEADER + i * OBJ_STRIDE + OF.temperature];
    const target = rep ? loud : Math.min(1, heatSum * 0.15);
    this.energy += (target - this.energy) * Math.min(1, dt * (target > this.energy ? 8 : 0.9) * hl.decay);
    const presTarget = started ? Math.min(1, this.energy * 2.5 + (n > 0 ? 0.12 : 0)) : 0;
    this.presence += (presTarget - this.presence) * Math.min(1, dt * 0.8 * (presTarget > this.presence ? 1 : hl.decay));
    g.presence = this.presence;
    g.energy = this.energy;
    const pal = f.palette;
    const tint = pal.tint;
    const acc = pal.accent;
    const amb = HORIZON_AMBIENT;
    const fogK = this.presence * (0.1 + 0.55 * this.energy) * amb;
    for (let c = 0; c < 3; c++) {
      g.fog[c] = (tint[c] * 0.55 + acc[c] * 0.45) * fogK;
      g.sky[c] = (tint[c] * 0.4 + acc[c] * 0.6) * this.presence * (0.18 + 0.5 * this.energy) * amb;
      g.grid[c] = (tint[c] * 0.5 + acc[c] * 0.5) * this.presence * 0.09 * amb;
    }
    g.fogDensity = 0.018 + 0.03 * this.energy;
    // Light lingers like phosphor, by the audio decay: elasticity (decay length) and echoes.
    const el = f.hasWorld ? s[SH.elasticity] : 0.5;
    const echoes = rep ? Math.min(4, rep[RH.echoCount]) : 0;
    const tau = 0.04 + 0.22 * el * el + 0.04 * echoes;
    g.bloomKeep = Math.exp((-dt * hl.decay) / tau);

    // ── Kick → the floor heaves ──
    const kickT = Math.max(rep ? rep[RH.lastKickTime] : -1, f.hasWorld ? s[SH.lastKickTime] : -1);
    if (kickT > this.lastKickSample && (Number.isNaN(f.sample) || kickT <= f.sample + sr * 0.004)) {
      this.lastKickSample = kickT;
      const age = Number.isNaN(f.sample) ? 0 : Math.max(0, (f.sample - kickT) / sr);
      if (age < 0.15) {
        this.kickWall = f.wall - age;
        this.kickLevel = rep && rep[RH.kickLevel] > 0 ? rep[RH.kickLevel] : 0.8;
        const ai = this.idIndex.get(s[SH.anchorId]);
        if (ai !== undefined) {
          this.kickX = s[SNAP_HEADER + ai * OBJ_STRIDE + OF.x];
          this.kickY = s[SNAP_HEADER + ai * OBJ_STRIDE + OF.y];
        }
      }
    }
    const kAge = f.wall - this.kickWall;
    const kEnv = kAge >= 0 && kAge < 0.6 ? this.kickLevel * Math.exp(-kAge / 0.11) : 0;
    g.lift = kEnv * 0.016 * motionK;
    if (kAge >= 0 && kAge < 0.9) {
      const fade = Math.exp(-kAge / 0.3);
      this.sources.push(this.kickX, this.kickY, 0.03 + kAge * 1.9, 0.05 + kAge * 0.05, this.kickLevel * 0.03 * fade * motionK, this.kickLevel * 0.12 * fade, SRC.ring, Kind.Pulsar);
    }
    // Bass energy → a slow swell across the floor.
    const bass = rep ? rep[RH.bassEnergy] : 0;
    if (bass > 0.02) this.sources.push(this.kickX, this.kickY, 0, 1, bass * 0.01 * motionK, 0, SRC.standing, Kind.Mass, 1.4, this.clock * 2.2, 0.55);
    // Master clipping → RGB split at the edges.
    const clip = rep ? Math.min(1, rep[RH.clipping] * 0.6 + Math.max(0, rep[RH.gainReduction]) / 12) : 0;
    g.split += (clip - g.split) * Math.min(1, dt * (clip > g.split ? 20 : 3));

    // ── Over budget → objects lose polygons ──
    const stage = rep ? rep[RH.pressure] | 0 : 1;
    const phase = f.hasWorld ? s[SH.crunchPhase] : 0;
    if (phase === 1) {
      if (this.gatherSince < 0) this.gatherSince = f.wall;
    } else this.gatherSince = -1;
    const gTarget = this.gatherSince >= 0 ? Math.min(1, (f.wall - this.gatherSince) / 2) : 0;
    this.gather += (gTarget - this.gather) * Math.min(1, dt * 4);
    this.loss = lossFor(stage, f.crunch, this.gather);
    this.bodyFacets = Math.max(MIN_BODY, FACETS - this.loss);
    this.harshJit = f.crunch > 0.6 ? (f.crunch - 0.6) * 0.12 : 0;

    // ── The Bang ──
    const bangT = f.hasWorld ? s[SH.bangTime] : 0;
    if (bangT > 0 && !Number.isNaN(f.sample)) {
      const age = (f.sample - bangT) / sr;
      if (age >= 0 && age < 3 && f.wall - age > this.bangWall + 0.5) this.bang(f, f.wall - age);
    }
    const bAge = f.wall - this.bangWall;
    if (bAge >= 0 && bAge < 2.5) {
      const fade = Math.max(0, 1 - bAge / 1.8);
      // Round the world's centre (Home), at its world size (screen su: × zoom). Off screen, the part that reaches the
      // view rolls in from Home's direction.
      this.sources.push(this.homeV.x * tr.zoom, this.homeV.y * tr.zoom, bAge * 1.45 * tr.zoom, 0.06 + bAge * 0.05, 0.09 * fade * fade * motionK, 1.1 * fade, SRC.ring, Kind.Pulse);
      g.bloom = 0.5 + Math.exp(-bAge * 2.2) * (f.safeLight ? 0.6 : 1.8);
      g.invert = bAge < 0.7 ? Math.exp(-bAge * 6) * (f.safeLight ? 0.3 : 0.85) : 0;
      g.split = Math.max(g.split, 0.8 * fade);
    } else {
      g.bloom = 0.5;
      g.invert = 0;
    }
    // ── The panic sweep: a wave racing out at the World's doom speed ──
    const pAge = f.wall - this.panicWall;
    if (pAge >= 0 && pAge < 2.2) {
      const fade = 1 - pAge / 2.2;
      this.sources.push(this.panicX, this.panicY, pAge * PANIC_SPEED * this.zoom, 0.04, 0.05 * fade * motionK, 0.9 * fade, SRC.ring, Kind.Pulse);
    }

    // ── Events whose sound has landed ──
    this.events(f);
    // ── Annihilation: a floor shockwave. A tall, bright ring heaves out across the floor with a trough behind it
    //    (by shape: the only wave with a trough), ramped and faded for Safe Light. ──
    //    Kept in anchored world su, drawn where the camera says now, at the zoomed radius.
    this.shock.update(this.anchoredShocks(f, tr.zoom, tr.ax, tr.ay), f.wall, f.reducedMotion);
    for (let si = 0; si < this.shock.count; si++) {
      const sk = this.shock.list[si];
      if (sk.level < 0.01) continue;
      const z = tr.zoom;
      const sx = (sk.x - tr.ax) * z;
      const sy = (sk.y - tr.ay) * z;
      const r = sk.r * z;
      this.sources.push(sx, sy, r, 0.018 + 0.02 * sk.p, 0.07 * sk.level * motionK, 1.0 * sk.level, SRC.ring, Kind.Mass);
      if (r > 0.04) this.sources.push(sx, sy, r * 0.7, 0.02, -0.035 * sk.level * motionK, 0.25 * sk.level, SRC.ring, Kind.Mass);
    }

    // ── Interference and time-sharing ──
    if (n > 0) interferencePartners(s, n, this.partner);
    this.shareN = sharingIds(rep, this.shareIds);
    const tickRate = rep && rep[RH.tickRate] > 0 ? rep[RH.tickRate] : 60;
    this.shareTurn = sharingTurn(f.time, f.wall, tickRate, f.safeLight ? 2.5 : 6, this.shareN);

    // ── Beat Rings (faint floor circles: distance is time) ──
    // Distance is time in the world: the rings' spacing on screen takes the zoom.
    g.spacing = (f.hasWorld ? snapSpacing(s) : 0.25) * tr.zoom;
    g.beatsPerBar = f.hasWorld ? s[SH.beatsPerBar] || 4 : 4;
    const beat = f.hasWorld ? s[SH.beat] : 0;
    g.beatInBar = beat - Math.floor(beat / g.beatsPerBar) * g.beatsPerBar;
    g.pulsarN = 0;
    const ringA = f.hasWorld ? s[SH.ringAlpha] : 0;
    // Each copy's cell, in screen su (0, 0 while the field is closed: no clip).
    g.cellHalf[0] = this.seamHalf[0] * tr.zoom;
    g.cellHalf[1] = this.seamHalf[1] * tr.zoom;
    let rung = 0;

    // ── Matter: 23 facets each ──
    for (let i = 0; i < n; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (s[o + OF.kind] === Kind.Pulsar && rung < MAX_PULSARS && ringA > 0.001) {
        rung++;
        // Wavefronts wrap with the field: the copies across the seam that reach the view (one while closed). The
        // floor shader draws up to 40 rings round each.
        const z = tr.zoom;
        const copies = seamImages(s[o + OF.x] / z, s[o + OF.y] / z, (40.5 * g.spacing) / z, this.viewScreen, this.seam);
        for (let ci = 0; ci < copies && g.pulsarN < MAX_PULSAR_SLOTS; ci++) {
          const k = g.pulsarN++;
          g.pulsars[k * 4] = s[o + OF.x] + this.seam[ci * 2] * z;
          g.pulsars[k * 4 + 1] = s[o + OF.y] + this.seam[ci * 2 + 1] * z;
          g.pulsars[k * 4 + 2] = ringA;
          g.pulsars[k * 4 + 3] = (s[o + OF.flags] & Flag.Anchor) !== 0 ? 1 : 0;
        }
      }
      this.matter(f, i);
    }
    // Forget objects that left.
    for (const [id, st] of this.states) {
      if (st.stamp !== this.stamp) {
        this.states.delete(id);
        this.pool.push(st);
      }
    }

    // ── Stream energies (27): Acid pools and drops, Lightning arcs ──
    this.eKinds = f.palette.kinds;
    drawEnergyFx(f.snap, f.sampleRate, 0.9, f.reducedMotion, this.eSink);
    // ── Transient ripples ──
    this.drawRipples();
    // ── Decorative debris (thrown by audible events only, rule 1) ──
    this.drawDebris(f);
    // ── Touches: an instant mark on the very next frame (rule 2), and the touch guide on the floor ──
    this.touches(f);
    // ── Before the first touch: one faint breathing point at the centre ──
    if (!started) {
      const br = 0.5 + 0.5 * Math.sin((f.wall * Math.PI * 2) / 4.2);
      this.diamond(0, 0, 0.006 + 0.002 * br, acc[0] * 0.6 + 0.4, acc[1] * 0.6 + 0.4, acc[2] * 0.6 + 0.4, 0.12 + 0.3 * br);
    }
    if (f.firstTouch.active) {
      const age = f.firstTouch.age;
      const I = Math.exp(-age * 1.1);
      this.sources.push(f.firstTouch.x, f.firstTouch.y, 0.02 + age * 0.55, 0.02 + age * 0.01, 0.025 * I * motionK, 0.9 * I, SRC.ring, Kind.Pulse);
    }
  }

  // ───────────────────────── events ─────────────────────────

  private events(f: VideoFrame): void {
    const ev = f.fired;
    const s = f.snap;
    for (let e = 0; e < ev.count; e++) {
      const o = e * EVT_SLOT;
      const d = ev.data;
      const type = d[o + EF.type];
      const x = d[o + EF.x];
      const y = d[o + EF.y];
      const st = Math.max(0, Math.min(1.5, d[o + EF.strength]));
      const id = d[o + EF.id];
      const oi = this.idIndex.get(id);
      let kind = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.kind] : d[o + EF.kind];
      if (!(kind >= 0 && kind < 8)) {
        const role = d[o + EF.role] | 0;
        kind = role >= 0 && role < 10 ? ROLE_KIND[role] : Kind.Pulse;
      }
      kind |= 0;
      const px = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.x] : x;
      const py = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.y] : y;
      switch (type) {
        case Evt.flash: {
          // Deferred Flash: the sound lands now, so the light peaks now, and the floor answers with a ripple.
          const role = d[o + EF.role] | 0;
          const big = role === Role.Kick ? 1.3 : role === Role.Snare ? 1.15 : 1;
          const sto = this.stateOf(id);
          if (sto) sto.flash = Math.max(sto.flash, 0.6 * st * big + 0.25);
          const vo = f.voices.get(id);
          const ph = vo >= 0 && f.report ? pitchHeight(f.report[vo + VF.pitch]) : 0.5;
          this.ripple(px, py, 0.55, (0.008 + 0.022 * ph) * (0.4 + 0.6 * st), 0.55 * st + 0.1, 0.014 + 0.01 * (1 - ph), kind, 0.9);
          this.burst(px, py, 2 + 6 * st, 0.3 + 0.3 * st, kind, 0.6, 0, 0);
          break;
        }
        case Evt.strike: {
          const sto = this.stateOf(id);
          if (sto) sto.flash = Math.max(sto.flash, 0.3 * st + 0.1);
          break;
        }
        case Evt.pulsarFire: {
          const k = d[o + EF.b] | 0;
          const sto = this.stateOf(id);
          if (sto) {
            sto.flare = k ? 1 : 0.5;
            sto.flash = Math.max(sto.flash, k ? 0.5 : 0.25);
          }
          break;
        }
        case Evt.collision: {
          // Mid-air collisions throw shards: each body throws some of its own 23, and they come back.
          const st2 = Math.max(0.2, st);
          const count = Math.min(9, 2 + Math.round(st2 * 6));
          const sa = this.stateOf(id);
          const ob = d[o + EF.a];
          const sb = this.stateOf(ob);
          const bi = this.idIndex.get(ob);
          const bx = bi !== undefined ? s[SNAP_HEADER + bi * OBJ_STRIDE + OF.x] : x;
          const by = bi !== undefined ? s[SNAP_HEADER + bi * OBJ_STRIDE + OF.y] : y;
          if (sa) this.throwFacets(sa, count, px - bx, py - by, 0.06 + 0.06 * st2);
          if (sb) this.throwFacets(sb, count, bx - px, by - py, 0.06 + 0.06 * st2);
          this.burst(x, y, 4 + 10 * st2, 0.5 + 0.4 * st2, kind, 0.7, 0, 0);
          this.ripple(x, y, 0.7, 0.012 * st2, 0.5 * st2, 0.016, kind, 0.7);
          // Annihilation: shards fly out in an even ring with the floor's shockwave (drawn each frame above).
          if (isAnnihilation(d, o)) {
            const v = (this.reduced ? 0.12 : 0.36) / 0.42;
            for (let k = 0; k < 12; k++) {
              const a = (k / 12) * Math.PI * 2;
              this.spawnDebris(x + Math.cos(a) * 0.01, y + Math.sin(a) * 0.01, Math.cos(a) * v, Math.sin(a) * v, 0.45, Kind.Mass, 0.007);
            }
          }
          break;
        }
        case Evt.edgeHit: {
          const edge = d[o + EF.a] | 0;
          const nx = edge === 0 ? 1 : edge === 1 ? -1 : 0;
          const ny = edge === 2 ? 1 : edge === 3 ? -1 : 0;
          this.burst(px, py, 3 + 6 * st, 0.4, kind, 0.5, nx, ny);
          const sto = this.stateOf(id);
          if (sto) sto.flash = Math.max(sto.flash, 0.25 * st);
          break;
        }
        case Evt.fuse: {
          // The result throws all its facets out and gathers them back in: a new body assembling.
          const sto = this.stateOf(id);
          if (sto) this.throwFacets(sto, FACETS, 0, 0, 0.05);
          if (sto) sto.flash = 1;
          this.ripple(px, py, 0.5, 0.02, 0.8, 0.02, kind, 1);
          break;
        }
        case Evt.split: {
          const sa = this.stateOf(id);
          const sb = this.stateOf(d[o + EF.a]);
          if (sa) this.throwFacets(sa, 8, 0, 0, 0.07);
          if (sb) this.throwFacets(sb, 8, 0, 0, 0.07);
          this.burst(px, py, 10, 0.5, kind, 0.7, 0, 0);
          break;
        }
        case Evt.swallow: {
          const vi = this.idIndex.get(d[o + EF.a]);
          const vx = vi !== undefined ? s[SNAP_HEADER + vi * OBJ_STRIDE + OF.x] : x;
          const vy = vi !== undefined ? s[SNAP_HEADER + vi * OBJ_STRIDE + OF.y] : y;
          const cnt = Math.floor(14 * this.debrisScale);
          for (let i = 0; i < cnt; i++) {
            const a = this.rand() * Math.PI * 2;
            const R = 0.06 + this.rand() * 0.06;
            const sx = vx + Math.cos(a) * R;
            const sy = vy + Math.sin(a) * R;
            this.spawnDebris(sx, sy, (vx - sx) * 2.5 - Math.sin(a) * 0.2, (vy - sy) * 2.5 + Math.cos(a) * 0.2, 0.6, kind, 0.006);
          }
          const vs = vi !== undefined ? this.stateOf(d[o + EF.a]) : null;
          if (vs) vs.flash = 0.6;
          break;
        }
        case Evt.bang:
          if (f.wall > this.bangWall + 0.5) this.bang(f, f.wall);
          break;
        case Evt.kickShove:
          this.kickX = x;
          this.kickY = y;
          break;
        case Evt.panicSweep:
          this.panicWall = f.wall;
          this.panicX = x || 0;
          this.panicY = y || 0;
          break;
        default:
          break;
      }
    }
  }

  private bang(f: VideoFrame, at: number): void {
    this.bangWall = at;
    // From the world's centre (Home), at its world speed (screen su: × zoom).
    const z = this.zoom;
    const hx = this.homeV.x * z;
    const hy = this.homeV.y * z;
    // Every body throws every facet it has, and gathers them back: the biggest throw there is.
    const s = f.snap;
    const n = Math.min(MAX_OBJ, s[SH.objectCount] | 0);
    for (let i = 0; i < n; i++) {
      const st = this.stateOf(s[SNAP_HEADER + i * OBJ_STRIDE + OF.id]);
      if (st) {
        // Outward from Home, where the blast is.
        this.throwFacets(st, FACETS, s[SNAP_HEADER + i * OBJ_STRIDE + OF.x] - hx, s[SNAP_HEADER + i * OBJ_STRIDE + OF.y] - hy, 0.22);
        st.throwT = this.clock - (this.wall - at);
        st.flash = 1;
      }
    }
    for (let k = 0; k < 7; k++) this.burst(hx, hy, 10, 1.3 * z, k, 1.4, 0, 0);
  }

  // ───────────────────────── per-object state ─────────────────────────

  private stateOf(id: number): ObjState | null {
    if (Number.isNaN(id)) return null;
    let st = this.states.get(id);
    if (!st) {
      if (this.states.size >= MAX_OBJ * 2) return null;
      st = this.pool.pop() ?? new ObjState();
      st.reset(id);
      this.states.set(id, st);
    }
    return st;
  }

  /** Throw `count` facets that are in place, in direction (dx, dy) on screen (0, 0 = outward). */
  private throwFacets(st: ObjState, count: number, dx: number, dy: number, dist: number): void {
    const l = Math.hypot(dx, dy);
    st.throwDir[0] = l > 1e-6 ? dx / l : 0;
    st.throwDir[1] = l > 1e-6 ? dy / l : 0;
    st.throwDir[2] = 0;
    st.throwT = this.clock;
    st.throwDist = dist * (this.reduced ? 0.4 : 1);
    let mask = 0;
    if (count >= FACETS) mask = (1 << FACETS) - 1;
    else {
      const off = Math.floor(hash01(st.seed * 91 + this.clock) * FACETS);
      for (let k = 0; k < count; k++) mask |= 1 << ((off + k * 7) % FACETS);
    }
    st.throwMask = mask;
  }

  /** Loss order: line kinds lose evenly all round; bodies lose in an order seeded by their id. */
  private ensureOrder(st: ObjState, kind: number, restBody: number): void {
    if (st.orderKind === kind) return;
    st.orderKind = kind;
    const o = st.order;
    if (kind === Kind.Pulse || kind === Kind.Stream || kind === Kind.String || kind === Kind.Void) {
      for (let k = 0; k < FACETS; k++) o[k] = SPREAD[k];
      st.orderN = FACETS;
      return;
    }
    for (let k = 0; k < restBody; k++) o[k] = k;
    // Fisher–Yates, seeded by the id (stable for the object's life).
    for (let k = restBody - 1; k > 0; k--) {
      const j = Math.floor(hash01(st.seed * 13.7 + k * 1.37) * (k + 1));
      const t = o[k];
      o[k] = o[j];
      o[j] = t;
    }
    st.orderN = restBody;
  }

  /**
   * Update every facet's loose target and ease toward it. `restBody` facets sit in place at rest;
   * the first `loss` of the loss order leave. Thrown facets are loose until they return.
   */
  private settle(st: ObjState, kind: number, restBody: number, dt: number, managed = FACETS): void {
    this.ensureOrder(st, kind, restBody);
    const lose = Math.min(Math.max(0, st.orderN - MIN_BODY), this.loss);
    let pm = 0;
    for (let f = restBody; f < managed; f++) pm |= 1 << f;
    for (let k = 0; k < lose; k++) pm |= 1 << st.order[k];
    st.pmask = pm;
    const age = this.clock - st.throwT;
    if (age >= SHARD_RETURN_S) st.throwMask = 0;
    const thrown = age >= 0 && age < SHARD_RETURN_S ? st.throwMask : 0;
    for (let f = 0; f < managed; f++) {
      const loose = ((pm | thrown) >> f) & 1;
      st.detach[f] += (loose - st.detach[f]) * Math.min(1, dt * (loose ? 9 : 4));
    }
  }

  // ───────────────────────── matter ─────────────────────────

  private matter(f: VideoFrame, i: number): void {
    const s = f.snap;
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const kind = s[o + OF.kind] | 0;
    if (kind < 0 || kind > 7) return;
    const id = s[o + OF.id];
    const st = this.stateOf(id);
    if (!st) return;
    st.stamp = this.stamp;
    this.objects++;
    const x = s[o + OF.x];
    const y = s[o + OF.y];
    const rad = Math.max(0, s[o + OF.radius]);
    const temp = Math.max(0, s[o + OF.temperature]);
    const flags = s[o + OF.flags];
    const dying = (flags & Flag.Dying) !== 0;
    const muted = (flags & Flag.Muted) !== 0;
    const kc = f.palette.kinds;
    let r = kc[kind * 3];
    let g = kc[kind * 3 + 1];
    let b = kc[kind * 3 + 2];
    const vo = f.voices.get(id);
    const rep = f.report;
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const pitch = vo >= 0 && rep ? rep[vo + VF.pitch] : 0;
    const harsh = vo >= 0 && rep ? Math.min(1, rep[vo + VF.harsh]) : 0;
    const sharingVoice = vo >= 0 && rep ? rep[vo + VF.sharing] > 0 : false;
    const dt = f.dt;
    // Amplitude → brightness (temperature stands in without audio).
    let bright = 0.55 + 0.35 * Math.min(1, temp) + amp * 1.1;
    if (dying) bright *= 0.45;
    if (muted) {
      bright *= 0.3;
      const l = 0.3 * r + 0.55 * g + 0.15 * b;
      r = r * 0.45 + l * 0.55;
      g = g * 0.45 + l * 0.55;
      b = b * 0.45 + l * 0.55;
    }
    if (sharingVoice && rad < 0.06 && this.shareN > 1) bright *= sharingLit(rankOf(this.shareIds, this.shareN, id), this.shareN, this.shareTurn) ? 1.25 : 0.4;
    // Timbre-flip recipe stepping → the colour steps tick by tick.
    const step = muted ? 0 : harshStep(harsh);
    if (step >= 2 && kind !== Kind.Visitor) {
      const a = f.palette.accent;
      const k = step === 3 ? 0.5 : 0.35;
      r += ((step === 3 ? 1 : a[0]) - r) * k;
      g += ((step === 3 ? 0.95 : a[1]) - g) * k;
      b += ((step === 3 ? 0.86 : a[2]) - b) * k;
    }
    // Harshness → polygon jitter (and Crunch makes everything wobble).
    const jit = (harsh * 0.16 + this.harshJit) * (this.reduced ? 0.4 : 1);
    st.flash *= Math.exp(-dt * 5);
    st.flare *= Math.exp(-dt * 4);
    const emis = st.flash + amp * 0.35;

    switch (kind) {
      case Kind.Pulse:
        this.pulse(f, st, o, x, y, rad, flags, r, g, b, dying, muted, dt);
        break;
      case Kind.Spark:
        this.spark(f, st, o, x, y, flags, r, g, b, bright, emis, jit, dt);
        break;
      case Kind.Mass: {
        const R = Math.max(rad, 0.012);
        const spin = s[o + OE.mass.spin];
        const glowE = Math.max(0, s[o + OE.mass.glow]);
        this.integrateRotation(st, s[o + OF.vx], s[o + OF.vy], spin, R, dt * this.g.motion);
        this.settle(st, kind, REST_BODY[MESH.mass], dt);
        const t = this.cam.objectT(y, R);
        this.body(st, MESH.mass, x, y, t, R, r, g, b, bright * (0.85 + glowE * 0.5), emis + glowE * 0.4, jit, Loose.Orbit, 1 + Math.abs(spin) * 0.5, 1);
        this.lightUnder(x, y, t, R, r, g, b, bright * 0.12 + amp * 0.7 + st.flash * 0.9);
        this.pitchRipple(x, y, pitch, amp, kind, R);
        break;
      }
      case Kind.Pulsar: {
        const anchor = (flags & Flag.Anchor) !== 0;
        const beat = f.hasWorld ? s[SH.beat] : 0;
        const ph = beat - Math.floor(beat);
        const breath = Math.exp(-ph * 4.5) * (this.reduced ? 0.6 : 1);
        // It turns one eighth on every beat, with a short ease: the clock is its only motion.
        const ang = (Math.floor(beat) + Math.min(1, ph * 6)) * (Math.PI / 4);
        this.setYaw(st, ang * 0.5, anchor ? 0.32 : 0.5);
        this.settle(st, kind, REST_BODY[MESH.pulsar], dt);
        const R = 0.02 * (1 + 0.12 * breath);
        const t = this.cam.objectT(y, R * 1.9);
        this.body(st, MESH.pulsar, x, y, t, R, r, g, b, bright * (anchor ? 1.15 : 0.95), emis + breath * 0.35, jit, Loose.Orbit, 1, 1 + st.flare * 0.9);
        this.lightUnder(x, y, t, R * 2, r, g, b, 0.18 + breath * 0.45 + st.flash);
        break;
      }
      case Kind.Stream:
        this.stream(f, st, o, x, y, flags, r, g, b, bright, emis, jit, pitch, amp, dt);
        break;
      case Kind.String:
        this.string(f, st, o, x, y, r, g, b, bright, emis, jit, pitch, amp, dt);
        break;
      case Kind.Void:
        this.voidBody(f, st, o, x, y, rad, dying, dt);
        break;
      case Kind.Visitor:
        this.visitor(f, st, o, x, y, rad, bright, emis, jit, dt);
        break;
      default:
        break;
    }
  }

  /** Physical rotation: spin about the world's up, plus rolling with the velocity. */
  private integrateRotation(st: ObjState, vx: number, vy: number, spin: number, R: number, dt: number): void {
    const up = this.cam.up;
    const roll = 0.5 / Math.max(0.01, R);
    // ω = up·spin + (ẑ × v)·roll, in view space (ẑ toward the camera).
    const wx = up[0] * spin - vy * roll;
    const wy = up[1] * spin + vx * roll;
    const wz = up[2] * spin;
    const q = st.q;
    const hx = 0.5 * dt;
    const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
    q[0] += hx * (wx * qw + wy * qz - wz * qy);
    q[1] += hx * (wy * qw + wz * qx - wx * qz);
    q[2] += hx * (wz * qw + wx * qy - wy * qx);
    q[3] += hx * (-wx * qx - wy * qy - wz * qz);
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    for (let k = 0; k < 4; k++) q[k] /= l;
  }

  /** A fixed orientation: a turn about world up, and a tilt toward the camera so the top reads. */
  private setYaw(st: ObjState, yaw: number, tilt: number): void {
    // q = tiltX(tilt) * yaw(up)
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const ct = Math.cos(tilt / 2), stt = Math.sin(tilt / 2);
    const ax = 0, ay = sy, az = 0, aw = cy; // yaw about +y (body space)
    // tilt about +x
    st.q[0] = stt * aw + ct * ax;
    st.q[1] = ct * ay - stt * az;
    st.q[2] = ct * az + stt * ay;
    st.q[3] = ct * aw - stt * ax;
  }

  private matrixOf(q: Float64Array): Float64Array {
    const M = this.M;
    const x = q[0], y = q[1], z = q[2], w = q[3];
    M[0] = 1 - 2 * (y * y + z * z);
    M[1] = 2 * (x * y - z * w);
    M[2] = 2 * (x * z + y * w);
    M[3] = 2 * (x * y + z * w);
    M[4] = 1 - 2 * (x * x + z * z);
    M[5] = 2 * (y * z - x * w);
    M[6] = 2 * (x * z - y * w);
    M[7] = 2 * (y * z + x * w);
    M[8] = 1 - 2 * (x * x + y * y);
    return M;
  }

  /**
   * A template body: 23 facets from the live mesh table, placed at (x, y) on screen at ray parameter
   * t, radius R su on screen. `haloScale` stretches the facets beyond the template's first 16 (the
   * Pulsar's flare).
   */
  private body(st: ObjState, mesh: number, x: number, y: number, t: number, R: number, r: number, g: number, b: number, bright: number, emis: number, jit: number, mode: Loose, orbitSpeed: number, haloScale: number, count = FACETS): void {
    const cam = this.cam;
    const P = this.P;
    cam.point(x, y, t, P);
    const cx = P[0], cy = P[1], cz = P[2];
    const R3 = R * t;
    const M = this.matrixOf(st.q);
    const T = this.meshes;
    const V = this.V;
    for (let f = 0; f < count; f++) {
      const base = mesh * MESH_FLOATS + f * 9;
      const hs = f >= 16 ? haloScale : 1;
      for (let v = 0; v < 3; v++) {
        const mx = T[base + v * 3] * hs;
        const my = T[base + v * 3 + 1];
        const mz = T[base + v * 3 + 2] * hs;
        V[v * 3] = cx + (M[0] * mx + M[1] * my + M[2] * mz) * R3;
        V[v * 3 + 1] = cy + (M[3] * mx + M[4] * my + M[5] * mz) * R3;
        V[v * 3 + 2] = cz + (M[6] * mx + M[7] * my + M[8] * mz) * R3;
      }
      this.facet(this.solid, st, f, 3, cx, cy, cz, R3, mode, orbitSpeed, r, g, b, bright, emis, jit, 0.5, true);
    }
  }

  /**
   * Finish one facet (V holds its in-place vertices): loose motion, jitter, glitch, flat shading,
   * then into `buf`. Every object calls this exactly 23 times a frame.
   */
  private facet(buf: TriBuffer, st: ObjState | null, f: number, nv: 3 | 4, cx: number, cy: number, cz: number, R3: number, mode: Loose, orbitSpeed: number, r: number, g: number, b: number, bright: number, emis: number, jit: number, fogCap: number, lit: boolean): void {
    this.objectFacets++;
    const V = this.V;
    let gx = 0, gy = 0, gz = 0;
    for (let v = 0; v < nv; v++) {
      gx += V[v * 3];
      gy += V[v * 3 + 1];
      gz += V[v * 3 + 2];
    }
    gx /= nv;
    gy /= nv;
    gz /= nv;
    const a = st ? st.detach[f] : 0;
    let loose = false;
    if (a > 0.002 && st) {
      loose = a > 0.5;
      this.looseFacets += loose ? 1 : 0;
      const P = this.P;
      const seed = hash01(st.seed * 17 + f * 3.17);
      if (mode === Loose.Fall) {
        this.cam.shadow(gx, gy, gz, P);
        // A fallen segment lies just above the floor.
        P[0] += this.cam.up[0] * 0.002;
        P[1] += this.cam.up[1] * 0.002;
        P[2] += this.cam.up[2] * 0.002;
      } else if (mode === Loose.Sink) {
        P[0] = cx;
        P[1] = cy;
        P[2] = cz;
      } else {
        // Orbit: inclined circles at a few radii; speed follows the body's spin.
        const ring = f % 3;
        const ro = R3 * (1.55 + 0.28 * ring);
        const sp = (0.9 + ring * 0.35) * orbitSpeed * (ring === 1 ? -1 : 1);
        const th = this.clock * sp + seed * Math.PI * 2;
        const inc = 0.35 + seed * 0.9;
        P[0] = cx + Math.cos(th) * ro;
        P[1] = cy + Math.sin(th) * ro * Math.cos(inc);
        P[2] = cz + Math.sin(th) * ro * Math.sin(inc);
      }
      // Thrown shards fly out from where they were, then come home: to the orbit if Pressure keeps
      // them loose, else to their own place on the body.
      const age = this.clock - st.throwT;
      if ((st.throwMask >> f) & 1 && age >= 0 && age < SHARD_RETURN_S && mode !== Loose.Fall) {
        const iR = 1 / Math.max(1e-6, R3);
        const dx = st.throwDir[0] * 0.8 + (gx - cx) * iR + (hash01(seed * 5.1) - 0.5) * 0.7;
        const dy = st.throwDir[1] * 0.8 + (gy - cy) * iR + (hash01(seed * 7.3) - 0.5) * 0.7;
        const dz = (gz - cz) * iR + (hash01(seed * 9.7) - 0.5) * 0.7;
        const l = Math.hypot(dx, dy, dz) || 1;
        const out = 1 - Math.exp(-age / 0.09);
        const back = age < 0.45 ? 1 : Math.exp(-(age - 0.45) / 0.22);
        // throwDist is in su on screen; × depth keeps it the same size wherever the body is.
        const D = (st.throwDist * (0.6 + seed * 0.8) * (-cz / FOCAL) * out * back) / l;
        const fx = gx + dx * D;
        const fy = gy + dy * D;
        const fz = gz + dz * D;
        const w = Math.min(1, Math.max(0, (age - 0.45) / 0.6));
        const home = (st.pmask >> f) & 1;
        const hx = home ? P[0] : gx, hy = home ? P[1] : gy, hz = home ? P[2] : gz;
        P[0] = fx + (hx - fx) * w;
        P[1] = fy + (hy - fy) * w;
        P[2] = fz + (hz - fz) * w;
      }
      // Tumble about a seeded axis (loose facets catch the light as they turn).
      const ang = this.clock * (1.4 + seed * 2.2) * (mode === Loose.Fall ? 0 : 1) + seed * 6.28;
      let ux = hash01(seed * 3.3) - 0.5, uy = hash01(seed * 4.4) - 0.5, uz = hash01(seed * 5.5) - 0.5;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul;
      uy /= ul;
      uz /= ul;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const shrink = mode === Loose.Sink ? 0.2 : mode === Loose.Fall ? 0.9 : 0.85;
      for (let v = 0; v < nv; v++) {
        const qx = V[v * 3] - gx, qy = V[v * 3 + 1] - gy, qz = V[v * 3 + 2] - gz;
        // Rodrigues
        const d = ux * qx + uy * qy + uz * qz;
        const rx = qx * ca + (uy * qz - uz * qy) * sa + ux * d * (1 - ca);
        const ry = qy * ca + (uz * qx - ux * qz) * sa + uy * d * (1 - ca);
        const rz = qz * ca + (ux * qy - uy * qx) * sa + uz * d * (1 - ca);
        const lx = P[0] + rx * shrink, ly = P[1] + ry * shrink, lz = P[2] + rz * shrink;
        V[v * 3] += (lx - V[v * 3]) * a;
        V[v * 3 + 1] += (ly - V[v * 3 + 1]) * a;
        V[v * 3 + 2] += (lz - V[v * 3 + 2]) * a;
      }
      gx += (P[0] - gx) * a;
      gy += (P[1] - gy) * a;
      gz += (P[2] - gz) * a;
    }
    // Harshness: polygon jitter (each vertex shakes by a share of the body's size).
    if (jit > 0.001) {
      const J = jit * Math.max(R3, 0.004 * -cz);
      for (let v = 0; v < nv * 3; v++) V[v] += (this.rand() - 0.5) * J;
    }
    // Corruption: now and then a vertex flies off to a wild coordinate (17), for a frame.
    const gl = this.g.glitch;
    if (gl > 0.004 && this.rand() < gl * 0.05) {
      const v = Math.floor(this.rand() * nv) * 3;
      const a2 = this.rand() * Math.PI * 2;
      const m = (0.15 + 0.85 * this.rand()) * (-cz / FOCAL); // 0.15..1 su on screen
      V[v] += Math.cos(a2) * m;
      V[v + 1] += Math.sin(a2) * m;
    }
    // Flat shading.
    let cr = r, cg = g, cb = b;
    if (lit) {
      const e1x = V[3] - V[0], e1y = V[4] - V[1], e1z = V[5] - V[2];
      const e2x = V[6] - V[0], e2y = V[7] - V[1], e2z = V[8] - V[2];
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      // Outward from the body's centre.
      if (nx * (gx - cx) + ny * (gy - cy) + nz * (gz - cz) < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      let lam: number;
      if (loose) lam = 0.35 + 0.65 * Math.abs(nx * -0.42 + ny * 0.78 + nz * 0.46);
      else if (nx * gx + ny * gy + nz * gz > 0 && a < 0.5) lam = 0.1; // seen from inside, through a gap
      else lam = 0.22 + 0.78 * Math.max(0, nx * -0.42 + ny * 0.78 + nz * 0.46);
      const k = bright * lam;
      cr = r * k + r * emis;
      cg = g * k + g * emis;
      cb = b * k + b * emis;
    } else {
      const k = bright + emis;
      cr = r * k;
      cg = g * k;
      cb = b * k;
    }
    if (buf.full(nv === 4 ? 2 : 1)) return;
    buf.vert(V[0], V[1], V[2], cr, cg, cb, fogCap);
    buf.vert(V[3], V[4], V[5], cr, cg, cb, fogCap);
    buf.vert(V[6], V[7], V[8], cr, cg, cb, fogCap);
    if (nv === 4) {
      buf.vert(V[0], V[1], V[2], cr, cg, cb, fogCap);
      buf.vert(V[6], V[7], V[8], cr, cg, cb, fogCap);
      buf.vert(V[9], V[10], V[11], cr, cg, cb, fogCap);
    }
  }

  /** A light pool on the floor under a screen point (at ray parameter t). */
  private lightUnder(x: number, y: number, t: number, R: number, r: number, g: number, b: number, I: number): void {
    if (!(t < T_OBJ_MAX * 0.999)) return; // over the horizon: no floor below
    const P = this.P;
    this.cam.point(x, y, t, P);
    this.cam.shadow(P[0], P[1], P[2], P);
    // Silence: the pools settle toward darkness with the rest of the light.
    this.lights.push(P[0], P[1], P[2], (R * 3 + 0.05) * t, r, g, b, I * (0.4 + 0.6 * this.presence));
  }

  private pitchRipple(x: number, y: number, pitch: number, amp: number, kind: number, base: number): void {
    if (amp < 0.02 || !(pitch > 0)) return;
    const lam = pitchWavelength(pitch);
    const H = pitchHeight(pitch);
    const m = this.reduced ? 0.3 : 1;
    // Waves roll outward at a speed proportional to the wavelength (long waves look slow).
    this.sources.push(x, y, 0, 1, amp * H * 0.024 * m, amp * 0.22, SRC.standing, kind, base + 0.05 + amp * 0.2, this.clock * Math.PI * 2 * 1.1, lam);
  }

  // ───────────────────────── kinds ─────────────────────────

  private pulse(f: VideoFrame, st: ObjState, o: number, x: number, y: number, rad: number, flags: number, r: number, g: number, b: number, dying: boolean, muted: boolean, dt: number): void {
    const s = f.snap;
    const strength = Math.max(0, s[o + OE.pulse.strength]);
    const ringKind = s[o + OE.pulse.ringKind] | 0;
    const strikes = (flags & Flag.Strikes) !== 0;
    const echo = (flags & Flag.Echo) !== 0;
    const kick = ringKind === 1 || ringKind === 3;
    const snare = ringKind === 2 || ringKind === 3;
    const I = Math.pow(strength, 1.6) * (strikes ? 1 : 0.18) * (kick ? 1.15 : 1) * (echo ? 0.55 : 1) * (dying ? 0.4 : 1) * (muted ? 0.3 : 1);
    this.settle(st, Kind.Pulse, FACETS, dt);
    const R = Math.max(0.004, rad);
    const m = this.reduced ? 0.4 : 1;
    // Across the field's seam too (an echo's origin is a mirror image outside the world: it doesn't wrap).
    const z = this.zoom;
    const vs = this.viewScreen;
    const copies = echo || !vs ? 1 : seamImages(x / z, y / z, (R + 0.02) / z, vs, this.seam);
    if (copies === 1) this.seam[0] = this.seam[1] = 0;
    // The floor ripples under the ring (17: "Pulses ripple like water").
    if (I > 0.004) for (let ci = 0; ci < copies; ci++) this.sources.push(x + this.seam[ci * 2] * z, y + this.seam[ci * 2 + 1] * z, R, 0.012 + R * 0.012, I * (kick ? 0.04 : ringKind === 4 ? 0.012 : 0.026) * m, I * 0.55, SRC.ring, Kind.Pulse);
    // The crest: 23 facets around the ring, standing on the floor. Kicks stand tall, snares are crenellated.
    const hc = (0.004 + I * (kick ? 0.03 : 0.018)) * m;
    const lean = 0.004 + R * 0.01;
    const si = this.idIndex.get(s[o + OE.pulse.source]);
    const pj = si !== undefined ? this.partner[si] : -1;
    const interf = pj >= 0 && si !== undefined && s[SH.interference] > 0;
    const V = this.V;
    const cam = this.cam;
    const P = this.P;
    const C = this.copyP;
    for (let ci = 0; ci < copies; ci++) {
      const qy = y + this.seam[ci * 2 + 1] * z;
      cam.point(x + this.seam[ci * 2] * z, qy, cam.objectT(qy, 0), P);
      C[ci * 3] = P[0];
      C[ci * 3 + 1] = P[1];
      C[ci * 3 + 2] = P[2];
    }
    const hw = f.screen.worldW / 2;
    const hh = f.screen.worldH / 2;
    for (let k = 0; k < FACETS; k++) {
      const a0 = (k / FACETS) * Math.PI * 2;
      const a1 = ((k + 1) / FACETS) * Math.PI * 2;
      const Rk = snare && k % 2 === 1 ? Math.max(0.002, R - 0.008) : R;
      const hk = snare && k % 2 === 1 ? hc * 0.6 : hc;
      // Rule 7 across the seam: this facet stands at the one copy where it's nearest the screen (copy 0 on a tie).
      let ci = 0;
      if (copies > 1) {
        const am = (a0 + a1) / 2;
        let best = Infinity;
        for (let c = 0; c < copies; c++) {
          const mx = Math.abs(x + this.seam[c * 2] * z + Math.cos(am) * Rk);
          const my = Math.abs(y + this.seam[c * 2 + 1] * z + Math.sin(am) * Rk);
          const d = Math.hypot(Math.max(0, mx - hw), Math.max(0, my - hh));
          if (d < best) {
            best = d;
            ci = c;
          }
        }
      }
      const fx = x + this.seam[ci * 2] * z;
      const fy = y + this.seam[ci * 2 + 1] * z;
      const cx = C[ci * 3], cy = C[ci * 3 + 1], cz = C[ci * 3 + 2];
      this.crestPoint(fx + Math.cos(a0) * Rk, fy + Math.sin(a0) * Rk, 0, V, 0);
      this.crestPoint(fx + Math.cos(a1) * Rk, fy + Math.sin(a1) * Rk, 0, V, 3);
      this.crestPoint(fx + Math.cos(a1) * (Rk + lean), fy + Math.sin(a1) * (Rk + lean), hk, V, 6);
      this.crestPoint(fx + Math.cos(a0) * (Rk + lean), fy + Math.sin(a0) * (Rk + lean), hk, V, 9);
      let Ik = I;
      if (interf) {
        const mx = x + Math.cos((a0 + a1) / 2) * Rk;
        const my = y + Math.sin((a0 + a1) / 2) * Rk;
        const oa = SNAP_HEADER + si * OBJ_STRIDE;
        const ob = SNAP_HEADER + pj * OBJ_STRIDE;
        Ik *= 0.15 + 0.85 * interferenceFactor(mx, my, s[oa + OF.x], s[oa + OF.y], s[ob + OF.x], s[ob + OF.y], this.g.spacing);
      }
      this.facet(this.glow, st, k, 4, cx, cy, cz, Math.max(0.001, R * 0.1), Loose.Fall, 1, r, g, b, Ik * 1.4, 0, 0, 0.6, false);
    }
  }

  /** A point of a ring crest: on the floor under (sx, sy), raised by h su on screen. */
  private crestPoint(sx: number, sy: number, h: number, out: Float64Array, o: number): void {
    const cam = this.cam;
    const tf = cam.floorT(sy);
    const t = Number.isFinite(tf) ? Math.min(tf * 0.997, T_FLOOR_MAX) : T_OBJ_MAX;
    cam.point(sx, sy, t, out, o);
    const up = cam.up;
    const k = h * Math.min(t, T_FLOOR_MAX) * 1.2;
    out[o] += up[0] * k;
    out[o + 1] += up[1] * k;
    out[o + 2] += up[2] * k;
  }

  private spark(f: VideoFrame, st: ObjState, o: number, x: number, y: number, flags: number, r: number, g: number, b: number, bright: number, emis: number, jit: number, dt: number): void {
    const s = f.snap;
    const vx = s[o + OF.vx];
    const vy = s[o + OF.vy];
    const life = Math.max(0, Math.min(1, s[o + OE.spark.life] * 2));
    const audible = (flags & Flag.Audible) !== 0;
    const sp = Math.hypot(vx, vy);
    const len = Math.min(0.07, 0.014 + sp * 0.04);
    const ux = sp > 1e-5 ? vx / sp : 1;
    const uy = sp > 1e-5 ? vy / sp : 0;
    this.settle(st, Kind.Spark, REST_BODY[MESH.spark], dt);
    const cam = this.cam;
    const t = cam.objectT(y, 0.006);
    const P = this.P;
    cam.point(x, y, t, P);
    const cx = P[0], cy = P[1], cz = P[2];
    const T = this.meshes;
    const V = this.V;
    const I = (audible ? 1.25 : 0.7) * life * bright;
    const Rh = 0.0045 * t;
    const L3 = len * t;
    const ang = this.clock * 9 + st.seed * 6;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    for (let k = 0; k < FACETS; k++) {
      const base = MESH.spark * MESH_FLOATS + k * 9;
      for (let v = 0; v < 3; v++) {
        let mx = T[base + v * 3], my = T[base + v * 3 + 1], mz = T[base + v * 3 + 2];
        if (k < 4) {
          // The head tumbles as it flies.
          const ry = my * ca - mz * sa;
          const rz = my * sa + mz * ca;
          my = ry;
          mz = rz;
          V[v * 3] = cx + (mx * ux - my * uy) * Rh;
          V[v * 3 + 1] = cy + (mx * uy + my * ux) * Rh;
          V[v * 3 + 2] = cz + mz * Rh;
        } else {
          // The trail, along the motion: x is length, y and z are width.
          mx *= L3;
          my *= Rh * 0.9;
          mz *= Rh;
          V[v * 3] = cx + mx * ux - my * uy;
          V[v * 3 + 1] = cy + mx * uy + my * ux;
          V[v * 3 + 2] = cz + mz;
        }
      }
      if (k < 4) this.facet(this.solid, st, k, 3, cx, cy, cz, Rh, Loose.Orbit, 2, 1, 0.97, 0.9, I, emis + 0.4, jit, 0.45, true);
      else {
        const u = (k - 4) / 19;
        this.facet(this.glow, st, k, 3, cx, cy, cz, Rh, Loose.Fall, 1, r, g, b, I * (1 - u) * 0.9, 0, jit, 0.5, false);
      }
    }
    if (audible) this.lightUnder(x, y, t, 0.01, r, g, b, I * 0.25 + st.flash * 0.6);
  }

  private stream(f: VideoFrame, st: ObjState, o: number, x: number, y: number, flags: number, r: number, g: number, b: number, bright: number, emis: number, jit: number, pitch: number, amp: number, dt: number): void {
    const s = f.snap;
    const first = s[o + OE.stream.first] | 0;
    const count = Math.max(0, Math.min(64, s[o + OE.stream.count] | 0));
    const width = Math.max(0.006, s[o + OE.stream.width] || 0.008);
    const drawing = (flags & Flag.Drawing) !== 0;
    this.settle(st, Kind.Stream, FACETS, dt);
    const V = this.V;
    const P = this.P;
    const Q = this.Q;
    const cam = this.cam;
    const pt = (u: number, out: Float64Array): void => {
      if (count < 1) {
        out[0] = x;
        out[1] = y;
        return;
      }
      const fu = u * (count - 1);
      const i0 = Math.min(count - 1, Math.floor(fu));
      const i1 = Math.min(count - 1, i0 + 1);
      const w = fu - i0;
      const b0 = SNAP_POINTS_BASE + (first + i0) * 2;
      const b1 = SNAP_POINTS_BASE + (first + i1) * 2;
      if (b1 + 1 >= s.length) {
        out[0] = x;
        out[1] = y;
        return;
      }
      out[0] = s[b0] + (s[b1] - s[b0]) * w;
      out[1] = s[b0 + 1] + (s[b1 + 1] - s[b0 + 1]) * w;
    };
    let hx = x, hy = y;
    cam.point(x, y, cam.objectT(y, width), P);
    const cx = P[0], cy = P[1], cz = P[2];
    for (let k = 0; k < FACETS; k++) {
      const u0 = k / FACETS;
      const u1 = (k + 1) / FACETS;
      pt(u0, P);
      const ax = P[0], ay = P[1];
      pt(u1, Q);
      const bx = Q[0], by = Q[1];
      let tx = bx - ax, ty = by - ay;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;
      // Silky: a twisting ribbon, thin at the tail, full at the head; facets turn to catch the light.
      const w0 = width * (0.25 + 0.75 * u0) * 0.5;
      const w1 = width * (0.25 + 0.75 * u1) * 0.5;
      const tw0 = this.clock * 1.6 - u0 * 9 + st.seed * 6;
      const tw1 = this.clock * 1.6 - u1 * 9 + st.seed * 6;
      this.ribbonPoint(ax, ay, -ty * w0 * Math.cos(tw0), tx * w0 * Math.cos(tw0), w0 * Math.sin(tw0), width, V, 0);
      this.ribbonPoint(bx, by, -ty * w1 * Math.cos(tw1), tx * w1 * Math.cos(tw1), w1 * Math.sin(tw1), width, V, 3);
      this.ribbonPoint(bx, by, ty * w1 * Math.cos(tw1), -tx * w1 * Math.cos(tw1), -w1 * Math.sin(tw1), width, V, 6);
      this.ribbonPoint(ax, ay, ty * w0 * Math.cos(tw0), -tx * w0 * Math.cos(tw0), -w0 * Math.sin(tw0), width, V, 9);
      const shimmer = 0.85 + 0.15 * Math.sin(this.clock * 6 - k * 0.9 + st.seed * 5);
      const I = bright * (0.25 + 0.95 * u1 * u1) * shimmer * (drawing ? 1.1 : 1) * (0.65 + 0.35 * Math.abs(Math.cos(tw0)));
      this.facet(this.glow, st, k, 4, cx, cy, cz, width, Loose.Fall, 1, r, g, b, I, emis * u1, jit, 0.55, false);
      hx = bx;
      hy = by;
    }
    const t = cam.objectT(hy, width);
    this.lightUnder(hx, hy, t, width * 2, r, g, b, bright * 0.2 + amp * 0.6 + st.flash * 0.8);
    this.pitchRipple(hx, hy, pitch, amp, Kind.Stream, width * 2);
    this.eKinds = f.palette.kinds;
    drawStreamEnergy(s, o, f.time, bright, f.reducedMotion, this.eSink); // Fire, Lightning, Acid shapes (27)
  }

  /** A ribbon vertex: screen point (sx, sy) offset by (ox, oy) on screen and oz toward the camera, hovering. */
  private ribbonPoint(sx: number, sy: number, ox: number, oy: number, oz: number, r: number, out: Float64Array, o: number): void {
    const t = this.cam.objectT(sy, r);
    this.cam.point(sx + ox, sy + oy, t, out, o);
    out[o + 2] += oz * t;
  }

  private string(f: VideoFrame, st: ObjState, o: number, x: number, y: number, r: number, g: number, b: number, bright: number, emis: number, jit: number, pitch: number, amp: number, dt: number): void {
    const s = f.snap;
    const x2 = s[o + OE.string.x2];
    const y2 = s[o + OE.string.y2];
    const ampV = Math.max(0, s[o + OE.string.amp]);
    const phaseV = s[o + OE.string.phase];
    this.settle(st, Kind.String, FACETS, dt);
    const len = Math.hypot(x2 - x, y2 - y) || 1;
    const nx = -(y2 - y) / len;
    const ny = (x2 - x) / len;
    const vis = Math.min(0.05, ampV) * Math.cos(phaseV);
    const w = 0.0045;
    const V = this.V;
    const P = this.P;
    const mx = (x + x2) / 2;
    const my = (y + y2) / 2;
    this.cam.point(mx, my, this.cam.objectT(my, w), P);
    const cx = P[0], cy = P[1], cz = P[2];
    const I = bright * (0.8 + Math.min(1, ampV * 30) * 0.8);
    for (let k = 0; k < FACETS; k++) {
      const u0 = k / FACETS;
      const u1 = (k + 1) / FACETS;
      // A taut line, vibrating as a standing wave.
      const d0 = vis * Math.sin(Math.PI * u0);
      const d1 = vis * Math.sin(Math.PI * u1);
      const ax = x + (x2 - x) * u0 + nx * d0, ay = y + (y2 - y) * u0 + ny * d0;
      const bx = x + (x2 - x) * u1 + nx * d1, by = y + (y2 - y) * u1 + ny * d1;
      // Facets twist with the vibration, so a plucked String glints along its length.
      const tw = Math.PI * 0.5 * (k % 2) + phaseV * Math.min(1, ampV * 40);
      const c0 = Math.cos(tw), s0 = Math.sin(tw);
      this.ribbonPoint(ax, ay, nx * w * c0, ny * w * c0, w * s0, w, V, 0);
      this.ribbonPoint(bx, by, nx * w * c0, ny * w * c0, w * s0, w, V, 3);
      this.ribbonPoint(bx, by, -nx * w * c0, -ny * w * c0, -w * s0, w, V, 6);
      this.ribbonPoint(ax, ay, -nx * w * c0, -ny * w * c0, -w * s0, w, V, 9);
      this.facet(this.glow, st, k, 4, cx, cy, cz, w, Loose.Fall, 1, r, g, b, I * (0.7 + 0.3 * Math.abs(c0)), emis, jit, 0.55, false);
    }
    const t = this.cam.objectT(my, w);
    this.lightUnder(mx, my, t, len * 0.3, r, g, b, 0.1 + Math.min(1, ampV * 30) * 0.4 + amp * 0.5 + st.flash * 0.6);
    this.pitchRipple(mx, my, pitch, amp, Kind.String, 0.02);
  }

  private voidBody(f: VideoFrame, st: ObjState, o: number, x: number, y: number, rad: number, dying: boolean, dt: number): void {
    const s = f.snap;
    const core = Math.max(0.01, s[o + OE.void.core] || rad);
    const pull = Math.max(core * 2, s[o + OE.void.pull] || core * 3);
    const rim = Math.max(0, Math.min(1, s[o + OE.void.rim]));
    const lastSw = s[o + OE.void.lastSwallow];
    const swAge = lastSw > 0 && !Number.isNaN(f.sample) ? Math.max(0, (f.sample - lastSw) / (f.sampleRate || 48000)) : 9;
    this.settle(st, Kind.Void, FACETS, dt);
    const uv = f.palette.kinds;
    const ur = uv[Kind.Void * 3], ug = uv[Kind.Void * 3 + 1], ub = uv[Kind.Void * 3 + 2];
    const m = this.reduced ? 0.4 : 1;
    // The floor sags into a funnel under it, and the rim's light rings the funnel's lip.
    this.sources.push(x, y, pull * 0.8, core * 0.6, 0.045 * m * (dying ? 0.5 : 1), 0.25 + 0.5 * rim, SRC.sag, Kind.Void);
    const cam = this.cam;
    const t = cam.objectT(y, core);
    const P = this.P;
    cam.point(x, y, t, P);
    const cx = P[0], cy = P[1], cz = P[2];
    const V = this.V;
    const wob = (0.14 * rim + 0.3 * Math.exp(-swAge * 3)) * m;
    const rimI = (0.3 + 0.7 * rim) * (dying ? 0.5 : 1);
    for (let k = 0; k < FACETS; k++) {
      const a0 = (k / FACETS) * Math.PI * 2;
      const a1 = ((k + 1) / FACETS) * Math.PI * 2;
      // The rim warps: caused by what it holds (rim fill) and what it just swallowed.
      const r0 = core * (1 + wob * Math.sin(a0 * 3 + this.clock * 2.1 + st.seed * 6));
      const r1 = core * (1 + wob * Math.sin(a1 * 3 + this.clock * 2.1 + st.seed * 6));
      V[0] = cx;
      V[1] = cy;
      V[2] = cz;
      V[3] = cx + Math.cos(a0) * r0 * t;
      V[4] = cy + Math.sin(a0) * r0 * t;
      V[5] = cz;
      V[6] = cx + Math.cos(a1) * r1 * t;
      V[7] = cy + Math.sin(a1) * r1 * t;
      V[8] = cz;
      // True black disc: the facets are black, and occlude whatever is behind them.
      this.facet(this.solid, st, k, 3, cx, cy, cz, core * t, Loose.Sink, 1, 0, 0, 0, 0, 0, 0, 0, false);
      // Its rim: a hairline of ultraviolet light just outside the disc (light, not a polygon of its 23).
      if (!this.glow.full()) {
        const g0 = 1.12, g1 = 1.32;
        const a = st.detach[k] > 0.5 ? 0.2 : 1;
        this.glow.vert(cx + Math.cos(a0) * r0 * t * g0, cy + Math.sin(a0) * r0 * t * g0, cz, ur * rimI * a, ug * rimI * a, ub * rimI * a, 0.4);
        this.glow.vert(cx + Math.cos(a1) * r1 * t * g0, cy + Math.sin(a1) * r1 * t * g0, cz, ur * rimI * a, ug * rimI * a, ub * rimI * a, 0.4);
        this.glow.vert(cx + Math.cos((a0 + a1) / 2) * core * t * g1, cy + Math.sin((a0 + a1) / 2) * core * t * g1, cz, 0, 0, 0, 0.4);
        this.decoTris++;
      }
    }
  }

  private visitor(f: VideoFrame, st: ObjState, o: number, x: number, y: number, rad: number, bright: number, emis: number, jit: number, dt: number): void {
    const s = f.snap;
    const type = s[o + OE.visitor.type] | 0;
    const state = s[o + OE.visitor.state] | 0;
    // Mint, always; moves strangely: a twitchy, non-physical wobble and an impossible tumble.
    const tt = this.clock + st.id * 1.7;
    const jx = Math.sin(tt * 2.3) * 0.006 + Math.sin(tt * 7.9) * 0.002 * (Math.floor(tt * 3) % 2);
    const jy = Math.cos(tt * 1.7) * 0.006 + Math.sin(tt * 11.3) * 0.002;
    const vx = x + jx;
    const vy = y + jy;
    const r = 0x7d / 255, g = 1, b = 0xcf / 255;
    const size = Math.max(0.02, (rad || 0.018) * 1.4);
    const mesh = type === Visitor.Saucer ? MESH.saucer : type === Visitor.Surveyor ? MESH.surveyor : MESH.visitor;
    if (mesh === MESH.saucer) this.setYaw(st, tt * 0.9 + Math.sin(tt * 3.1) * 0.6, 0.35 + Math.sin(tt * 1.3) * 0.15);
    else {
      const a = tt * 0.9 + Math.sin(tt * 3.1) * 0.6;
      const q = st.q;
      const ax = Math.sin(tt * 0.7), ay = Math.cos(tt * 0.5), az = Math.sin(tt * 0.3);
      const al = Math.hypot(ax, ay, az) || 1;
      q[0] = (ax / al) * Math.sin(a / 2);
      q[1] = (ay / al) * Math.sin(a / 2);
      q[2] = (az / al) * Math.sin(a / 2);
      q[3] = Math.cos(a / 2);
    }
    const cam = this.cam;
    const t = cam.objectT(vy, size);
    if (mesh === MESH.surveyor) {
      this.surveyor(f, st, o, vx, vy, t, size, r, g, b, bright, emis, jit, dt);
      return;
    }
    if (type === Visitor.Swarm) {
      this.swarm(f, st, o, vx, vy, t, size, r, g, b, bright, emis, jit, dt);
      return;
    }
    if (type === Visitor.Hive) this.hiveTiles(f, o, r, g, b, bright);
    const scanning = mesh === MESH.saucer && state === VState.Scanning;
    const bp = scanning ? this.idIndex.get(s[o + OE.visitor.target]) : undefined;
    st.morph += ((bp !== undefined ? 1 : 0) - st.morph) * Math.min(1, dt * 8);
    this.settle(st, Kind.Visitor, REST_BODY[mesh], dt);
    const lampsFrom = mesh === MESH.saucer ? 16 : FACETS;
    this.body(st, mesh, vx, vy, t, size, r, g, b, bright, emis, jit, Loose.Orbit, 1.6, 1, lampsFrom);
    if (lampsFrom < FACETS) this.saucerLamps(f, st, vx, vy, t, size, bp, r, g, b, bright, emis, jit);
    this.lightUnder(vx, vy, t, size, r, g, b, 0.15 + emis);
  }

  /** The Saucer's seven lamps; while it scans (heard as the rising sweep, rule 1) they fold into its beam. */
  private saucerLamps(f: VideoFrame, st: ObjState, x: number, y: number, t: number, size: number, bp: number | undefined, r: number, g: number, b: number, bright: number, emis: number, jit: number): void {
    const s = f.snap;
    const cam = this.cam;
    const V = this.V;
    const P = this.P;
    const Q = this.Q;
    cam.point(x, y, t, P);
    const cx = P[0], cy = P[1], cz = P[2];
    const R3 = size * t;
    const M = this.matrixOf(st.q);
    const T = this.meshes;
    // Beam geometry (screen): from the Saucer to its target, as wide as the target.
    let bx = x, by = y - 0.1, half = 0.02, sw = 0;
    if (bp !== undefined) {
      const to = SNAP_HEADER + bp * OBJ_STRIDE;
      bx = s[to + OF.x];
      by = s[to + OF.y];
      half = 0.022 + Math.max(0, s[to + OF.radius]);
    }
    const len = Math.hypot(bx - x, by - y) || 1;
    const nx = -(by - y) / len, ny = (bx - x) / len;
    const oo = this.idIndex.get(st.id);
    if (oo !== undefined) sw = Math.max(0, Math.min(1, s[SNAP_HEADER + oo * OBJ_STRIDE + OF.e4]));
    const mo = st.morph;
    for (let f2 = 16; f2 < FACETS; f2++) {
      const base = MESH.saucer * MESH_FLOATS + f2 * 9;
      const k = f2 - 16;
      for (let v = 0; v < 3; v++) {
        const mx = T[base + v * 3], my = T[base + v * 3 + 1], mz = T[base + v * 3 + 2];
        let px = cx + (M[0] * mx + M[1] * my + M[2] * mz) * R3;
        let py = cy + (M[3] * mx + M[4] * my + M[5] * mz) * R3;
        let pz = cz + (M[6] * mx + M[7] * my + M[8] * mz) * R3;
        if (mo > 0.001) {
          // Six lamps become the cone's slices; the seventh is the bar that climbs it as the sweep rises.
          let sx: number, sy: number;
          if (k < 6) {
            if (v === 0) {
              sx = x;
              sy = y - size * 0.2;
            } else {
              const e = -1 + (2 * (k + (v === 1 ? 0 : 1))) / 6;
              sx = bx + nx * half * e;
              sy = by + ny * half * e;
            }
          } else {
            const ccx = bx + (x - bx) * sw, ccy = by + (y - by) * sw, w = half * (1 - sw) + 0.004;
            const e = v === 0 ? -1 : v === 1 ? 1 : 0;
            sx = ccx + nx * w * e + (v === 2 ? (x - bx) / len * 0.006 : 0);
            sy = ccy + ny * w * e + (v === 2 ? (y - by) / len * 0.006 : 0);
          }
          cam.point(sx, sy, cam.objectT(sy, 0.01), Q);
          px += (Q[0] - px) * mo;
          py += (Q[1] - py) * mo;
          pz += (Q[2] - pz) * mo;
        }
        V[v * 3] = px;
        V[v * 3 + 1] = py;
        V[v * 3 + 2] = pz;
      }
      const I = k < 6 ? bright * (0.25 + 0.35 * sw) * (1 + mo) : bright * (1 + mo * 0.8);
      this.facet(this.glow, st, f2, 3, cx, cy, cz, R3, Loose.Orbit, 1.6, r, g, b, I, emis * 0.5, jit, 0.5, false);
    }
  }

  /** The Surveyor: a small instrument (7) and sixteen markers (16) laid around its Pulsar, one per onset it tends. */
  private surveyor(f: VideoFrame, st: ObjState, o: number, x: number, y: number, t: number, size: number, r: number, g: number, b: number, bright: number, emis: number, jit: number, dt: number): void {
    const s = f.snap;
    const mp = this.idIndex.get(s[o + OE.visitor.target]);
    const mask = mp !== undefined ? s[o + OF.e4] | 0 : 0;
    const placed = mp !== undefined ? s[o + OF.e5] | 0 : 0;
    this.settle(st, Kind.Visitor, 7, dt, 7);
    // Markers it isn't using circle the instrument; a used one flies out to its step on the ring.
    for (let k = 0; k < 16; k++) {
      const used = (mask >> k) & 1;
      const f2 = 7 + k;
      st.detach[f2] += ((used ? 0 : 1) - st.detach[f2]) * Math.min(1, dt * 5);
    }
    this.body(st, MESH.surveyor, x, y, t, size * 0.8, r, g, b, bright, emis, jit, Loose.Orbit, 1.4, 1, 7);
    const cam = this.cam;
    const P = this.P;
    cam.point(x, y, t, P);
    const cx = P[0], cy = P[1], cz = P[2];
    const R3 = size * 0.8 * t;
    const V = this.V;
    let px = x, py = y;
    if (mp !== undefined) {
      px = s[SNAP_HEADER + mp * OBJ_STRIDE + OF.x];
      py = s[SNAP_HEADER + mp * OBJ_STRIDE + OF.y];
    }
    const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
    const u = (bars - Math.floor(bars)) * 16;
    for (let k = 0; k < 16; k++) {
      // Step 0 at the top, clockwise (as Nebula and Glyph draw them).
      const a = Math.PI / 2 - (k / 16) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const lit = Math.floor(u) === k ? 1 - (u - k) : 0;
      const h = (0.014 + lit * 0.008) * ((placed >> k) & 1 ? 1.5 : 1);
      const w = 0.004;
      const mx = px + ca * MARKER_SU, my = py + sa * MARKER_SU;
      const tm = cam.objectT(my, 0.01);
      cam.point(mx - ca * h - sa * w, my - sa * h + ca * w, tm, V, 0);
      cam.point(mx - ca * h + sa * w, my - sa * h - ca * w, tm, V, 3);
      cam.point(mx + ca * h, my + sa * h, tm, V, 6);
      this.facet(this.glow, st, 7 + k, 3, cx, cy, cz, R3, Loose.Orbit, 1.4, r, g, b, bright * (0.9 + lit), emis * 0.5, jit, 0.5, false);
    }
    this.lightUnder(x, y, t, size, r, g, b, 0.15 + emis);
  }

  /**
   * The Swarm: an octahedral core (8) and its fifteen loose polygons, which fly as the silent boids (e4 flock size, e5 of
   * them audible Sparks drawn as Sparks). Fifteen is all it has, so a big flock is drawn crudely, one polygon standing
   * for several boids: this chip's 23. Polygons with no boid to stand for circle the core as any Visitor's cloud does.
   * They glow up with its hat cloud (its own voice), so the light follows a sound (rule 1).
   */
  private swarm(f: VideoFrame, st: ObjState, o: number, x: number, y: number, t: number, size: number, r: number, g: number, b: number, bright: number, emis: number, jit: number, dt: number): void {
    const s = f.snap;
    const CORE = REST_BODY[MESH.visitor];
    const LOOSE = FACETS - CORE;
    const flock = Math.max(0, Math.min(64, s[o + OF.e4] | 0));
    const silent = Math.max(0, flock - Math.max(0, s[o + OF.e5] | 0));
    const shown = Math.min(LOOSE, silent);
    this.settle(st, Kind.Visitor, CORE, dt, CORE);
    for (let k = 0; k < LOOSE; k++) {
      const f2 = CORE + k;
      st.detach[f2] += ((k < shown ? 0 : 1) - st.detach[f2]) * Math.min(1, dt * 5);
    }
    this.body(st, MESH.visitor, x, y, t, size, r, g, b, bright, emis, jit, Loose.Orbit, 1.6, 1, CORE);
    const vo = f.voices.get(st.id);
    const rep = f.report;
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const cam = this.cam;
    const P = this.P;
    cam.point(x, y, t, P);
    const cx = P[0], cy = P[1], cz = P[2];
    const R3 = size * t;
    const V = this.V;
    const tm = this.clock * (this.reduced ? 0.4 : 1);
    const I = Math.min(1.3, bright * 0.4 + amp * 0.9);
    const m = this.mp;
    for (let k = 0; k < LOOSE; k++) {
      // Spread the polygons over the whole flock: with more boids than polygons, each stands for a few.
      const i = shown > 0 && silent > LOOSE ? Math.floor((k * silent) / LOOSE) : k;
      swarmMote(i, flock, x, y, tm, m);
      const ts = cam.objectT(m.y, 0.004);
      const h = 0.0055;
      const a = tm * (2 + (k % 3)) + k * 2.1;
      cam.point(m.x + Math.cos(a) * h, m.y + Math.sin(a) * h, ts, V, 0);
      cam.point(m.x + Math.cos(a + 2.2) * h * 0.7, m.y + Math.sin(a + 2.2) * h * 0.7, ts, V, 3);
      cam.point(m.x + Math.cos(a + 4.1) * h * 0.7, m.y + Math.sin(a + 4.1) * h * 0.7, ts, V, 6);
      this.facet(this.glow, st, CORE + k, 3, cx, cy, cz, R3, Loose.Orbit, 1.6, r, g, b, k < shown ? I : bright, emis * 0.5, jit, 0.5, false);
    }
    this.lightUnder(x, y, t, size, r, g, b, 0.15 + emis);
  }

  /**
   * The Hive's cells (e3 its Pulsar, e4 the 48-bit cells, ring r step s = bit 16r + s): it colonises the floor. Each live
   * cell is a lit tile on the floor under its place on the first three Beat Rings, and the tile stands up as the
   * once-a-bar sweep crosses it (that's when it ticks). Floor marks, not the Hive's polygons (its 23 stay its body).
   * No Pulsar: e3 is the Hive's own id (it is its own centre and sits still), so the tiles ring the body.
   */
  private hiveTiles(f: VideoFrame, o: number, r: number, g: number, b: number, bright: number): void {
    const s = f.snap;
    const ci = this.idIndex.get(s[o + OE.visitor.target]);
    const cells = s[o + OF.e4];
    if (ci === undefined || !(cells > 0)) return;
    const co = SNAP_HEADER + ci * OBJ_STRIDE;
    const cx = s[co + OF.x];
    const cy = s[co + OF.y];
    const sp = this.g.spacing;
    const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
    const u = (bars - Math.floor(bars)) * 16;
    const cur = Math.floor(u) % 16;
    const vo = f.voices.get(s[o + OF.id]);
    const rep = f.report;
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const V = this.V;
    const m = this.mp;
    const hw = 0.0075;
    const k = this.reduced ? 0.4 : 1;
    for (let ring = 0; ring < 3; ring++) {
      for (let st = 0; st < 16; st++) {
        if (!hiveLive(cells, ring, st)) continue;
        if (this.glow.full(2)) return;
        hiveCellPos(cx, cy, sp, ring, st, m);
        const lit = st === cur ? 1 - (u - st) : 0;
        const hgt = lit * 0.012 * k;
        // A diamond tile: near and far corners on the floor, the side corners raised while it ticks.
        this.crestPoint(m.x, m.y - hw, 0, V, 0);
        this.crestPoint(m.x + hw, m.y, hgt, V, 3);
        this.crestPoint(m.x, m.y + hw, 0, V, 6);
        this.crestPoint(m.x - hw, m.y, hgt, V, 9);
        const I = bright * (0.5 - ring * 0.08) + lit * (0.7 + amp);
        const R = r * I, G = g * I, B = b * I;
        this.glow.vert(V[0], V[1], V[2], R, G, B, 0.6);
        this.glow.vert(V[3], V[4], V[5], R, G, B, 0.6);
        this.glow.vert(V[6], V[7], V[8], R, G, B, 0.6);
        this.glow.vert(V[0], V[1], V[2], R, G, B, 0.6);
        this.glow.vert(V[6], V[7], V[8], R, G, B, 0.6);
        this.glow.vert(V[9], V[10], V[11], R, G, B, 0.6);
        this.decoTris += 2;
      }
    }
  }

  // ───────────────────────── the camera ─────────────────────────

  /** Carry what the scene keeps in screen su into this frame's screen: p → p·k + o (k the zoom ratio, o the pan). */
  private carry(k: number, ox: number, oy: number): void {
    const R = this.ripples;
    for (let i = 0; i < this.rippleN; i++) {
      const o = i * 9;
      R[o] = R[o] * k + ox;
      R[o + 1] = R[o + 1] * k + oy;
      R[o + 3] *= k;
    }
    const d = this.debris;
    for (let i = 0; i < this.debrisCap; i++) {
      const o = i * DEBRIS_FLOATS;
      if (d[o + 10] <= 0) continue;
      d[o] = d[o] * k + ox;
      d[o + 1] = d[o + 1] * k + oy;
      d[o + 2] *= k;
      d[o + 3] *= k;
      d[o + 6] *= k;
    }
    this.kickX = this.kickX * k + ox;
    this.kickY = this.kickY * k + oy;
    this.panicX = this.panicX * k + ox;
    this.panicY = this.panicY * k + oy;
  }

  /** This frame's annihilations, moved from screen su into anchored world su (allocation-free). */
  private anchoredShocks(f: VideoFrame, z: number, ax: number, ay: number): { count: number; data: Float64Array } {
    const src = f.fired.data;
    let n = 0;
    for (let e = 0; e < f.fired.count; e++) {
      const o = e * EVT_SLOT;
      if (!isAnnihilation(src as Float64Array, o)) continue;
      if ((n + 1) * EVT_SLOT > this.shockEv.length) break;
      const q = n++ * EVT_SLOT;
      for (let j = 0; j < EVT_SLOT; j++) this.shockEv[q + j] = src[o + j];
      this.shockEv[q + EF.x] = src[o + EF.x] / z + ax;
      this.shockEv[q + EF.y] = src[o + EF.y] / z + ay;
    }
    this.shockFired.count = n;
    return this.shockFired;
  }

  // ───────────────────────── decoration ─────────────────────────

  private ripple(x: number, y: number, speed: number, hAmp: number, lAmp: number, w: number, kind: number, life: number): void {
    let i = this.rippleN;
    if (i >= RIPPLE_CAP) {
      // Replace the oldest.
      i = 0;
      for (let k = 1; k < RIPPLE_CAP; k++) if (this.ripples[k * 9 + 2] < this.ripples[i * 9 + 2]) i = k;
    } else this.rippleN++;
    const R = this.ripples;
    const o = i * 9;
    R[o] = x;
    R[o + 1] = y;
    R[o + 2] = this.clock;
    R[o + 3] = speed;
    R[o + 4] = hAmp * (this.reduced ? 0.35 : 1);
    R[o + 5] = lAmp;
    R[o + 6] = w;
    R[o + 7] = kind;
    R[o + 8] = life;
  }

  private drawRipples(): void {
    const R = this.ripples;
    let w = 0;
    for (let i = 0; i < this.rippleN; i++) {
      const o = i * 9;
      const age = this.clock - R[o + 2];
      if (age < 0 || age > R[o + 8]) continue;
      if (w !== i) R.copyWithin(w * 9, o, o + 9);
      const q = w * 9;
      w++;
      const u = age / R[q + 8];
      const fade = (1 - u) * (1 - u);
      this.sources.push(R[q], R[q + 1], 0.01 + age * R[q + 3], R[q + 6] * (1 + u), R[q + 4] * fade, R[q + 5] * fade, SRC.ring, R[q + 7]);
    }
    this.rippleN = w;
  }

  /** Decorative shards: thrown only by audible events (rule 1), off at quality level 4. */
  private burst(x: number, y: number, n: number, speed: number, kind: number, life: number, dirX: number, dirY: number): void {
    const count = Math.floor(n * this.debrisScale);
    for (let i = 0; i < count; i++) {
      const a = this.rand() * Math.PI * 2;
      const sp = speed * (0.25 + this.rand() * 0.9) * (this.reduced ? 0.5 : 1);
      this.spawnDebris(x, y, Math.cos(a) * sp + dirX * speed * 0.8, Math.sin(a) * sp + dirY * speed * 0.8, life * (0.5 + this.rand() * 0.8), kind, 0.004 + this.rand() * 0.004);
    }
  }

  private spawnDebris(x: number, y: number, vx: number, vy: number, life: number, kind: number, size: number): void {
    if (this.debrisScale <= 0) return;
    const i = this.debrisAt;
    this.debrisAt = (this.debrisAt + 1) % this.debrisCap;
    const d = this.debris;
    const o = i * DEBRIS_FLOATS;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = vx;
    d[o + 3] = vy;
    d[o + 4] = this.clock;
    d[o + 5] = life;
    d[o + 6] = size;
    d[o + 7] = kind;
    d[o + 8] = this.rand() * 6.28;
    d[o + 9] = (this.rand() - 0.5) * 14;
    d[o + 10] = 1;
    d[o + 11] = 0;
  }

  private drawDebris(f: VideoFrame): void {
    if (this.debrisScale <= 0) return;
    const d = this.debris;
    const kc = f.palette.kinds;
    const cam = this.cam;
    const V = this.V;
    const dt = f.dt * this.g.motion;
    for (let i = 0; i < this.debrisCap; i++) {
      const o = i * DEBRIS_FLOATS;
      if (d[o + 10] <= 0) continue;
      const age = this.clock - d[o + 4];
      if (age > d[o + 5] || age < 0) {
        d[o + 10] = 0;
        continue;
      }
      const drag = Math.exp(-dt * 2.2);
      d[o + 2] *= drag;
      d[o + 3] *= drag;
      d[o] += d[o + 2] * dt;
      d[o + 1] += d[o + 3] * dt;
      d[o + 8] += d[o + 9] * dt;
      if (this.glow.full()) break;
      const u = age / d[o + 5];
      const sx = d[o], sy = d[o + 1];
      const t = cam.objectT(sy, 0.004);
      const sz = d[o + 6] * t * (1 - u * 0.5);
      const a = d[o + 8];
      const P = this.P;
      cam.point(sx, sy, t, P);
      for (let v = 0; v < 3; v++) {
        const ang = a + (v * Math.PI * 2) / 3;
        V[v * 3] = P[0] + Math.cos(ang) * sz;
        V[v * 3 + 1] = P[1] + Math.sin(ang) * sz * 0.7;
        V[v * 3 + 2] = P[2] + Math.sin(ang * 2) * sz * 0.5;
      }
      const k = (d[o + 7] | 0) * 3;
      const I = (1 - u) * (1 - u) * (0.8 + 0.4 * Math.abs(Math.sin(a * 1.7)));
      for (let v = 0; v < 3; v++) this.glow.vert(V[v * 3], V[v * 3 + 1], V[v * 3 + 2], kc[k] * I, kc[k + 1] * I, kc[k + 2] * I, 0.5);
      this.decoTris++;
    }
  }

  /** A small glowing diamond (decorative: the breathing point, touch marks). */
  private diamond(x: number, y: number, R: number, r: number, g: number, b: number, I: number): void {
    const cam = this.cam;
    const t = cam.objectT(y, R);
    const P = this.P;
    cam.point(x, y, t, P);
    const k = R * t;
    for (let q = 0; q < 4; q++) {
      if (this.glow.full()) return;
      const a0 = (q / 4) * Math.PI * 2;
      const a1 = ((q + 1) / 4) * Math.PI * 2;
      this.glow.vert(P[0], P[1], P[2], r * I * 1.4, g * I * 1.4, b * I * 1.4, 0);
      this.glow.vert(P[0] + Math.cos(a0) * k, P[1] + Math.sin(a0) * k, P[2], r * I * 0.5, g * I * 0.5, b * I * 0.5, 0);
      this.glow.vert(P[0] + Math.cos(a1) * k, P[1] + Math.sin(a1) * k, P[2], r * I * 0.5, g * I * 0.5, b * I * 0.5, 0);
      this.decoTris++;
    }
  }

  private touches(f: VideoFrame): void {
    const t = f.touches;
    const a = f.palette.accent;
    const cnt = Math.min(10, t.count);
    for (let k = 0; k < cnt; k++) {
      const o = TS.base + k * TS.stride;
      const id = t.data[o + TS.id];
      const x = t.data[o + TS.x];
      const y = t.data[o + TS.y];
      const state = t.data[o + TS.state] | 0;
      const charge = state === 2 ? Math.max(0, t.data[o + TS.radius]) : 0;
      // The touch guide: a disc of light on the floor straight under the finger, and a ring at the charge.
      this.sources.push(x, y, 0.022 + charge, 0.006, 0, 0.9, SRC.disc, -1);
      this.diamond(x, y, 0.009, a[0], a[1], a[2], 0.9);
      let isNew = true;
      for (let j = 0; j < this.lastTouchCount; j++) if (this.lastTouchIds[j] === id) isNew = false;
      if (isNew) {
        // A Contact Tick is audible: a few shards and a ripple may follow it (rule 1).
        this.burst(x, y, 6, 0.25, Kind.Pulse, 0.45, 0, 0);
        this.ripple(x, y, 0.5, 0.012, 0.6, 0.012, Kind.Pulse, 0.7);
      }
    }
    for (let k = 0; k < cnt; k++) this.lastTouchIds[k] = t.data[TS.base + k * TS.stride + TS.id];
    this.lastTouchCount = cnt;
  }

  /**
   * The boot screen (chip swap, Reseat, context restore): the floor's grid lit in the accent, rising
   * toward the horizon (the GL side reveals it row by row), and one body whose 23 facets circle in and
   * lock together as `u` goes 0 → 1.
   */
  buildBoot(f: VideoFrame, u: number): void {
    // The boot screen is the screen's own: screen su, no camera; the first real frame starts the camera afresh.
    f = this.screenFrame.of(f, zoomOf(f.screen));
    this.track.reset();
    this.zoom = 1;
    this.grid.set([1, 1, 0, 0]);
    this.solid.clear();
    this.glow.clear();
    this.sources.clear();
    this.lights.clear();
    this.objects = 0;
    this.objectFacets = 0;
    this.looseFacets = 0;
    this.decoTris = 0;
    const g = this.g;
    const cam = this.cam;
    cam.setWorld(f.screen.worldW, f.screen.worldH);
    readHorizonRom(f.memory, this.meshes);
    this.clock += f.dt;
    this.reduced = f.reducedMotion;
    const a = f.palette.accent;
    const k = Math.min(1, u * 2);
    for (let c = 0; c < 3; c++) {
      g.grid[c] = a[c] * 0.45 * k;
      g.sky[c] = a[c] * 0.12 * k;
      g.fog[c] = a[c] * 0.1 * k;
    }
    g.fogDensity = 0.03;
    g.lift = 0;
    g.pulsarN = 0;
    g.invert = 0;
    g.split = 0;
    g.bloom = 0.6;
    g.glitch = 0;
    g.black = false;
    const st = this.stateOf(-23);
    if (!st) return;
    st.q.set([0.2, 0.3, 0, 0.93]);
    const l = Math.hypot(st.q[0], st.q[1], st.q[2], st.q[3]);
    for (let i = 0; i < 4; i++) st.q[i] /= l;
    st.orderKind = -1;
    st.throwMask = 0;
    st.pmask = 0;
    for (let i = 0; i < FACETS; i++) {
      const t0 = 0.15 + (i / FACETS) * 0.5;
      const x = Math.max(0, Math.min(1, (u - t0) / 0.25));
      st.detach[i] = 1 - x * x * (3 - 2 * x);
    }
    const y = cam.horizonY * 0.35;
    const t = cam.objectT(y, 0.08);
    this.loss = 0;
    this.body(st, MESH.mass, 0, y, t, 0.08, a[0], a[1], a[2], 0.9, 0.2 + 0.6 * Math.max(0, u - 0.8) * 5, 0, Loose.Orbit, 3, 1);
    this.lightUnder(0, y, t, 0.08, a[0], a[1], a[2], 0.6 * k);
    this.sources.push(0, y, 0.02 + u * 0.6, 0.03, 0.012 * k, 0.5 * k, SRC.ring, -1);
    this.states.delete(-23);
    this.pool.push(st);
  }

  reset(): void {
    this.states.clear();
    this.rippleN = 0;
    this.lastKickSample = -1;
    this.energy = 0;
    this.presence = 0;
    for (let i = 0; i < this.debrisCap; i++) this.debris[i * DEBRIS_FLOATS + 10] = 0;
  }
}

