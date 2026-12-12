/**
 * Horizon's mesh ROM in Working Memory (rule 8: everything is data; 17 §Horizon "Corruption: vertices
 * fly off to wild coordinates").
 *
 * Every object on Horizon is exactly 23 polygons (its 23, rule 7). The fixed-shape kinds take their
 * 23 facets from templates stored here, so damage to these bytes really does throw vertices around,
 * and healing (the Clean Image) puts them back. The chip reads the table every frame, as Glyph reads
 * its character ROM.
 *
 * Layout (video region, owned by Video; PROPOSED range, see the report):
 *   $B000 + m × 208, for mesh m = 0..5 (Mass, Pulsar, Spark, Saucer, Surveyor, Visitor):
 *     +0          scale byte: 64 = 1.0 (decoded b / 64, so a damaged byte inflates or crushes the mesh)
 *     +1 + f × 9  facet f (0..22): three vertices × (x, y, z) as signed bytes, 100 = 1.0 radius
 * Every byte value decodes to a finite vertex, so the decoder is safe for all 256 values.
 */

import { VideoChipId } from '../../../core/types';
import { claimVideoBank, videoTableAt } from '../../../memory/video-banks';

/** Home address (bank 1; 28 video banks): where the table sits when Horizon is seated alone. */
export const HORIZON_ROM_BASE = 0xb000;
export const FACETS = 23;
export const MESH_BYTES = 1 + FACETS * 9;
export const MESH = { mass: 0, pulsar: 1, spark: 2, saucer: 3, surveyor: 4, visitor: 5 } as const;
export const MESH_COUNT = 6;
export const HORIZON_ROM_BYTES = MESH_COUNT * MESH_BYTES;
/** Floats per decoded mesh: 23 facets × 3 vertices × xyz. */
export const MESH_FLOATS = FACETS * 9;

type V3 = [number, number, number];
type Tri = [V3, V3, V3];

const PHI = (1 + Math.sqrt(5)) / 2;

function norm(v: V3, r = 1): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [(v[0] / l) * r, (v[1] / l) * r, (v[2] / l) * r];
}

function icosahedron(): Tri[] {
  const v: V3[] = [
    [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
    [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
    [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
  ].map((p) => norm(p as V3));
  const f = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  return f.map(([a, b, c]) => [v[a], v[b], v[c]] as Tri);
}

/** n-gonal bipyramid: equator radius 1, apexes at +top and −bottom. 2n facets. */
function bipyramid(n: number, top: number, bottom: number, phase = 0): Tri[] {
  const out: Tri[] = [];
  for (let k = 0; k < n; k++) {
    const a0 = phase + (k / n) * Math.PI * 2;
    const a1 = phase + ((k + 1) / n) * Math.PI * 2;
    const p0: V3 = [Math.cos(a0), 0, Math.sin(a0)];
    const p1: V3 = [Math.cos(a1), 0, Math.sin(a1)];
    out.push([p0, p1, [0, top, 0]]);
    out.push([p1, p0, [0, -bottom, 0]]);
  }
  return out;
}

function tetrahedron(r = 1): Tri[] {
  const v: V3[] = [norm([1, 1, 1], r), norm([-1, -1, 1], r), norm([-1, 1, -1], r), norm([1, -1, -1], r)];
  return [[v[0], v[1], v[2]], [v[0], v[3], v[1]], [v[0], v[2], v[3]], [v[1], v[3], v[2]]];
}

/** A small triangle around a centre point (motes, lamps, markers). */
function chip(cx: number, cy: number, cz: number, s: number, rot = 0): Tri {
  const p = (a: number): V3 => [cx + Math.cos(a + rot) * s, cy + Math.sin(a + rot) * s * 0.8, cz + Math.sin(a * 2 + rot) * s * 0.3];
  return [p(0), p((Math.PI * 2) / 3), p((Math.PI * 4) / 3)];
}

/** The 23 facets of each template, in ROM order. */
export function templates(): Tri[][] {
  // Mass: a faceted planet (20) and three motes, which orbit at rest (07: "a round body with orbiting motes").
  const mass = [...icosahedron(), chip(1.1, 0, 0, 0.2), chip(-0.8, 0.3, 0.6, 0.18, 1), chip(0.2, -0.4, -1.05, 0.16, 2)];
  // Pulsar: a crystal beacon (16) with a seven-spike halo in its equator, which flares when it fires.
  const halo: Tri[] = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    const w = 0.22;
    halo.push([
      [Math.cos(a - w) * 1.02, 0, Math.sin(a - w) * 1.02],
      [Math.cos(a) * 1.9, 0, Math.sin(a) * 1.9],
      [Math.cos(a + w) * 1.02, 0, Math.sin(a + w) * 1.02],
    ]);
  }
  const pulsar = [...bipyramid(8, 1.25, 1.25, Math.PI / 8), ...halo];
  // Spark: a tetrahedral head (4) and a trail of 19 that tapers away along −x (oriented by the velocity).
  const trail: Tri[] = [];
  for (let k = 0; k < 19; k++) {
    const u0 = k / 19;
    const u1 = (k + 1) / 19;
    const w0 = 0.55 * (1 - u0);
    const w1 = 0.55 * (1 - u1);
    const s = k % 2 === 0 ? 1 : -1;
    trail.push([[-u0, s * w0, 0], [-u1, -s * w1, 0], [-u1, s * w1, 0.05 * s]]);
  }
  const spark = [...tetrahedron(1), ...trail];
  // Saucer: a flattened disc (16) and seven lamps under its rim, which fold into its beam while it scans.
  const lamps: Tri[] = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    lamps.push(chip(Math.cos(a) * 0.62, -0.26, Math.sin(a) * 0.62, 0.13, a));
  }
  const saucer = [...bipyramid(8, 0.42, 0.22), ...lamps];
  // Surveyor: a small instrument (4 + 3 fins) and sixteen marker ticks it lays around its Pulsar.
  const fins: Tri[] = [
    [[0.3, 0, 0], [1.3, 0.1, 0], [0.3, 0.35, 0]],
    [[-0.15, 0, 0.26], [-0.65, 0.1, 1.12], [-0.15, 0.35, 0.26]],
    [[-0.15, 0, -0.26], [-0.65, 0.1, -1.12], [-0.15, 0.35, -0.26]],
  ];
  const markers: Tri[] = [];
  for (let k = 0; k < 16; k++) markers.push([[-0.12, -1, 0], [0.12, -1, 0], [0, 1, 0]]);
  const surveyor = [...tetrahedron(0.8), ...fins, ...markers];
  // Any other Visitor: an octahedral core (8) in a cloud of fifteen loose polygons.
  const cloud: Tri[] = [];
  for (let k = 0; k < 15; k++) {
    const a = k * 2.399963;
    const y = 1 - (2 * (k + 0.5)) / 15;
    const r = Math.sqrt(1 - y * y);
    cloud.push(chip(Math.cos(a) * r * 1.5, y * 1.5, Math.sin(a) * r * 1.5, 0.16, a));
  }
  const visitor = [...bipyramid(4, 1, 1), ...cloud];
  return [mass, pulsar, spark, saucer, surveyor, visitor];
}

/** Facets of each template that sit in place at rest (the rest float loose: motes, the cloud). */
export const REST_BODY = [20, 23, 23, 23, 7, 8] as const;

const clampByte = (v: number): number => Math.max(-127, Math.min(127, Math.round(v * 100)));

/** Table installer (src/chips/video/tables.ts): writes the six templates at `at` (its home, $B000) and claims that bank. */
export function installHorizonRom(rom: Uint8Array, at: number = HORIZON_ROM_BASE): void {
  const T = templates();
  claimVideoBank(rom, VideoChipId.Horizon, at);
  for (let m = 0; m < MESH_COUNT; m++) {
    const base = at + m * MESH_BYTES;
    rom[base] = 64;
    for (let f = 0; f < FACETS; f++) {
      const tri = T[m][f];
      for (let v = 0; v < 3; v++) for (let c = 0; c < 3; c++) rom[base + 1 + f * 9 + v * 3 + c] = clampByte(tri[v][c]) & 0xff;
    }
  }
}

let CLEAN: Uint8Array | null = null;
/** The clean ROM image of this table (built once). */
export function cleanHorizonRom(): Uint8Array {
  if (!CLEAN) {
    const img = new Uint8Array(HORIZON_ROM_BASE + HORIZON_ROM_BYTES);
    installHorizonRom(img);
    CLEAN = img.slice(HORIZON_ROM_BASE);
  }
  return CLEAN;
}

/**
 * Decode the live table into `out` (MESH_COUNT × MESH_FLOATS floats, unit radius). Before Working
 * Memory exists, or while the region is still blank (nothing installed it), the built-in table is
 * used. Returns true if anything changed. Safe for any bytes. Allocation-free after the first call.
 */
export function readHorizonRom(mem: Uint8Array | null, out: Float32Array): boolean {
  let src: Uint8Array = cleanHorizonRom();
  let o = 0;
  const at = videoTableAt(mem, VideoChipId.Horizon, HORIZON_ROM_BASE);
  if (mem && at >= 0 && mem.length >= at + HORIZON_ROM_BYTES) {
    for (let i = at; i < at + HORIZON_ROM_BYTES; i += 5) {
      if (mem[i] !== 0) {
        src = mem;
        o = at;
        break;
      }
    }
  }
  let changed = false;
  for (let m = 0; m < MESH_COUNT; m++) {
    const b = o + m * MESH_BYTES;
    // A scale byte of 0 would collapse the mesh to a point: damage can't make matter invisible.
    const scale = Math.max(4, src[b]) / 64;
    for (let k = 0; k < MESH_FLOATS; k++) {
      const byte = src[b + 1 + k];
      const v = Math.fround((((byte << 24) >> 24) / 100) * scale);
      const i = m * MESH_FLOATS + k;
      if (out[i] !== v) {
        out[i] = v;
        changed = true;
      }
    }
  }
  return changed;
}

/** Bytes of the live table that differ from the clean one (diagnostic, tests). */
export function horizonRomDamage(mem: Uint8Array | null): number {
  const at = videoTableAt(mem, VideoChipId.Horizon, HORIZON_ROM_BASE);
  if (!mem || at < 0 || mem.length < at + HORIZON_ROM_BYTES) return 0;
  const c = cleanHorizonRom();
  let n = 0;
  for (let i = 0; i < HORIZON_ROM_BYTES; i++) if (mem[at + i] !== c[i]) n++;
  return n;
}
