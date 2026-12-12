/**
 * Hit-testing touches against the World snapshot (22 "Touching existing objects").
 * Pure: reads a snapshot frame (layout SH/OF/OE), works in CSS px.
 */
import { SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_MAX_OBJECTS } from '../core/protocol';
import { Kind, Flag } from '../core/types';
import { G } from './params';
import { Visitor } from '../governor/vocab';
import { VT } from '../visitors/types';
import { STEPS, markerAngle } from '../visitors/euclid';

export interface Hit {
  /** Object id (or the Pulsar id for a dial band hit). */
  id: number;
  kind: number;
  /** 0 whole, 1 String end A, 2 String end B. */
  part: 0 | 1 | 2;
  /** CSS px of the reference point that moves (object position, or the grabbed String end). */
  refX: number;
  refY: number;
  /** True when this is a Pulsar dial band press (not a grab). */
  dial: boolean;
  /** Pulsar centre (px) for dial hits. */
  cx: number;
  cy: number;
  /** Visible radius in px (Mass size etc). */
  radiusPx: number;
  /** Surveyor marker step (0..15) when this is a marker grab (id = the Surveyor), else −1. */
  marker: number;
}

export function newHit(): Hit {
  return { id: -1, kind: -1, part: 0, refX: 0, refY: 0, dial: false, cx: 0, cy: 0, radiusPx: 0, marker: -1 };
}

export function copyHit(src: Hit, dst: Hit): Hit {
  dst.id = src.id;
  dst.kind = src.kind;
  dst.part = src.part;
  dst.refX = src.refX;
  dst.refY = src.refY;
  dst.dial = src.dial;
  dst.cx = src.cx;
  dst.cy = src.cy;
  dst.radiusPx = src.radiusPx;
  dst.marker = src.marker;
  return dst;
}

export type HitTest = (xPx: number, yPx: number, out: Hit) => boolean;

export function isGrabbable(kind: number): boolean {
  return kind === Kind.Mass || kind === Kind.Pulsar || kind === Kind.String || kind === Kind.Void || kind === Kind.Visitor;
}

/** Number of grabbable objects in a snapshot. */
export function countGrabbable(snap: Float64Array): number {
  const n = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
  let c = 0;
  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    if (isGrabbable(snap[o + OF.kind]) && !((snap[o + OF.flags] | 0) & Flag.Dying)) c++;
  }
  return c;
}

/** Hit padding in px: +20, or +8 when more than 12 grabbable objects are on screen. */
export function hitPad(grabbable: number): number {
  return grabbable > G.crowdedCount ? G.hitPadCrowdedPx : G.hitPadPx;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number, outU: { u: number }): number {
  const dx = bx - ax;
  const dy = by - ay;
  const L2 = dx * dx + dy * dy;
  let u = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  outU.u = u;
  const qx = ax + u * dx - px;
  const qy = ay + u * dy - py;
  return Math.sqrt(qx * qx + qy * qy);
}

const tmpU = { u: 0 };
/** A Stream head's score is pushed past every real target's (27): grabbable matter always wins the press. */
const STREAM_HIT_PENALTY = 1e6;

/**
 * Nearest grabbable object under (xPx, yPx), or failing that a Pulsar dial band.
 * Returns false (out untouched beyond `id = -1`) when the touch lands on empty space.
 *
 * Navigable space (26, N1): `snap` may be a view snapshot in screen su (src/core/view.ts viewSnapshot with
 * scale = zoom); `zoom` then scales the sizes that are fixed in world su (a Pulsar's core, a Visitor's default
 * size, the Surveyor's marker ring). Pads and reaches stay in px, the same at every zoom.
 */
export function hitTestSnapshot(snap: Float64Array, xPx: number, yPx: number, cssW: number, cssH: number, out: Hit, zoom = 1): boolean {
  out.id = -1;
  out.marker = -1;
  const n = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
  if (n <= 0) return false;
  const short = Math.max(1, Math.min(cssW, cssH));
  const hw = cssW / 2;
  const hh = cssH / 2;
  const pad = hitPad(countGrabbable(snap));

  let best = Infinity;
  let bestDial = Infinity;
  let dialId = -1;
  let dialCx = 0;
  let dialCy = 0;
  let dialR = 0;

  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const kind = snap[o + OF.kind];
    if (kind === Kind.Stream) {
      // A Stream's head can be held for the Inspector (27: ENERGY). It loses to anything grabbable, and a press
      // that moves still draws (recognizer), so it never gets in the way of a new Stream.
      if ((snap[o + OF.flags] | 0) & (Flag.Dying | Flag.Drawing)) continue;
      const sx = snap[o + OF.x] * short + hw;
      const sy = hh - snap[o + OF.y] * short;
      const d = Math.hypot(xPx - sx, yPx - sy);
      const visR = Math.max(snap[o + OF.radius], snap[o + OE.stream.width]) * short;
      const score = STREAM_HIT_PENALTY + Math.max(0, d - visR) + d * 0.001;
      if (d <= visR + G.hitPadCrowdedPx && score < best) {
        best = score;
        out.marker = -1;
        out.id = snap[o + OF.id];
        out.kind = kind;
        out.part = 0;
        out.refX = sx;
        out.refY = sy;
        out.dial = false;
        out.cx = sx;
        out.cy = sy;
        out.radiusPx = visR;
      }
      continue;
    }
    if (!isGrabbable(kind)) continue;
    if ((snap[o + OF.flags] | 0) & Flag.Dying) continue;
    const id = snap[o + OF.id];
    const cx = snap[o + OF.x] * short + hw;
    const cy = hh - snap[o + OF.y] * short;

    if (kind === Kind.String) {
      const bx = snap[o + OE.string.x2] * short + hw;
      const by = hh - snap[o + OE.string.y2] * short;
      const d = segDist(xPx, yPx, cx, cy, bx, by, tmpU);
      const reach = pad === G.hitPadPx ? G.stringHitPx : G.hitPadCrowdedPx;
      if (d <= reach && d < best) {
        best = d;
        out.marker = -1;
        const u = tmpU.u;
        const part: 0 | 1 | 2 = u <= G.stringEndFrac ? 1 : u >= 1 - G.stringEndFrac ? 2 : 0;
        out.id = id;
        out.kind = kind;
        out.part = part;
        out.refX = part === 2 ? bx : cx;
        out.refY = part === 2 ? by : cy;
        out.dial = false;
        out.cx = cx;
        out.cy = cy;
        out.radiusPx = 0;
      }
      continue;
    }

    if (kind === Kind.Visitor && (snap[o + OE.visitor.type] | 0) === Visitor.Surveyor) {
      const s = markerHit(snap, o, xPx, yPx, short, hw, hh, pad, best, out, zoom);
      if (s < best) best = s;
    }

    let visR: number;
    if (kind === Kind.Pulsar) visR = G.pulsarCoreSu * zoom * short;
    else if (kind === Kind.Visitor) visR = (snap[o + OF.radius] || G.visitorDefaultSu * zoom) * short;
    else visR = snap[o + OF.radius] * short;

    const dx = xPx - cx;
    const dy = yPx - cy;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d <= visR + pad) {
      // Distance to the visible edge (0 inside); tie-break toward the closer centre.
      const score = Math.max(0, d - visR) + d * 0.001;
      if (score < best) {
        out.marker = -1;
        best = score;
        out.id = id;
        out.kind = kind;
        out.part = 0;
        out.refX = cx;
        out.refY = cy;
        out.dial = false;
        out.cx = cx;
        out.cy = cy;
        out.radiusPx = visR;
      }
    } else if (kind === Kind.Pulsar && d <= visR + pad + G.dialBandPx) {
      const s = d - visR - pad;
      if (s < bestDial) {
        bestDial = s;
        dialId = id;
        dialCx = cx;
        dialCy = cy;
        dialR = visR;
      }
    }
  }

  if (out.id >= 0) return true;
  if (dialId >= 0) {
    out.id = dialId;
    out.kind = Kind.Pulsar;
    out.part = 0;
    out.refX = dialCx;
    out.refY = dialCy;
    out.dial = true;
    out.cx = dialCx;
    out.cy = dialCy;
    out.radiusPx = dialR;
    return true;
  }
  return false;
}

/**
 * Surveyor markers (12 "Drag its markers"): one target per drawn marker (its onsets and the
 * player's placed ones), on the ring VT.markerSu around its Pulsar. Reach is the marker's visible
 * radius plus the hit pad, but never more than half the chord to the nearest other marker, so
 * neighbours never overlap, and a press away from the markers stays an ordinary gesture or a dial. A marker loses a tie to
 * any other object (+0.5 px), so the Surveyor sitting on a marker is still grabbed as itself.
 * Writes `out` and returns the score when it beats `best`; else returns Infinity.
 */
function markerHit(snap: Float64Array, o: number, xPx: number, yPx: number, short: number, hw: number, hh: number, pad: number, best: number, out: Hit, zoom = 1): number {
  const marks = ((snap[o + OF.e4] | 0) | (snap[o + OF.e5] | 0)) & 0xffff;
  if (!marks) return Infinity;
  const po = findObject(snap, snap[o + OE.visitor.target]);
  if (po < 0 || snap[po + OF.kind] !== Kind.Pulsar || (snap[po + OF.flags] | 0) & Flag.Dying) return Infinity;
  const pcx = snap[po + OF.x] * short + hw;
  const pcy = hh - snap[po + OF.y] * short;
  const ringPx = VT.markerSu * zoom * short;
  const visR = VT.markerVisSu * zoom * short;
  let won = Infinity;
  for (let st = 0; st < STEPS; st++) {
    if (!((marks >> st) & 1)) continue;
    // Steps to the nearest other drawn marker; reach stops at half the chord to it.
    let gap = STEPS / 2;
    for (let g = 1; g < gap; g++) if ((marks >> ((st + g) % STEPS)) & 1 || (marks >> ((st - g + STEPS) % STEPS)) & 1) gap = g;
    const reach = Math.max(visR, Math.min(visR + pad, ringPx * Math.sin((Math.PI * gap) / STEPS)));
    const a = markerAngle(st);
    const mx = pcx + Math.cos(a) * ringPx;
    const my = pcy - Math.sin(a) * ringPx;
    const d = Math.hypot(xPx - mx, yPx - my);
    if (d > reach) continue;
    const score = Math.max(0, d - visR) + d * 0.001 + 0.5;
    if (score < best && score < won) {
      won = score;
      out.id = snap[o + OF.id];
      out.kind = Kind.Visitor;
      out.part = 0;
      out.refX = mx;
      out.refY = my;
      out.dial = false;
      out.cx = pcx;
      out.cy = pcy;
      out.radiusPx = visR;
      out.marker = st;
    }
  }
  return won;
}

/** Find an object's record offset in a snapshot by id, or −1. */
export function findObject(snap: Float64Array, id: number): number {
  const n = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    if (snap[o + OF.id] === id) return o;
  }
  return -1;
}
