/**
 * Nebula's CPU side, per frame: turn the interpolated world, the fired events and the Chip Report
 * into GPU instance lists (shapes, splats, particles) and a few field-wide parameters.
 * No GL here, so it can be unit-tested. Allocation-free in steady state.
 *
 * The 23 fluid injectors: each visibly active object holds one. Beyond 23, objects share the nearest
 * injector and their light merges and goes muddy (17: "Over budget: injectors merge, colour goes muddy").
 */
import { VState, Visitor } from '../../../visitors/types';
import { SH, OF, OE, EF, Evt, EVT_SLOT, RH, VF, SNAP_HEADER, OBJ_STRIDE, SNAP_POINTS_BASE } from '../../../core/protocol';
import { Kind, Flag, Role } from '../../../core/types';
import { ringSpacing } from '../../../core/units';
import type { VideoFrame } from '../types';
import { drawStreamEnergy, drawEnergyFx, type EnergySink } from '../energy-shapes';
import { SHAPE } from './shaders';
import { ShockRings, isAnnihilation } from '../shock';
import { ViewAnchor, seamImages } from '../view-anchor';
import { harshStep, sharingIds, sharingTurn, sharingLit, rankOf, interferencePartners, snapSpacing, holdLook, PANIC_SPEED, hiveLive, hiveCellPos, swarmMote } from '../shared';

export const INJECTORS = 23;
export const INST_FLOATS = 16;
export const SPLAT_FLOATS = 10;
export const PARTICLE_FLOATS = 12;

export class InstanceList {
  readonly data: Float32Array;
  count = 0;
  constructor(readonly cap: number, readonly stride = INST_FLOATS) {
    this.data = new Float32Array(cap * stride);
  }
  /** Offset of a fresh record, or −1 when full. */
  next(): number {
    if (this.count >= this.cap) return -1;
    const o = this.count * this.stride;
    this.count++;
    return o;
  }
  clear(): void {
    this.count = 0;
  }
}

/** Decorative particle ring buffer. Only audible events spawn particles (rule 1). */
export class Particles {
  data: Float32Array;
  cap: number;
  private cursor = 0;
  /** Dirty range [lo, hi) in particles since the last upload; lo > hi means none. */
  dirtyLo = Infinity;
  dirtyHi = 0;
  /** Multiplier from the quality level (0 = off). */
  scale = 1;
  /**
   * The camera centre (26 N1): particles are born in world su (view + this), and the particle shader draws them
   * relative to the camera, so a burst stays where it happened while the camera moves. 0 while the field is closed.
   */
  originX = 0;
  originY = 0;
  constructor(cap: number) {
    this.cap = Math.max(1, cap);
    this.data = new Float32Array(this.cap * PARTICLE_FLOATS);
  }
  resize(cap: number): void {
    cap = Math.max(1, cap | 0);
    if (cap === this.cap) return;
    this.cap = cap;
    this.data = new Float32Array(cap * PARTICLE_FLOATS);
    this.cursor = 0;
    this.dirtyLo = 0;
    this.dirtyHi = cap;
  }
  spawn(x: number, y: number, vx: number, vy: number, birth: number, life: number, size: number, r: number, g: number, b: number, drag: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.cap;
    const o = i * PARTICLE_FLOATS;
    const d = this.data;
    d[o] = x + this.originX;
    d[o + 1] = y + this.originY;
    d[o + 2] = vx;
    d[o + 3] = vy;
    d[o + 4] = birth;
    d[o + 5] = life;
    d[o + 6] = size;
    d[o + 7] = Math.random();
    d[o + 8] = r;
    d[o + 9] = g;
    d[o + 10] = b;
    d[o + 11] = drag;
    if (i < this.dirtyLo) this.dirtyLo = i;
    if (i + 1 > this.dirtyHi) this.dirtyHi = i + 1;
  }
  clean(): void {
    this.dirtyLo = Infinity;
    this.dirtyHi = 0;
  }
}

/** Transient glow record: x, y, r, g, b, strength, radius, start, dur. */
const GLOW_FLOATS = 9;
const GLOW_CAP = 192;

/** Field-wide parameters for the GPU passes. */
export interface NebulaGlobals {
  kick: [number, number, number];
  pump: number;
  bass: number;
  wobble: number;
  bang: [number, number, number, number]; // origin xy, radius, distortion amplitude
  bangForce: number;
  bangBloom: number;
  invert: number;
  gather: number;
  voids: Float32Array; // 4 × (x, y, core, pull)
  voidRim: Float32Array; // 4 × (fill, presence, 0, 0)
  voidCount: number;
  /** Per-frame keep factors. */
  phosphorKeep: number;
  dyeKeep: number;
  velocityKeep: number;
  /** 0..1: how "lit" the world is (tint fades in with it; silence → darkness). */
  presence: number;
  split: number;
  haze: number;
  curl: number;
  viscosity: number;
  chroma: number;
  /** Before the first touch: only the breathing point. */
  black: boolean;
  /** Hold: multiplier on fluid time and decays (1 running; tiny while the light hangs). */
  motion: number;
  decay: number;
  /** Pressure 4 "Crush": palette collapses and light gets chunky. 0..1 (smoothed). */
  crush: number;
  /** Interference pairs: 4 × (source xy, partner xy), count, and the ring spacing. */
  interf: Float32Array;
  interfCount: number;
  spacing: number;
  /** The panic sweep: origin xy, radius, strength. */
  panic: [number, number, number, number];
}

/** Colour of a role's light when the event has no object (kind it most often belongs to). */
const ROLE_KIND = [Kind.Pulsar, Kind.Pulsar, Kind.Spark, Kind.Mass, Kind.Spark, Kind.Mass, Kind.Stream, Kind.Pulse, Kind.String, Kind.Pulse];

const MAX_OBJ = 256;

/** Stream energies (27) in the Dimension's kind colours: Plasma the Stream's, Fire the Mass's ember, Lightning the Pulse's, Acid the String's. */
const ENERGY_KIND = [Kind.Stream, Kind.Mass, Kind.Pulse, Kind.String];

export class NebulaScene {
  /** Stream energies (27): shapes as instanced quads, in su (energy-shapes.ts). */
  private eKinds: ArrayLike<number> = new Float32Array(24).fill(1);
  private eK = Kind.Stream * 3;
  private readonly eSink: EnergySink = {
    line: (x0, y0, x1, y1, I, w) => {
      if (!(I > 0.02)) return;
      const c = this.eKinds;
      const k = this.eK;
      const ww = Math.max(0.0015, w);
      this.quad(SHAPE.seg, x0, y0, ww * 4.5, c[k], c[k + 1], c[k + 2], I, x1, y1, ww, 0.75, 0);
    },
    dot: (x, y, r, I) => {
      if (!(I > 0.02)) return;
      const c = this.eKinds;
      const k = this.eK;
      this.quad(SHAPE.dot, x, y, r * 4, c[k], c[k + 1], c[k + 2], I, r, 0.35);
    },
    ring: (x, y, r, I) => {
      if (!(I > 0.02)) return;
      const c = this.eKinds;
      const k = this.eK;
      this.quad(SHAPE.ring, x, y, 0, c[k], c[k + 1], c[k + 2], I, r, 0.003, 0.003, 0, 0, 0, 0);
    },
    tone: (e) => {
      this.eK = (ENERGY_KIND[e] ?? Kind.Stream) * 3;
    },
  };

  /** Annihilation shock rings (22 §Collisions): a radial shove of the fluid and a glowing double ring. */
  readonly shock = new ShockRings();
  readonly quads = new InstanceList(4096);
  /** Zoomed out with the field open, Beat Rings of several Pulsars and their copies across the seam add up (26 N1). */
  readonly rings = new InstanceList(4096);
  readonly dye = new InstanceList(1536, SPLAT_FLOATS);
  readonly vel = new InstanceList(768, SPLAT_FLOATS);
  readonly particles: Particles;
  readonly g: NebulaGlobals = {
    kick: [0, 0, 0],
    pump: 0,
    bass: 0,
    wobble: 0,
    bang: [0, 0, 0, 0],
    bangForce: 0,
    bangBloom: 0,
    invert: 0,
    gather: 0,
    voids: new Float32Array(16),
    voidRim: new Float32Array(16),
    voidCount: 0,
    phosphorKeep: 0.8,
    dyeKeep: 0.99,
    velocityKeep: 0.99,
    presence: 0,
    split: 0,
    haze: 0,
    curl: 18,
    viscosity: 0,
    chroma: 0,
    black: true,
    motion: 1,
    decay: 1,
    crush: 0,
    interf: new Float32Array(16),
    interfCount: 0,
    spacing: 0.25,
    panic: [0, 0, 0, 0],
  };

  /** Injector accounting (for stats and the over-budget look). */
  injectorsUsed = 0;
  sharing = 0;

  private glows = new Float32Array(GLOW_CAP * GLOW_FLOATS);
  private glowCount = 0;
  private held = new Set<number>();
  private heldNext = new Set<number>();
  private score = new Float32Array(MAX_OBJ);
  private order = new Int32Array(MAX_OBJ);
  private owner = new Int32Array(MAX_OBJ); // object index → injector slot, −1 none
  private injObj = new Int32Array(INJECTORS); // injector slot → object index
  private injCol = new Float32Array(INJECTORS * 3);
  private injMembers = new Int32Array(INJECTORS);
  private objCol = new Float32Array(MAX_OBJ * 3);
  private objBright = new Float32Array(MAX_OBJ);
  private idIndex = new Map<number, number>();
  private lastKickSample = -1;
  private kickWall = -10;
  private kickLevel = 0;
  /** Remembered positions are in WORLD su (26 N1: `view` hands them out in this frame's view; identity when closed). */
  private readonly view = new ViewAnchor();
  private readonly seam = new Float64Array(18);
  private kickX = 0;
  private kickY = 0;
  private bangWall = -10;
  private bangX = 0;
  private bangY = 0;
  private energy = 0;
  private presence = 0;
  private lastTouchIds = new Float64Array(16).fill(-1);
  private lastTouchCount = 0;
  /** Particle / decoration clock: wall time that slows to a crawl while the World is held. */
  private wall = 0;
  /** Visual clock for decoration motion (motes, shimmer, jitter): frozen with the World in Hold. */
  clock = 0;
  private holdSince = -1;
  private panicWall = -10;
  private panicX = 0;
  private panicY = 0;
  private shareIds = new Float64Array(48);
  private shareN = 0;
  private shareTurn = 0;
  private partner = new Int32Array(MAX_OBJ);
  /** Object index → interference pair slot + 1 (0 = none). */
  private interfSlot = new Int32Array(MAX_OBJ);

  constructor(particleCap = 8192) {
    this.particles = new Particles(particleCap);
  }

  // ───────────────────────── helpers ─────────────────────────

  private quad(shape: number, x: number, y: number, ext: number, r: number, g: number, b: number, I: number, p0 = 0, p1 = 0, p2 = 0, p3 = 0, p4 = 0, p5 = 0, p6 = 0, p7 = 0): void {
    const L = shape === SHAPE.ring || shape === SHAPE.beatRing ? this.rings : this.quads;
    const o = L.next();
    if (o < 0) return;
    const d = L.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = ext;
    d[o + 3] = shape;
    d[o + 4] = r;
    d[o + 5] = g;
    d[o + 6] = b;
    d[o + 7] = I;
    d[o + 8] = p0;
    d[o + 9] = p1;
    d[o + 10] = p2;
    d[o + 11] = p3;
    d[o + 12] = p4;
    d[o + 13] = p5;
    d[o + 14] = p6;
    d[o + 15] = p7;
  }

  private splat(list: InstanceList, x: number, y: number, radius: number, a: number, b: number, c: number, dirX = 0, dirY = 0, aniso = 1): void {
    const o = list.next();
    if (o < 0) return;
    const d = list.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = radius;
    d[o + 3] = aniso;
    d[o + 4] = a;
    d[o + 5] = b;
    d[o + 6] = c;
    d[o + 7] = 0;
    d[o + 8] = dirX;
    d[o + 9] = dirY;
  }

  private addGlow(x: number, y: number, r: number, g: number, b: number, strength: number, radius: number, dur: number): void {
    let k = this.glowCount;
    if (k >= GLOW_CAP) {
      // Replace the oldest.
      k = 0;
      for (let i = 1; i < GLOW_CAP; i++) if (this.glows[i * GLOW_FLOATS + 7] < this.glows[k * GLOW_FLOATS + 7]) k = i;
    } else this.glowCount++;
    const o = k * GLOW_FLOATS;
    const G = this.glows;
    G[o] = this.view.toWorldX(x);
    G[o + 1] = this.view.toWorldY(y);
    G[o + 2] = r;
    G[o + 3] = g;
    G[o + 4] = b;
    G[o + 5] = strength;
    G[o + 6] = radius;
    G[o + 7] = this.wall;
    G[o + 8] = dur;
  }

  private burst(x: number, y: number, n: number, speed: number, r: number, g: number, b: number, life: number, size: number, spread = 1, dirX = 0, dirY = 0): void {
    const P = this.particles;
    const count = Math.floor(n * P.scale);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.25 + Math.random() * 0.9);
      let vx = Math.cos(a) * s * spread + dirX * speed;
      let vy = Math.sin(a) * s * spread + dirY * speed;
      if (spread < 1) {
        vx += dirX * s;
        vy += dirY * s;
      }
      const tw = 0.75 + Math.random() * 0.5;
      P.spawn(x, y, vx, vy, this.wall, life * (0.5 + Math.random() * 0.8), size * (0.6 + Math.random() * 0.8), r * tw, g * tw, b * tw, 2.2);
    }
  }

  // ───────────────────────── build ─────────────────────────

  build(f: VideoFrame): void {
    this.quads.clear();
    this.rings.clear();
    this.dye.clear();
    this.vel.clear();
    const V = this.view.update(f.screen);
    this.particles.originX = V.open ? V.x : 0;
    this.particles.originY = V.open ? V.y : 0;
    const g = this.g;
    // Hold: the World is frozen and the light hangs (decays nearly stop); a full stop settles to dark.
    const holdState = f.hasWorld ? f.snap[SH.hold] | 0 : 0;
    if (holdState > 0 && this.holdSince < 0) this.holdSince = f.wall;
    if (holdState === 0) this.holdSince = -1;
    const hl = holdLook(holdState, this.holdSince < 0 ? 0 : f.wall - this.holdSince);
    g.motion += (hl.motion - g.motion) * Math.min(1, f.dt * 10);
    g.decay = hl.decay;
    this.clock += f.dt * g.motion;
    this.wall = this.clock;
    g.voidCount = 0;
    const s = f.snap;
    const pal = f.palette;
    const kc = pal.kinds;
    const rm = f.reducedMotion;
    const px = 1 / Math.max(1, f.screen.pxPerSu);
    const cssPx = 1 / Math.max(1, f.screen.cssPerSu);
    const n = f.hasWorld ? Math.min(MAX_OBJ, s[SH.objectCount] | 0) : 0;
    const rep = f.report;
    const dt = f.dt;
    const sr = f.sampleRate > 0 ? f.sampleRate : 48000;
    const beat = f.hasWorld ? s[SH.beat] : 0;
    const started = f.touched || (f.hasWorld && s[SH.started] > 0);
    g.black = !started;

    // Index objects by id.
    this.idIndex.clear();
    for (let i = 0; i < n; i++) this.idIndex.set(s[SNAP_HEADER + i * OBJ_STRIDE + OF.id], i);

    // ── Events whose sound has landed ──
    this.events(f);
    this.shock.update(f.fired, f.wall, f.reducedMotion, f.screen);

    // ── Sound back to world: master signals ──
    const peak = rep ? rep[RH.peak] : 0;
    let voiceSum = 0;
    if (rep) {
      const vc = Math.min(48, rep[RH.voiceCount] | 0);
      for (let v = 0; v < vc; v++) voiceSum += rep[80 + v * 8 + VF.amp];
    }
    const loud = rep ? Math.min(1, Math.max(peak, voiceSum * 0.25)) : 0;
    // Before audio exists, temperature stands in for loudness.
    let heatSum = 0;
    for (let i = 0; i < n; i++) heatSum += s[SNAP_HEADER + i * OBJ_STRIDE + OF.temperature];
    const target = rep ? loud : Math.min(1, heatSum * 0.15);
    this.energy += (target - this.energy) * Math.min(1, dt * (target > this.energy ? 8 : 0.9));
    // Presence: the void takes on the Dimension's tint while there is light; silence → black.
    const presTarget = started ? Math.min(1, this.energy * 2.5 + (n > 0 ? 0.15 : 0)) : 0;
    this.presence += (presTarget - this.presence) * Math.min(1, dt * 0.8);
    g.presence = this.presence;

    // Kick: new transient from the report (or the Governor's schedule in the snapshot).
    const kickT = Math.max(rep ? rep[RH.lastKickTime] : -1, f.hasWorld ? s[SH.lastKickTime] : -1);
    if (kickT > this.lastKickSample && (Number.isNaN(f.sample) || kickT <= f.sample + sr * 0.004)) {
      this.lastKickSample = kickT;
      const age = Number.isNaN(f.sample) ? 0 : Math.max(0, (f.sample - kickT) / sr);
      if (age < 0.15) {
        this.kickWall = f.wall - age;
        this.kickLevel = rep && rep[RH.kickLevel] > 0 ? rep[RH.kickLevel] : 0.8;
        const ai = this.idIndex.get(s[SH.anchorId]);
        if (ai !== undefined) {
          this.kickX = V.toWorldX(s[SNAP_HEADER + ai * OBJ_STRIDE + OF.x]);
          this.kickY = V.toWorldY(s[SNAP_HEADER + ai * OBJ_STRIDE + OF.y]);
        }
      }
    }
    const kAge = f.wall - this.kickWall;
    const kEnv = kAge >= 0 && kAge < 0.5 ? this.kickLevel * Math.exp(-kAge / 0.085) : 0;
    const motion = rm ? 0.25 : 1;
    g.kick[0] = V.toViewX(this.kickX);
    g.kick[1] = V.toViewY(this.kickY);
    g.kick[2] = kEnv * 7 * motion;
    g.pump = kEnv * 0.011 * motion;
    const bass = rep ? rep[RH.bassEnergy] : 0;
    g.bass = bass * 0.9 * motion;
    g.wobble = bass * 0.0022 * motion;
    // Master clipping → RGB split at the edges.
    const clip = rep ? Math.min(1, rep[RH.clipping] * 0.6 + Math.max(0, rep[RH.gainReduction]) / 12) : 0;
    g.split += (clip - g.split) * Math.min(1, dt * (clip > g.split ? 20 : 3));

    // Laws → fluid and phosphor. Phosphor persistence follows the audio decay: elasticity (decay
    // length) and echoes make it hazy; dry scenes are crisp.
    const el = f.hasWorld ? s[SH.elasticity] : 0.5;
    const visc = f.hasWorld ? s[SH.viscosity] : 0.3;
    const echoes = rep ? Math.min(4, rep[RH.echoCount]) : 0;
    const tauPhos = 0.03 + 0.2 * el * el + 0.035 * echoes;
    g.phosphorKeep = Math.exp((-dt * g.decay) / tauPhos);
    g.haze = Math.min(1, el * 0.8 + echoes * 0.08);
    const tauDye = 0.35 + 1.1 * (0.3 + 0.7 * el) * (0.35 + 0.65 * Math.min(1, this.energy * 3 + 0.25));
    g.dyeKeep = Math.exp((-dt * g.decay) / tauDye);
    g.velocityKeep = Math.exp(-dt * (0.35 + visc * 2.2));
    // Pressure 4 (Crush): the palette collapses and the light gets chunky (03 §Pressure, Sight).
    const stage = rep ? rep[RH.pressure] | 0 : 1;
    g.crush += ((stage >= 4 ? 1 : 0) - g.crush) * Math.min(1, dt * (stage >= 4 ? 6 : 1.2));
    g.viscosity = visc;
    g.curl = 22 * (1 - visc * 0.6);

    // Crunch phase and the Bang.
    const phase = f.hasWorld ? s[SH.crunchPhase] : 0;
    g.gather = phase === 1 ? 0.9 * motion : 0;
    g.chroma = phase === 1 ? 0.6 : 0;
    const bangT = f.hasWorld ? s[SH.bangTime] : 0;
    if (bangT > 0 && !Number.isNaN(f.sample)) {
      const age = (f.sample - bangT) / sr;
      if (age >= 0 && age < 3 && f.wall - age > this.bangWall + 0.5) {
        this.bangWall = f.wall - age;
        this.bangX = 0;
        this.bangY = 0;
        this.bangBurst(f);
      }
    }
    const bAge = f.wall - this.bangWall;
    if (bAge >= 0 && bAge < 2.5) {
      const fade = Math.max(0, 1 - bAge / 1.6);
      g.bang[0] = V.toViewX(this.bangX);
      g.bang[1] = V.toViewY(this.bangY);
      g.bang[2] = bAge * 1.45;
      g.bang[3] = 0.03 * fade * fade * (rm ? 0.3 : 1);
      g.bangForce = 9 * fade * motion;
      g.bangBloom = Math.exp(-bAge * 2.2) * (f.safeLight ? 0.7 : 2.4);
      g.invert = bAge < 0.7 ? Math.exp(-bAge * 6) * (f.safeLight ? 0.85 : 1) : 0;
      g.split = Math.max(g.split, 0.8 * fade);
    } else {
      g.bang[3] = 0;
      g.bangForce = 0;
      g.bangBloom = 0;
      g.invert = 0;
    }

    // ── Interference pairs: rings of these Pulsars show their nodes (dark) and antinodes (bright) ──
    g.spacing = f.hasWorld ? snapSpacing(s) : 0.25;
    g.interfCount = 0;
    this.interfSlot.fill(0, 0, n);
    if (interferencePartners(s, n, this.partner) > 0) {
      for (let i = 0; i < n && g.interfCount < 4; i++) {
        const j = this.partner[i];
        if (j < 0) continue;
        const k = g.interfCount++;
        const oi = SNAP_HEADER + i * OBJ_STRIDE;
        const oj = SNAP_HEADER + j * OBJ_STRIDE;
        g.interf[k * 4] = s[oi + OF.x];
        g.interf[k * 4 + 1] = s[oi + OF.y];
        g.interf[k * 4 + 2] = s[oj + OF.x];
        g.interf[k * 4 + 3] = s[oj + OF.y];
        this.interfSlot[i] = k + 1;
      }
    }

    // ── Pressure 3: who is time-sharing, and whose turn it is (tick-derived, slowed for Safe Light) ──
    this.shareN = sharingIds(rep, this.shareIds);
    const tickRate = rep && rep[RH.tickRate] > 0 ? rep[RH.tickRate] : 60;
    this.shareTurn = sharingTurn(f.time, f.wall, tickRate, f.safeLight ? 2.5 : 6, this.shareN);

    // ── The panic sweep: a wipe of light racing out at the World's doom speed ──
    const pAge = f.wall - this.panicWall;
    if (pAge >= 0 && pAge < 2.2) {
      const fade = 1 - pAge / 2.2;
      g.panic[0] = V.toViewX(this.panicX);
      g.panic[1] = V.toViewY(this.panicY);
      g.panic[2] = pAge * PANIC_SPEED;
      g.panic[3] = fade * motion;
      const a = f.palette.accent;
      this.quad(SHAPE.ring, g.panic[0], g.panic[1], 0, a[0] * 0.6 + 0.4, a[1] * 0.6 + 0.4, a[2] * 0.6 + 0.4, 1.1 * fade, g.panic[2], 0.006, 0.004, 3, 0.03, 0, 1);
    } else g.panic[3] = 0;

    // ── Injector assignment (the 23) ──
    this.assignInjectors(f, n);

    // ── Beat Rings around Pulsars ──
    const ringA = f.hasWorld ? s[SH.ringAlpha] : 0;
    if (ringA > 0.001) {
      const spacing = ringSpacing(s[SH.beatsPerBar] || 4, s[SH.timeMul] || 1);
      const maxR = Math.hypot(f.screen.worldW, f.screen.worldH);
      const bpb = s[SH.beatsPerBar] || 4;
      for (let i = 0; i < n; i++) {
        const o = SNAP_HEADER + i * OBJ_STRIDE;
        if (s[o + OF.kind] !== Kind.Pulsar) continue;
        const x = s[o + OF.x];
        const y = s[o + OF.y];
        const anchor = (s[o + OF.flags] & Flag.Anchor) !== 0;
        const c = Kind.Pulsar * 3;
        const fb = s[SH.beat] - Math.floor(s[SH.beat] / bpb) * bpb; // beat within bar
        // Wavefronts wrap with the field: the copies across the seam that reach the view (one while closed).
        const copies = seamImages(x, y, maxR, f.screen, this.seam);
        for (let ci = 0; ci < copies; ci++) {
          const cx = x + this.seam[ci * 2];
          const cy = y + this.seam[ci * 2 + 1];
          for (let k = 1; k * spacing < maxR && k < 40; k++) {
            const R = k * spacing;
            // The ring for the beat that's about to land glows a little: distance is time.
            const near = Math.max(0, 1 - Math.abs(((fb + 1e-6) % bpb) - (k % bpb)) * 1.5);
            const bar = k % bpb === 0 ? 1.6 : 1;
            const a = (ringA * (anchor ? 0.2 : 0.12) * bar * (1 + near * 0.6)) / (1 + k * 0.22);
            this.quad(SHAPE.beatRing, cx, cy, 0, kc[c], kc[c + 1], kc[c + 2], 1, R, a, Math.round((R * 2 * Math.PI) / 0.018), k * 0.3, 0, 0, 0, this.interfSlot[i]);
          }
        }
      }
    }

    // ── The Bang's shockwave: a bright ring racing outward ──
    if (bAge >= 0 && bAge < 2) {
      const a = f.palette.accent;
      const fade = Math.pow(1 - bAge / 2, 2);
      const R = g.bang[2];
      this.quad(SHAPE.ring, g.bang[0], g.bang[1], 0, a[0] * 0.5 + 0.5, a[1] * 0.5 + 0.5, a[2] * 0.5 + 0.5, (f.safeLight ? 1.3 : 2.2) * fade, R, 0.006 + bAge * 0.01, 0.006 * fade, 2, 0.035, 0, 1);
      this.quad(SHAPE.ring, g.bang[0], g.bang[1], 0, kc[0], kc[1], kc[2], 0.8 * fade, R * 0.82, 0.004, 0.004, 0, 0, 0, 0);
    }

    // ── Annihilation shock rings: a glowing double ring with a fringe, racing out and fading (by shape: the only
    //    double-lined ring that grows from a collision). Ramped and faded for Safe Light; an outline, never a fill. ──
    {
      const a = f.palette.accent;
      for (let si = 0; si < this.shock.count; si++) {
        const sk = this.shock.list[si];
        if (sk.level < 0.01) continue;
        const I = 1.5 * sk.level;
        this.quad(SHAPE.ring, sk.x, sk.y, 0, a[0] * 0.4 + 0.6, a[1] * 0.4 + 0.6, a[2] * 0.4 + 0.6, I, sk.r, 0.004 + 0.004 * sk.p, 0.004, 1, 0.02, 0.006, 1);
      }
    }

    // ── Matter ──
    for (let i = 0; i < n; i++) this.matter(f, i, px, cssPx, beat);
    // Stream energies (27): Acid pools and drops, Lightning arcs.
    this.eKinds = f.palette.kinds;
    drawEnergyFx(f.snap, f.sampleRate, 0.9, f.reducedMotion, this.eSink);

    // ── Transient glows (Deferred Flashes etc.) ──
    const G = this.glows;
    let w = 0;
    for (let i = 0; i < this.glowCount; i++) {
      const o = i * GLOW_FLOATS;
      const age = this.clock - G[o + 7];
      if (age > G[o + 8] || age < -1) continue;
      if (w !== i) G.copyWithin(w * GLOW_FLOATS, o, o + GLOW_FLOATS);
      const q = w * GLOW_FLOATS;
      w++;
      const u = Math.max(0, age) / G[q + 8];
      const I = G[q + 5] * Math.pow(1 - u, 2) * (age < 0.016 ? 1.25 : 1);
      const R = G[q + 6] * (1 + u * 0.8);
      this.quad(SHAPE.dot, V.toViewX(G[q]), V.toViewY(G[q + 1]), R * 4, G[q + 2], G[q + 3], G[q + 4], I, R, 0.35);
    }
    this.glowCount = w;

    // ── Touches: instant glow on the very next frame (rule 2) ──
    this.touches(f);

    // ── Before the first touch: one faint breathing point at the centre ──
    if (!started) {
      const br = 0.5 + 0.5 * Math.sin((f.wall * Math.PI * 2) / 4.2);
      const a = pal.accent;
      this.quad(SHAPE.dot, 0, 0, 0.05, a[0] * 0.6 + 0.4, a[1] * 0.6 + 0.4, a[2] * 0.6 + 0.4, 0.1 + 0.22 * br, 0.0035 + 0.0015 * br, 0.5);
    }

    // First-touch ripple (render-local; the real Pulse follows from the Sim).
    if (f.firstTouch.active) {
      const age = f.firstTouch.age;
      const R = 0.02 + age * 0.55;
      const I = Math.exp(-age * 1.1) * 1.6;
      const c = pal.kinds;
      this.quad(SHAPE.ring, f.firstTouch.x, f.firstTouch.y, 0, c[0], c[1], c[2], I, R, 0.004 + age * 0.004, 0.0015, 2, 0.03);
      if (age < 0.05) {
        const a = pal.accent;
        this.splat(this.dye, f.firstTouch.x, f.firstTouch.y, 0.05, a[0] * 0.9, a[1] * 0.9, a[2] * 0.9);
      }
    }
  }

  private events(f: VideoFrame): void {
    const ev = f.fired;
    const kc = f.palette.kinds;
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
      const c = (kind | 0) * 3;
      const r = kc[c];
      const g = kc[c + 1];
      const b = kc[c + 2];
      const px = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.x] : x;
      const py = oi !== undefined ? s[SNAP_HEADER + oi * OBJ_STRIDE + OF.y] : y;
      switch (type) {
        case Evt.flash: {
          // Deferred Flash: the sound of this object lands now — brightness peaks at this instant.
          const role = d[o + EF.role] | 0;
          const big = role === Role.Kick ? 1.3 : role === Role.Snare ? 1.15 : 1;
          this.addGlow(px, py, r, g, b, 0.75 * st * big + 0.15, 0.011 + 0.017 * st, 0.24 + 0.25 * st);
          this.splat(this.dye, px, py, 0.03 + 0.035 * st, r * st * 0.17, g * st * 0.17, b * st * 0.17);
          this.ringShove(px, py, 0.25 * st, 0.05);
          this.burst(px, py, 10 + 36 * st, 0.25 + 0.35 * st, r * 1.4, g * 1.4, b * 1.4, 0.7, 0.0045);
          break;
        }
        case Evt.strike:
          this.addGlow(px, py, r, g, b, 0.45 * st + 0.1, 0.012, 0.12);
          this.burst(px, py, 3 + 6 * st, 0.15, r, g, b, 0.35, 0.0035);
          break;
        case Evt.pulsarFire: {
          const k = d[o + EF.b] | 0;
          this.addGlow(px, py, r, g, b, k ? 0.75 : 0.35, 0.026, k ? 0.26 : 0.16);
          if (k) this.burst(px, py, k === 1 ? 40 : 26, k === 1 ? 0.5 : 0.7, r * 1.3, g * 1.3, b * 1.3, 0.8, 0.004);
          this.ringShove(px, py, k === 1 ? 0.6 : 0.3, 0.06);
          break;
        }
        case Evt.collision: {
          // Colours add on collision (07 mixing rule): both kinds' light at once.
          const ob = this.idIndex.get(d[o + EF.a]);
          const kb = ob !== undefined ? s[SNAP_HEADER + ob * OBJ_STRIDE + OF.kind] * 3 : c;
          const mr = r + kc[kb];
          const mg = g + kc[kb + 1];
          const mb = b + kc[kb + 2];
          this.addGlow(x, y, mr * 0.7, mg * 0.7, mb * 0.7, 0.6 + st, 0.02 + 0.02 * st, 0.25);
          this.splat(this.dye, x, y, 0.04, mr * st * 0.45, mg * st * 0.45, mb * st * 0.45);
          this.burst(x, y, 12 + 40 * st, 0.4 + 0.4 * st, mr * 0.8, mg * 0.8, mb * 0.8, 0.6, 0.004);
          // Annihilation: the fluid is shoved outward in a ring (the shock itself is drawn each frame below).
          if (isAnnihilation(d, o)) this.ringShove(x, y, f.reducedMotion ? 0.35 : 0.9, f.reducedMotion ? 0.04 : 0.07);
          break;
        }
        case Evt.edgeHit: {
          const edge = d[o + EF.a] | 0;
          const nx = edge === 0 ? 1 : edge === 1 ? -1 : 0;
          const ny = edge === 2 ? 1 : edge === 3 ? -1 : 0;
          this.burst(px, py, 6 + 14 * st, 0.35, r, g, b, 0.45, 0.0035, 0.6, nx, ny);
          this.addGlow(px, py, r, g, b, 0.4 * st + 0.1, 0.014, 0.15);
          break;
        }
        case Evt.fuse:
          this.addGlow(px, py, r, g, b, 1.4, 0.05, 0.5);
          this.burst(px, py, 50, 0.3, r * 1.2, g * 1.2, b * 1.2, 1.0, 0.0045);
          break;
        case Evt.split:
          this.addGlow(px, py, r, g, b, 1.0, 0.04, 0.4);
          this.burst(px, py, 30, 0.5, r, g, b, 0.8, 0.004);
          break;
        case Evt.swallow: {
          const vi = this.idIndex.get(d[o + EF.a]);
          const vx = vi !== undefined ? s[SNAP_HEADER + vi * OBJ_STRIDE + OF.x] : x;
          const vy = vi !== undefined ? s[SNAP_HEADER + vi * OBJ_STRIDE + OF.y] : y;
          const P = this.particles;
          const count = Math.floor(40 * P.scale);
          for (let i = 0; i < count; i++) {
            const a = Math.random() * Math.PI * 2;
            const R = 0.08 + Math.random() * 0.06;
            const sx = vx + Math.cos(a) * R;
            const sy = vy + Math.sin(a) * R;
            // Spiral inward.
            P.spawn(sx, sy, (vx - sx) * 2.5 - Math.sin(a) * 0.2, (vy - sy) * 2.5 + Math.cos(a) * 0.2, this.wall, 0.6, 0.004, r, g, b, 1.2);
          }
          break;
        }
        case Evt.bang:
          if (f.wall > this.bangWall + 0.5) {
            this.bangWall = f.wall;
            this.bangX = 0;
            this.bangY = 0;
            this.bangBurst(f);
          }
          break;
        case Evt.kickShove:
          this.kickX = this.view.toWorldX(x);
          this.kickY = this.view.toWorldY(y);
          break;
        case Evt.panicSweep:
          this.panicWall = f.wall;
          this.panicX = this.view.toWorldX(x || 0);
          this.panicY = this.view.toWorldY(y || 0);
          break;
        default:
          break;
      }
    }
  }

  private ringShove(x: number, y: number, strength: number, r: number): void {
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const cx = Math.cos(a);
      const cy = Math.sin(a);
      this.splat(this.vel, x + cx * r, y + cy * r, r * 0.7, cx * strength, cy * strength, 0);
    }
  }

  private bangBurst(f: VideoFrame): void {
    const a = f.palette.accent;
    const kc = f.palette.kinds;
    // The Bang's centre is the world's (0, 0): in this frame's view.
    const bx = this.view.toViewX(this.bangX);
    const by = this.view.toViewY(this.bangY);
    // Every kind's light flies out at once; the fluid gets a modest flash (a bloom, not a white-out).
    for (let k = 0; k < 7; k++) {
      const c = k * 3;
      this.burst(bx, by, 110, 1.4, kc[c] * 1.5, kc[c + 1] * 1.5, kc[c + 2] * 1.5, 1.6, 0.005);
    }
    const d = f.safeLight ? 0.3 : 0.6;
    this.splat(this.dye, bx, by, 0.07, a[0] * d, a[1] * d, a[2] * d);
    this.ringShove(bx, by, 1.1, 0.1);
  }

  private assignInjectors(f: VideoFrame, n: number): void {
    const s = f.snap;
    const sc = this.score;
    let m = 0;
    for (let i = 0; i < n; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      const kind = s[o + OF.kind];
      this.owner[i] = -1;
      // Pulses are analytic rings (crisp light, no fluid); Voids swallow light.
      if (kind === Kind.Pulse || kind === Kind.Void) continue;
      const id = s[o + OF.id];
      const vo = f.voices.get(id);
      const amp = vo >= 0 && f.report ? f.report[vo + VF.amp] : 0;
      const speed = Math.hypot(s[o + OF.vx], s[o + OF.vy]);
      let v = 0.2 + s[o + OF.temperature] + amp * 2 + Math.min(1, speed);
      if (kind === Kind.Pulsar || kind === Kind.Stream) v += 0.6;
      if (kind === Kind.Spark && !(s[o + OF.flags] & Flag.Audible)) v -= 0.25;
      if (this.held.has(id)) v += 0.35; // stickiness: injectors don't hop between objects every frame
      sc[i] = v;
      this.order[m++] = i;
    }
    // Partial sort: top 23 by score (insertion sort over a small list).
    for (let a = 1; a < m; a++) {
      const k = this.order[a];
      let b = a - 1;
      while (b >= 0 && sc[this.order[b]] < sc[k]) {
        this.order[b + 1] = this.order[b];
        b--;
      }
      this.order[b + 1] = k;
    }
    const kc = f.palette.kinds;
    const used = Math.min(INJECTORS, m);
    this.heldNext.clear();
    for (let j = 0; j < used; j++) {
      const i = this.order[j];
      this.owner[i] = j;
      this.injObj[j] = i;
      this.injMembers[j] = 1;
      const kind = s[SNAP_HEADER + i * OBJ_STRIDE + OF.kind] | 0;
      this.injCol[j * 3] = kc[kind * 3];
      this.injCol[j * 3 + 1] = kc[kind * 3 + 1];
      this.injCol[j * 3 + 2] = kc[kind * 3 + 2];
      this.heldNext.add(s[SNAP_HEADER + i * OBJ_STRIDE + OF.id]);
    }
    // Over budget: share the nearest injector; colours merge.
    for (let j = used; j < m; j++) {
      const i = this.order[j];
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      const x = s[o + OF.x];
      const y = s[o + OF.y];
      let best = 0;
      let bd = Infinity;
      for (let q = 0; q < used; q++) {
        const oq = SNAP_HEADER + this.injObj[q] * OBJ_STRIDE;
        const dd = (s[oq + OF.x] - x) ** 2 + (s[oq + OF.y] - y) ** 2;
        if (dd < bd) {
          bd = dd;
          best = q;
        }
      }
      this.owner[i] = best;
      const kind = s[o + OF.kind] | 0;
      this.injCol[best * 3] += kc[kind * 3];
      this.injCol[best * 3 + 1] += kc[kind * 3 + 1];
      this.injCol[best * 3 + 2] += kc[kind * 3 + 2];
      this.injMembers[best]++;
    }
    // Average and muddy shared injectors: desaturate toward a dull brown-grey.
    for (let q = 0; q < used; q++) {
      const mem = this.injMembers[q];
      if (mem <= 1) continue;
      const r = this.injCol[q * 3] / mem;
      const g = this.injCol[q * 3 + 1] / mem;
      const b = this.injCol[q * 3 + 2] / mem;
      const l = 0.3 * r + 0.55 * g + 0.15 * b;
      const mud = Math.min(0.75, 0.3 + 0.15 * mem);
      this.injCol[q * 3] = r * (1 - mud) + l * 0.95 * mud;
      this.injCol[q * 3 + 1] = g * (1 - mud) + l * 0.78 * mud;
      this.injCol[q * 3 + 2] = b * (1 - mud) + l * 0.55 * mud;
    }
    for (let i = 0; i < n; i++) {
      const q = this.owner[i];
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      const kind = s[o + OF.kind] | 0;
      if (q < 0) {
        this.objCol[i * 3] = kc[kind * 3];
        this.objCol[i * 3 + 1] = kc[kind * 3 + 1];
        this.objCol[i * 3 + 2] = kc[kind * 3 + 2];
        this.objBright[i] = 1;
      } else if (this.injMembers[q] > 1) {
        // Shared: an object's own light keeps its hue a little, but merges and dims.
        this.objCol[i * 3] = kc[kind * 3] * 0.35 + this.injCol[q * 3] * 0.65;
        this.objCol[i * 3 + 1] = kc[kind * 3 + 1] * 0.35 + this.injCol[q * 3 + 1] * 0.65;
        this.objCol[i * 3 + 2] = kc[kind * 3 + 2] * 0.35 + this.injCol[q * 3 + 2] * 0.65;
        this.objBright[i] = this.injObj[q] === i ? 0.9 : 0.6;
      } else {
        this.objCol[i * 3] = kc[kind * 3];
        this.objCol[i * 3 + 1] = kc[kind * 3 + 1];
        this.objCol[i * 3 + 2] = kc[kind * 3 + 2];
        this.objBright[i] = 1;
      }
    }
    const tmp = this.held;
    this.held = this.heldNext;
    this.heldNext = tmp;
    this.injectorsUsed = used;
    this.sharing = Math.max(0, m - used);
  }

  /** Whether object i pours light into the fluid this frame (holds or is the head of an injector). */
  private pours(i: number): boolean {
    const q = this.owner[i];
    return q >= 0 && this.injObj[q] === i;
  }

  private matter(f: VideoFrame, i: number, px: number, cssPx: number, beat: number): void {
    const s = f.snap;
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const kind = s[o + OF.kind] | 0;
    const id = s[o + OF.id];
    const x = s[o + OF.x];
    const y = s[o + OF.y];
    const vx = s[o + OF.vx];
    const vy = s[o + OF.vy];
    const rad = s[o + OF.radius];
    const temp = Math.max(0, s[o + OF.temperature]);
    const flags = s[o + OF.flags];
    const dying = (flags & Flag.Dying) !== 0;
    let r = this.objCol[i * 3];
    let g = this.objCol[i * 3 + 1];
    let b = this.objCol[i * 3 + 2];
    const vo = f.voices.get(id);
    const rep = f.report;
    const amp = vo >= 0 && rep ? Math.min(1, rep[vo + VF.amp]) : 0;
    const pitch = vo >= 0 && rep ? rep[vo + VF.pitch] : 0;
    const harsh = vo >= 0 && rep ? Math.min(1, rep[vo + VF.harsh]) : 0;
    const sharingVoice = vo >= 0 && rep ? rep[vo + VF.sharing] > 0 : false;
    const muted = (flags & Flag.Muted) !== 0;
    // Amplitude → brightness. Without audio, temperature stands in.
    let bright = this.objBright[i] * (0.5 + 0.4 * Math.min(1, temp) + amp * 1.35);
    if (dying) bright *= 0.5;
    // Muted matter dims and greys (it's silent, but still there: 05 never silently removes the visible).
    if (muted) {
      bright *= 0.3;
      const l = 0.3 * r + 0.55 * g + 0.15 * b;
      r = r * 0.45 + l * 0.55;
      g = g * 0.45 + l * 0.55;
      b = b * 0.45 + l * 0.55;
    }
    // Time-sharing (Pressure 3): small sharing objects take turns, in step with the arpeggio's ticks but
    // slowed visually (07, Safe Light: small objects only).
    if (sharingVoice && rad < 0.06 && this.shareN > 1) bright *= sharingLit(rankOf(this.shareIds, this.shareN, id), this.shareN, this.shareTurn) ? 1.25 : 0.4;
    // Timbre-flip recipe stepping → the colour steps tick by tick (quantized harshness from the report).
    const step = muted ? 0 : harshStep(harsh);
    if (step >= 2 && kind !== Kind.Visitor) {
      const a = f.palette.accent;
      const k = step === 3 ? 0.55 : 0.4;
      const tr = step === 3 ? 1 : a[0];
      const tg = step === 3 ? 0.95 : a[1];
      const tb = step === 3 ? 0.86 : a[2];
      r += (tr - r) * k;
      g += (tg - g) * k;
      b += (tb - b) * k;
    }
    const fringe = (harsh * 0.009 + this.g.chroma * 0.004) * (f.reducedMotion ? 0.5 : 1);
    const pours = this.pours(i) && !muted;
    const q = this.owner[i];
    const ic = q >= 0 ? q * 3 : -1;
    const dr = ic >= 0 ? this.injCol[ic] : r;
    const dg = ic >= 0 ? this.injCol[ic + 1] : g;
    const db = ic >= 0 ? this.injCol[ic + 2] : b;
    const dt = f.dt;
    /** Continuous velocity splats nudge the fluid toward the object's motion (frame-rate independent). */
    const kv = Math.min(1, dt * 10);

    switch (kind) {
      case Kind.Pulse: {
        // An expanding ring. Kick rings bold, snare rings dashed, echoes leave fading ghosts.
        const strength = Math.max(0, s[o + OE.pulse.strength]);
        const ringKind = s[o + OE.pulse.ringKind] | 0;
        const strikes = (flags & Flag.Strikes) !== 0;
        const echo = (flags & Flag.Echo) !== 0;
        const echoes = rep ? Math.min(2, rep[RH.echoCount]) : 0;
        // Striking rings carry the rhythm; sound-and-light-only rings stay faint so the eye can read the bar.
        const kick = ringKind === 1 || ringKind === 3;
        const I = Math.pow(strength, 1.6) * (strikes ? 1.0 : 0.16) * (kick ? 1.15 : 1) * (echo ? 0.6 : 1) * (dying ? 0.4 : 1);
        if (I < 0.004 || rad <= 0) break;
        const thick = (kick ? 0.0034 : 0.0021) + strength * (strikes ? 0.0012 : 0.0004);
        const ghosts = echo ? 3 : echoes > 0 && strikes ? 1 : 0;
        // Snare rings are a double line (shape, not colour, tells them apart).
        const dbl = ringKind === 2 || ringKind === 3 ? 0.0055 : 0;
        const si = this.idIndex.get(s[o + OE.pulse.source]);
        const slot = si !== undefined ? this.interfSlot[si] : 0;
        // Across the seam too (a mirror Pulse's origin is outside the world: it doesn't wrap).
        const copies = echo ? 1 : seamImages(x, y, rad + 0.05, f.screen, this.seam);
        for (let ci = 0; ci < copies; ci++)
          this.quad(SHAPE.ring, x + this.seam[ci * 2], y + this.seam[ci * 2 + 1], 0, r, g, b, I * (muted ? 0.3 : 1), rad, Math.max(thick, px * 1.2), fringe + (echo ? 0.0015 : 0), ghosts, 0.016 + rad * 0.02, dbl, strikes ? 1 : 0, slot);
        break;
      }
      case Kind.Spark: {
        // A short streak along its motion.
        const life = Math.max(0, Math.min(1, s[o + OE.spark.life] * 2));
        const audible = (flags & Flag.Audible) !== 0;
        const sp = Math.hypot(vx, vy);
        const len = Math.min(0.06, 0.012 + sp * 0.035);
        const ux = sp > 1e-5 ? vx / sp : 1;
        const uy = sp > 1e-5 ? vy / sp : 0;
        const I = (audible ? 1.3 : 0.7) * life * bright;
        const w = Math.max(px * 1.1, 0.0016);
        this.quad(SHAPE.seg, x, y, w * 5, r, g, b, I, x - ux * len, y - uy * len, w, 0.8, 0.85);
        this.quad(SHAPE.dot, x, y, 0.016, 1, 0.97, 0.9, I * 0.7, w * 1.4, 0.4);
        if (pours) this.splat(this.dye, x, y, 0.012, dr * I * dt * 1.2, dg * I * dt * 1.2, db * I * dt * 1.2, ux, uy, 2);
        if (pours) this.splat(this.vel, x, y, 0.02, vx * 0.5 * kv, vy * 0.5 * kv, 0);
        break;
      }
      case Kind.Mass: {
        // A round body with a hot core and orbiting motes (= units held).
        const glow = Math.max(0, s[o + OE.mass.glow]);
        const spin = s[o + OE.mass.spin];
        const units = Math.max(0, Math.min(23, s[o + OE.mass.units] | 0));
        const heat = Math.min(1, temp * 0.6 + glow + amp * 0.6);
        const R = Math.max(rad, 0.012);
        this.quad(SHAPE.mass, x, y, R * 2.2, r, g, b, bright * (0.6 + glow * 0.7), R, heat, this.clock * 0.25 + spin * this.clock * 0.1 + id, fringe * 6);
        const ms = Math.max(0.0026, R * 0.085);
        for (let u = 0; u < units; u++) {
          // Motes: inclined orbits at a few radii; speed from spin.
          const ring = u % 3;
          const orbit = R * (1.45 + ring * 0.32);
          const speed = (0.9 + ring * 0.35) * (1 + Math.abs(spin) * 0.5) * (ring === 1 ? -1 : 1);
          const a = this.clock * speed + (u * Math.PI * 2 * 0.618) + id;
          const tilt = 0.45 + ring * 0.15;
          const mx = x + Math.cos(a) * orbit;
          const my = y + Math.sin(a) * orbit * tilt;
          const front = Math.sin(a) < 0 ? 1 : 0.55;
          this.quad(SHAPE.dot, mx, my, ms * 6, r * 0.6 + 0.4, g * 0.6 + 0.4, b * 0.6 + 0.4, front * (0.9 + amp * 0.6), ms, 0.5);
        }
        if (pours) {
          const k = (0.25 + heat * 0.8 + amp) * dt * 0.5;
          this.splat(this.dye, x, y, R * 1.3, dr * k, dg * k, db * k);
          this.splat(this.vel, x, y, R * 1.6, vx * 0.7 * kv, vy * 0.7 * kv, 0);
        }
        this.ripple(x, y, pitch, amp, r, g, b, fringe, f, R);
        break;
      }
      case Kind.Stream: {
        // A long flowing ribbon from the point section.
        const first = s[o + OE.stream.first] | 0;
        const count = Math.min(64, s[o + OE.stream.count] | 0);
        const width = Math.max(0.003, s[o + OE.stream.width] || 0.008);
        const drawing = (flags & Flag.Drawing) !== 0;
        if (count < 1) break;
        let ax = s[SNAP_POINTS_BASE + first * 2];
        let ay = s[SNAP_POINTS_BASE + first * 2 + 1];
        for (let p = 1; p < count; p++) {
          const pb = SNAP_POINTS_BASE + (first + p) * 2;
          if (pb + 1 >= s.length) break;
          const bx = s[pb];
          const by = s[pb + 1];
          const u = p / count; // 0 tail → 1 head
          const shimmer = 0.85 + 0.15 * Math.sin(this.clock * 6 - p * 0.45 + id);
          const I = bright * (0.25 + 0.95 * u * u) * shimmer * (drawing ? 1.1 : 1);
          // Silky plasma: a thin hot core in a soft sheath, tapering to the tail.
          const w = width * (0.25 + 0.45 * u);
          this.quad(SHAPE.seg, ax, ay, w * 4.5, r, g, b, I * 0.85, bx, by, w, 0.75, 0);
          if (pours && (p & 3) === 0) {
            const k = I * dt * 0.22;
            const tx = bx - ax;
            const ty = by - ay;
            const tl = Math.hypot(tx, ty) || 1;
            this.splat(this.dye, bx, by, w * 2.2, dr * k, dg * k, db * k, tx / tl, ty / tl, 1.8);
            this.splat(this.vel, bx, by, w * 3, (tx / tl) * 0.9 * u * kv, (ty / tl) * 0.9 * u * kv, 0);
          }
          ax = bx;
          ay = by;
        }
        // Head.
        this.quad(SHAPE.dot, ax, ay, width * 7, r * 0.6 + 0.4, g * 0.6 + 0.4, b * 0.6 + 0.4, bright * 0.8, width * 0.9, 0.5);
        this.ripple(ax, ay, pitch, amp, r, g, b, fringe, f, width * 2);
        this.eKinds = f.palette.kinds;
        drawStreamEnergy(s, o, f.time, bright, f.reducedMotion, this.eSink); // Fire, Lightning, Acid shapes (27)
        break;
      }
      case Kind.Pulsar: {
        // A fixed core breathing on the beat; Pulses leave it.
        const anchor = (flags & Flag.Anchor) !== 0;
        const ph = beat - Math.floor(beat);
        const breath = Math.exp(-ph * 4.5) * (f.reducedMotion ? 0.6 : 1);
        const R = 0.022;
        this.quad(SHAPE.pulsar, x, y, R * 7, r, g, b, bright * (anchor ? 1.15 : 0.95), R, breath, Math.PI / 4 + (anchor ? 0 : Math.PI / 8), anchor ? 1 : 0);
        if (pours) {
          const k = (0.08 + breath * 0.4) * dt * 0.2;
          this.splat(this.dye, x, y, 0.02, dr * k, dg * k, db * k);
        }
        break;
      }
      case Kind.String: {
        // A straight line between two points, vibrating with amp / phase.
        const x2 = s[o + OE.string.x2];
        const y2 = s[o + OE.string.y2];
        const ampV = Math.max(0, s[o + OE.string.amp]);
        const phaseV = s[o + OE.string.phase];
        const tension = s[o + OE.string.tension];
        const vis = Math.min(0.05, ampV);
        const w = Math.max(px * 1.2, 0.0019);
        const I = bright * (0.75 + Math.min(1, ampV * 30) * 0.8);
        this.quad(SHAPE.string, x, y, vis + w * 6, r, g, b, I, x2, y2, w, vis, phaseV, 1, fringe);
        if (pours && ampV > 0.001) {
          const len = Math.hypot(x2 - x, y2 - y) || 1;
          const nx = -(y2 - y) / len;
          const ny = (x2 - x) / len;
          const shake = Math.cos(phaseV) * Math.min(1, ampV * 20) * 0.4;
          for (let k = 1; k < 4; k++) {
            const u = k / 4;
            const sx = x + (x2 - x) * u;
            const sy = y + (y2 - y) * u;
            const kk = I * dt * 0.4 * Math.sin(Math.PI * u);
            this.splat(this.dye, sx, sy, 0.02, dr * kk, dg * kk, db * kk);
            this.splat(this.vel, sx, sy, 0.025, nx * shake * kv, ny * shake * kv, 0);
          }
        }
        const mx = (x + x2) / 2;
        const my = (y + y2) / 2;
        this.ripple(mx, my, pitch, amp, r, g, b, fringe, f, 0.02 + tension * 0);
        break;
      }
      case Kind.Void: {
        // True-black disc with a warped ultraviolet rim (the cut and lensing happen on the GPU).
        const gv = this.g;
        if (gv.voidCount < 4) {
          const k = gv.voidCount++;
          const core = Math.max(0.01, s[o + OE.void.core] || rad);
          gv.voids[k * 4] = x;
          gv.voids[k * 4 + 1] = y;
          gv.voids[k * 4 + 2] = core;
          gv.voids[k * 4 + 3] = Math.max(core * 2, s[o + OE.void.pull] || core * 3);
          gv.voidRim[k * 4] = Math.max(0, Math.min(1, s[o + OE.void.rim]));
          gv.voidRim[k * 4 + 1] = dying ? 0.5 : 1;
        }
        break;
      }
      case Kind.Visitor: {
        // Mint, always; moves strangely: a twitchy, non-physical wobble on top of its position.
        const t = this.clock + id * 1.7;
        const jx = Math.sin(t * 2.3) * 0.006 + Math.sin(t * 7.9) * 0.002 * (Math.floor(t * 3) % 2);
        const jy = Math.cos(t * 1.7) * 0.006 + Math.sin(t * 11.3) * 0.002;
        const size = Math.max(0.02, (rad || 0.018) * 1.4);
        r = 0x7d / 255;
        g = 1;
        b = 0xcf / 255;
        this.quad(SHAPE.visitor, x + jx, y + jy, size * 3.4, r, g, b, bright, size, t * 0.9 + Math.sin(t * 3.1) * 0.6, t);
        // The Surveyor's markers (type 1; e3 Pulsar, e4 step mask, e5 player-placed): a radial tick per onset, longer and
        // brighter on its step; a placed marker adds a crossbar. Ring radius = VT.markerSu, step 0 at the top, clockwise.
        const mp = s[o + OE.visitor.type] === 1 ? this.idIndex.get(s[o + OE.visitor.target]) : undefined;
        if (mp !== undefined) {
          const po = SNAP_HEADER + mp * OBJ_STRIDE;
          const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
          const u = (bars - Math.floor(bars)) * 16;
          for (let st = 0; st < 16; st++) {
            if (!((s[o + OF.e4] >> st) & 1)) continue;
            const a = Math.PI / 2 - (st / 16) * Math.PI * 2;
            const ca = Math.cos(a), sa = Math.sin(a);
            const lit = Math.floor(u) === st ? 1 - (u - st) : 0;
            const mx = s[po + OF.x] + ca * 0.085, my = s[po + OF.y] + sa * 0.085, h = 0.014 + lit * 0.008, w = 0.0028, mb = bright * (0.9 + lit);
            this.quad(SHAPE.seg, mx - ca * h, my - sa * h, h + 0.004, r, g, b, mb, mx + ca * h, my + sa * h, w, 0.5);
            if ((s[o + OF.e5] >> st) & 1) this.quad(SHAPE.seg, mx + sa * 0.012, my - ca * 0.012, 0.016, r, g, b, mb, mx - sa * 0.012, my + ca * 0.012, w, 0.5);
          }
        }
        // The Saucer's beam while it scans (audible as the rising sweep, rule 1): a cone from the Saucer onto its target,
        // and a bar climbing the cone from the target to the Saucer as the sweep rises (e4 = 0..1).
        const bp = s[o + OE.visitor.type] === Visitor.Saucer && s[o + OE.visitor.state] === VState.Scanning ? this.idIndex.get(s[o + OE.visitor.target]) : undefined;
        if (bp !== undefined) {
          const to = SNAP_HEADER + bp * OBJ_STRIDE;
          const ax = x + jx, ay = y + jy, bx = s[to + OF.x], by = s[to + OF.y];
          const len = Math.hypot(bx - ax, by - ay);
          if (len > 1e-4) {
            const sw = Math.max(0, Math.min(1, s[o + OF.e4]));
            const nx = -(by - ay) / len, ny = (bx - ax) / len;
            const half = 0.022 + Math.max(0, s[to + OF.radius]);
            const edge = bright * (0.6 + 0.6 * sw);
            this.quad(SHAPE.seg, ax, ay, 0.01, r, g, b, edge, bx + nx * half, by + ny * half, 0.0024, 0.5);
            this.quad(SHAPE.seg, ax, ay, 0.01, r, g, b, edge, bx - nx * half, by - ny * half, 0.0024, 0.5);
            const cx = bx + (ax - bx) * sw, cy = by + (ay - by) * sw, w = half * (1 - sw);
            this.quad(SHAPE.seg, cx + nx * w, cy + ny * w, 0.012, r, g, b, bright * 1.4, cx - nx * w, cy - ny * w, 0.003, 0.5);
          }
        }
        const vt = s[o + OE.visitor.type];
        if (vt === Visitor.Swarm) this.swarmMotes(s, o, x, y, r, g, b, amp, bright, f.reducedMotion);
        else if (vt === Visitor.Hive) this.hiveCells(s, o, r, g, b, amp, bright);
        if (pours) {
          const k = dt * 0.4;
          this.splat(this.dye, x + jx, y + jy, 0.016, r * k, g * k, b * k);
          this.splat(this.vel, x, y, 0.03, Math.sin(t * 5) * 0.4 * kv, Math.cos(t * 4) * 0.4 * kv, 0);
        }
        break;
      }
      default:
        break;
    }
    void cssPx;
  }

  private readonly vp = { x: 0, y: 0 };

  /**
   * The Swarm's silent boids (e4 flock size, e5 of them audible Sparks drawn as Sparks): pinpoints of mint
   * churning round the body. They glow up with its hat cloud (the body's own voice), so the light follows
   * a sound (rule 1). They don't pour into the fluid: only the audible ones do.
   */
  private swarmMotes(s: Float64Array, o: number, x: number, y: number, r: number, g: number, b: number, amp: number, bright: number, rm: boolean): void {
    const flock = Math.max(0, Math.min(64, s[o + OF.e4] | 0));
    const silent = Math.max(0, flock - Math.max(0, s[o + OF.e5] | 0));
    if (silent <= 0) return;
    const I = Math.min(1.2, bright * 0.35 + amp * 0.9);
    const t = this.clock * (rm ? 0.4 : 1);
    const p = this.vp;
    for (let i = 0; i < silent; i++) {
      swarmMote(i, flock, x, y, t, p);
      const tw = 0.65 + 0.35 * Math.sin(t * 9 + i * 2.1);
      this.quad(SHAPE.dot, p.x, p.y, 0.008, r, g, b, I * tw, 0.0014, 0.25);
    }
  }

  /**
   * The Hive's cells on the first three Beat Rings of its Pulsar (e3; e4 = 48-bit cells, e5 = sweep step):
   * a dot per live cell, flaring as the once-a-bar sweep crosses it (that's when it ticks), and the sweep
   * itself as a faint spoke. No Pulsar: e3 is the Hive's own id
   * (it is its own centre and sits still), so the cells ring the body.
   */
  private hiveCells(s: Float64Array, o: number, r: number, g: number, b: number, amp: number, bright: number): void {
    const ci = this.idIndex.get(s[o + OE.visitor.target]);
    if (ci === undefined) return;
    const co = SNAP_HEADER + ci * OBJ_STRIDE;
    const cx = s[co + OF.x];
    const cy = s[co + OF.y];
    const cells = s[o + OF.e4];
    if (!(cells > 0)) return; // every ring dead: silent, so nothing to see
    const sp = snapSpacing(s);
    const bars = s[SH.beat] / (s[SH.beatsPerBar] || 4);
    const u = (bars - Math.floor(bars)) * 16;
    const now = Math.floor(u) % 16;
    const p = this.vp;
    for (let ring = 0; ring < 3; ring++) {
      for (let st = 0; st < 16; st++) {
        if (!hiveLive(cells, ring, st)) continue;
        hiveCellPos(cx, cy, sp, ring, st, p);
        const lit = st === now ? 1 - (u - st) : 0;
        const R = 0.0042 + lit * 0.003;
        this.quad(SHAPE.dot, p.x, p.y, R * 4, r, g, b, bright * (0.55 - ring * 0.08) + lit * (0.6 + amp), R, 0.4 + lit * 0.6);
      }
    }
    // The sweep: a thin spoke from the centre out past the third ring.
    const a = Math.PI / 2 - (u / 16) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    this.quad(SHAPE.seg, cx + ca * sp * 0.6, cy + sa * sp * 0.6, 0.006, r, g, b, bright * 0.22 + amp * 0.3, cx + ca * sp * 3.3, cy + sa * sp * 3.3, 0.0012, 0.5);
  }

  /** Pitch → ripple wavelength: low notes make long, slow rings. */
  private ripple(x: number, y: number, pitch: number, amp: number, r: number, g: number, b: number, fringe: number, f: VideoFrame, base: number): void {
    if (amp < 0.02 || !(pitch > 0)) return;
    const lam = Math.min(0.11, Math.max(0.009, 0.028 * Math.sqrt(220 / pitch)));
    const speed = lam * 2.2; // su/s: long waves travel slowly in phase-count terms
    const ext = base + 0.04 + amp * 0.18;
    const phase = (this.clock * speed) % lam;
    this.quad(SHAPE.ripple, x, y, ext, r, g, b, amp * 0.55, lam, phase, ext, fringe * 0.5);
  }

  private touches(f: VideoFrame): void {
    const t = f.touches;
    const a = f.palette.accent;
    const cnt = Math.min(10, t.count);
    for (let k = 0; k < cnt; k++) {
      const o = 4 + k * 8;
      const id = t.data[o];
      const x = t.data[o + 1];
      const y = t.data[o + 2];
      const age = Math.max(0, (t.nowMs - t.data[o + 3]) / 1000);
      const state = t.data[o + 4] | 0;
      const charge = state === 2 ? Math.max(0, t.data[o + 6]) : 0;
      const r = 0.022;
      this.quad(SHAPE.touch, x, y, Math.max(0.1, charge + 0.03), a[0], a[1], a[2], 0.9, r, charge, Math.min(age, 2));
      let isNew = true;
      for (let j = 0; j < this.lastTouchCount; j++) if (this.lastTouchIds[j] === id) isNew = false;
      if (isNew) {
        // A Contact Tick is audible: a few sparks of light may follow it (rule 1).
        this.burst(x, y, 14, 0.25, a[0] * 1.2, a[1] * 1.2, a[2] * 1.2, 0.45, 0.0035);
        this.splat(this.dye, x, y, 0.03, a[0] * 0.6, a[1] * 0.6, a[2] * 0.6);
      }
      if (state === 1 || state === 4) this.splat(this.dye, x, y, 0.018, a[0] * f.dt * 0.6, a[1] * f.dt * 0.6, a[2] * f.dt * 0.6);
    }
    for (let k = 0; k < cnt; k++) this.lastTouchIds[k] = t.data[4 + k * 8];
    this.lastTouchCount = cnt;
  }

  reset(): void {
    this.glowCount = 0;
    this.held.clear();
    this.lastKickSample = -1;
    this.energy = 0;
    this.presence = 0;
  }

}
