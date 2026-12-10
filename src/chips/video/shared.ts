/**
 * World and report readings that every video chip needs in the same way, so each chip shows the
 * same sound↔light facts (04 §Sound back to world, 17 "How each chip shows the sound").
 * Pure functions over the protocol layouts; no GL, no DOM, allocation-free.
 */
import { SH, OF, OE, VF, RH, SNAP_HEADER, OBJ_STRIDE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, REPORT_MAX_VOICES } from '../../core/protocol';
import { Kind, PulsarRate } from '../../core/types';
import { ringSpacing } from '../../core/units';

/** Panic sweep speed, su/s. MIRRORS `T.panicSpeed` in src/world/tuning.ts (the World dooms matter at this speed). */
export const PANIC_SPEED = 1.5;

/** Seconds the visible "light hangs" when Hold engages (04: Hold freezes the world, the light lingers). */
export const HOLD_HANG_S = 6;

/**
 * Timbre-flip recipe stepping → colour steps (04). Recipes step harshness tick by tick (Halcyon's
 * tick machine writes it into the report each tick), so a quantized harshness is a colour that
 * visibly *steps* rather than glides. 0..3.
 */
export function harshStep(h: number): number {
  if (!(h > 0)) return 0;
  return h >= 0.75 ? 3 : h >= 0.5 ? 2 : h >= 0.25 ? 1 : 0;
}

/**
 * Pressure 3 time-sharing (03, 07): sharing objects take turns, in step with the arpeggio, but the
 * visible turn rate is slowed to `visHz` (Safe Light: "time-sharing flicker is limited to small
 * objects; slowed visually, even while the audio continues at full tick rate").
 * Fills `ids` with the ids of sharing voices (sorted) and returns the count.
 */
export function sharingIds(report: Float64Array | null, ids: Float64Array): number {
  if (!report) return 0;
  const vc = Math.min(REPORT_MAX_VOICES, report[RH.voiceCount] | 0);
  let n = 0;
  for (let v = 0; v < vc && n < ids.length; v++) {
    const b = REPORT_VOICES_BASE + v * REPORT_VOICE_STRIDE;
    if (report[b + VF.sharing] > 0) ids[n++] = report[b + VF.id];
  }
  // Insertion sort (small n): turn order is stable across frames.
  for (let a = 1; a < n; a++) {
    const k = ids[a];
    let b = a - 1;
    while (b >= 0 && ids[b] > k) {
      ids[b + 1] = ids[b];
      b--;
    }
    ids[b + 1] = k;
  }
  return n;
}

/** The current sharing turn counter. Tick-derived from audible time, slowed to visHz turns/s. */
export function sharingTurn(timeS: number, wall: number, tickRate: number, visHz: number, count: number): number {
  if (count <= 0) return 0;
  const t = Number.isFinite(timeS) ? timeS : wall;
  const ticks = Math.floor(t * (tickRate > 0 ? tickRate : 60));
  const div = Math.max(1, Math.round((tickRate > 0 ? tickRate : 60) / Math.max(0.5, visHz)));
  return Math.floor(ticks / div);
}

/**
 * Whether the sharer with this rank is lit on this turn. Sharers rotate in groups of up to three (one
 * lit, the others waiting), so the turns read as a chase in step with the arpeggio, however many share.
 */
export function sharingLit(rank: number, count: number, turn: number): boolean {
  if (rank < 0 || count <= 1) return true;
  const g = Math.min(count, 3);
  return rank % g === turn % g;
}

/** Rank of `id` within the sorted ids (−1 if absent). */
export function rankOf(ids: Float64Array, n: number, id: number): number {
  for (let i = 0; i < n; i++) if (ids[i] === id) return i;
  return -1;
}

const strikeRate = (rate: number) => ((rate | 0) === PulsarRate.Pattern ? PulsarRate.Whole : rate | 0);

/**
 * Interference (22 §Interference): a ring from Pulsar P is scaled by |cos(π Δd / spacing)| against the
 * nearest other Pulsar at the same strike rate. For each object index that is a Pulsar, `partner[i]`
 * gets that other Pulsar's object index (−1 = none). Only meaningful while SH.interference > 0.
 * (The World picks the nearest other Pulsar per struck point; the renderer uses the nearest to the
 * source, which is the same for the usual two-Pulsar case.)
 */
export function interferencePartners(snap: Float64Array, n: number, partner: Int32Array): number {
  let pairs = 0;
  for (let i = 0; i < n; i++) partner[i] = -1;
  if (!(snap[SH.interference] > 0)) return 0;
  for (let i = 0; i < n; i++) {
    const oi = SNAP_HEADER + i * OBJ_STRIDE;
    if (snap[oi + OF.kind] !== Kind.Pulsar) continue;
    const ri = strikeRate(snap[oi + OE.pulsar.rate]);
    let best = -1;
    let bd = Infinity;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const oj = SNAP_HEADER + j * OBJ_STRIDE;
      if (snap[oj + OF.kind] !== Kind.Pulsar || strikeRate(snap[oj + OE.pulsar.rate]) !== ri) continue;
      const d = (snap[oj + OF.x] - snap[oi + OF.x]) ** 2 + (snap[oj + OF.y] - snap[oi + OF.y]) ** 2;
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    partner[i] = best;
    if (best >= 0) pairs++;
  }
  return pairs;
}

/** |cos(π (d1 − d2) / spacing)|: 1 at an antinode (bright), 0 at a node (dark). */
export function interferenceFactor(x: number, y: number, ax: number, ay: number, bx: number, by: number, spacing: number): number {
  const d1 = Math.hypot(x - ax, y - ay);
  const d2 = Math.hypot(x - bx, y - by);
  return Math.abs(Math.cos((Math.PI * (d1 - d2)) / Math.max(1e-4, spacing)));
}

export function snapSpacing(snap: Float64Array): number {
  return ringSpacing(snap[SH.beatsPerBar] || 4, snap[SH.timeMul] || 1);
}

/**
 * Hold (SH.hold 1) and full stop (2): the World is frozen; the light hangs (fades very slowly) in Hold
 * and settles to darkness over a couple of seconds on a full stop. Returns a multiplier on decay rates
 * (1 = normal, small = light hangs) and a multiplier on visual motion.
 */
const HOLD_OUT = { decay: 1, motion: 1 };
export function holdLook(hold: number, heldFor: number): { readonly decay: number; readonly motion: number } {
  HOLD_OUT.decay = hold === 1 ? 0.04 + 0.2 * Math.min(1, heldFor / HOLD_HANG_S) : hold === 2 ? 0.6 : 1;
  HOLD_OUT.motion = hold === 1 ? 0.03 : hold === 2 ? 0 : 1;
  return HOLD_OUT;
}

// ───────────── Visitors every chip draws the same way (12; src/visitors, snapshot e3..e5) ─────────────

/**
 * Hive: is ring `ring` (0..2) step `step` (0..15) live? `e4` is its 48-bit cell word (ring r step s =
 * bit 16r + s, exact in an f64).
 */
export function hiveLive(e4: number, ring: number, step: number): boolean {
  if (!(e4 > 0) || !Number.isFinite(e4)) return false;
  const word = Math.floor(e4 / 65536 ** (ring | 0)) % 65536;
  return ((word >> (step & 15)) & 1) === 1;
}

/**
 * Hive cell position: ring r is the (r+1)th Beat Ring round its centre (the Pulsar in e3), step 0 at
 * the top, clockwise, like the Surveyor's markers.
 */
export function hiveCellPos(cx: number, cy: number, spacing: number, ring: number, step: number, out: { x: number; y: number }): void {
  const a = Math.PI / 2 - ((step & 15) / 16) * Math.PI * 2;
  const r = spacing * ((ring | 0) + 1);
  out.x = cx + Math.cos(a) * r;
  out.y = cy + Math.sin(a) * r;
}

/**
 * Swarm: the silent rest of the flock (e4 = flock size 23..64; e5 of them are real Sparks in the
 * snapshot). Mote `i` of `n`: a churning cloud round the Swarm body, wider for a bigger flock. Pure
 * decoration, caused by an audible thing (rule 1).
 */
export function swarmMote(i: number, n: number, x: number, y: number, timeS: number, out: { x: number; y: number }): void {
  const k = i + 1;
  const h = Math.sin(k * 12.9898) * 43758.5453;
  const u = h - Math.floor(h);
  const R = (0.035 + 0.04 * Math.sqrt(Math.max(0, Math.min(64, n)) / 64)) * (0.35 + 0.65 * u);
  const t = Number.isFinite(timeS) ? timeS : 0;
  const a = k * 2.399963 + t * (0.6 + 0.8 * u) * (i & 1 ? 1 : -1);
  out.x = x + Math.cos(a) * R + Math.sin(t * 1.7 + k) * 0.006;
  out.y = y + Math.sin(a * 1.13) * R * 0.8 + Math.cos(t * 1.3 + k) * 0.006;
}
