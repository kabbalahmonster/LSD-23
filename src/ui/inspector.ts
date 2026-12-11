/**
 * The Inspector (06 "The Inspector", 23 "Keeper and the anchor", 12 "You can play with them").
 * Pure model: what the ring offers for an object, read live from the World snapshot, and the
 * Intents each item sends. The Svelte ring (Inspector.svelte) only lays this out.
 *
 * Everything here is optional: no object needs configuring to work.
 */
import { Intent, SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_MAX_OBJECTS } from '../core/protocol';
import { Kind, Flag, PULSAR_RATE_COUNT, ENERGY_COUNT, ENERGY_LABELS, ENERGY_NAMES, toEnergy } from '../core/types';
import { Visitor, VISITOR_NAMES } from '../governor/vocab';

/** setObjectValue fields (protocol.ts). */
export const Field = { rate: 0, trim: 1, radius: 2, tension: 3, flagSet: 4, flagClear: 5, patch: 6 } as const;

/** Pulsar dial list (23), short pixel labels, by PulsarRate index. */
export const RATE_NAMES = ['PATTERN', '1/1', '1/2', '1/4', '1/8', '1/16', '1/8T', '23'] as const;
/** Spoken names for screen readers. */
export const RATE_SPOKEN = ['Style pattern', 'whole', 'half', 'quarter', 'eighth', 'sixteenth', 'triplet eighth', '23 steps'] as const;

/**
 * Patch slots for setObjectValue field 6: −1 = the object's own patch, 0..7 = the eight scratch
 * patch slots. Each chip names its own (`patchNames` on its descriptor: see chip-controls `patchNamesOf`);
 * these are for a chip that gives none.
 */
export const PATCH_NAMES: readonly string[] = ['OWN', 'PATCH 1', 'PATCH 2', 'PATCH 3', 'PATCH 4', 'PATCH 5', 'PATCH 6', 'PATCH 7', 'PATCH 8'];
export const PATCH_MIN = -1;
export const PATCH_MAX = 7;

/** Rate trim: ±1% in 0.1% steps (23: "for phasing against another Pulsar"). */
export const TRIM_STEP = 0.001;
export const TRIM_MAX = 0.01;
export const TENSION_STEP = 0.05;
/** SIZE (Mass, Void): radius steps in su, between the sizes a hold or a pinch makes (22). Rule 11: the touch way to do wheel-over-object. */
export const SIZE_STEP = 0.01;
export const SIZE_MIN = 0.02;
export const SIZE_MAX_MASS = 0.14;
export const SIZE_MAX_VOID = 0.1;

export type ItemId = 'patch' | 'lock' | 'mute' | 'immortal' | 'rate' | 'trim' | 'tension' | 'radius' | 'snap' | 'energy' | 'delete' | 'undo' | 'dismiss' | 'pin' | 'seed';
export type ItemType = 'toggle' | 'step' | 'action';

export interface RingItem {
  id: ItemId;
  type: ItemType;
  /** Short pixel label. */
  label: string;
  /** Screen-reader name. */
  spoken: string;
  /** Toggles: current state. */
  on?: boolean;
  /** Steppers: current value, pixel-set. */
  value?: string;
  /** Steppers: value spoken. */
  valueSpoken?: string;
  /** Delete: needs a second tap. */
  confirm?: boolean;
}

/** Live view of the inspected object. */
export interface InspectTarget {
  id: number;
  kind: number;
  /** su */
  x: number;
  y: number;
  radius: number;
  flags: number;
  /** Pulsar */
  rate: number;
  trim: number;
  anchor: boolean;
  /** String */
  tension: number;
  /** Visitor type (vocab Visitor), or −1. */
  visitorType: number;
  /** Patch slot, −1 own (kept by the UI: the snapshot doesn't carry it). */
  patch: number;
  /** Stream energy code (27), from the snapshot (OE.stream.energy); 0 for other kinds. */
  energy: number;
}

/** Find an object in a snapshot; null if it's gone. */
export function readTarget(snap: Float64Array, id: number, patch = -1, out?: InspectTarget): InspectTarget | null {
  const n = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
  for (let i = 0; i < n; i++) {
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    if (snap[o + OF.id] !== id) continue;
    const kind = snap[o + OF.kind];
    const t = out ?? ({} as InspectTarget);
    t.id = id;
    t.kind = kind;
    t.x = snap[o + OF.x];
    t.y = snap[o + OF.y];
    t.radius = snap[o + OF.radius];
    t.flags = snap[o + OF.flags] | 0;
    t.rate = kind === Kind.Pulsar ? snap[o + OE.pulsar.rate] | 0 : 0;
    t.trim = kind === Kind.Pulsar ? snap[o + OE.pulsar.trim] : 0;
    t.anchor = kind === Kind.Pulsar && (snap[SH.anchorId] === id || (t.flags & Flag.Anchor) !== 0);
    t.tension = kind === Kind.String ? snap[o + OE.string.tension] : 0;
    t.visitorType = kind === Kind.Visitor ? snap[o + OE.visitor.type] | 0 : -1;
    t.patch = patch;
    t.energy = kind === Kind.Stream ? toEnergy(snap[o + OE.stream.energy]) : 0;
    if (kind === Kind.String) {
      // Centre a String's ring on its midpoint.
      t.x = (t.x + snap[o + OE.string.x2]) / 2;
      t.y = (t.y + snap[o + OE.string.y2]) / 2;
    }
    return t;
  }
  return null;
}

const pct = (v: number): string => `${v >= 0 ? '+' : '-'}${Math.abs(v * 100).toFixed(1)}%`;

/** What the ring offers, in ring order (clockwise from the top). */
export function ringItems(t: InspectTarget, armedDelete = false, patchNames: readonly string[] = PATCH_NAMES): RingItem[] {
  if (t.kind === Kind.Visitor) {
    if (t.visitorType === Visitor.Fnord) return [];
    const dismiss: RingItem = { id: 'dismiss', type: 'action', label: 'DISMISS', spoken: 'Send this Visitor away' };
    const own: RingItem[] = [
      { id: 'pin', type: 'toggle', label: 'PIN', spoken: 'Pin: stay until dismissed', on: (t.flags & Flag.Immortal) !== 0 },
      { id: 'seed', type: 'action', label: 'SEED', spoken: 'Change its seed' },
    ];
    if (t.visitorType === Visitor.Oracle) return [{ id: 'undo', type: 'action', label: 'UNDO', spoken: "Undo the Oracle's last change" }, ...own, dismiss];
    return [...own, dismiss];
  }
  const items: RingItem[] = [];
  const has = (f: number): boolean => (t.flags & f) !== 0;
  if (t.kind === Kind.Pulsar) {
    items.push({ id: 'rate', type: 'step', label: 'RATE', spoken: 'Rate', value: RATE_NAMES[t.rate] ?? '?', valueSpoken: RATE_SPOKEN[t.rate] ?? '' });
    items.push({ id: 'trim', type: 'step', label: 'TRIM', spoken: 'Rate trim', value: pct(t.trim), valueSpoken: `${(t.trim * 100).toFixed(1)} percent` });
  }
  if (t.kind === Kind.String) {
    const v = Math.round(t.tension * 100);
    items.push({ id: 'tension', type: 'step', label: 'TENSION', spoken: 'Tension', value: String(v), valueSpoken: `${v} percent` });
  }
  if (t.kind === Kind.Mass || t.kind === Kind.Void) {
    const v = Math.round(t.radius * 100);
    items.push({ id: 'radius', type: 'step', label: 'SIZE', spoken: 'Size', value: String(v), valueSpoken: `size ${v}` });
  }
  if (t.kind === Kind.Stream) {
    // Stream energy (27): Plasma, Fire, Lightning, Acid; it changes how the Stream moves, touches and sounds.
    const e = toEnergy(t.energy);
    items.push({ id: 'energy', type: 'step', label: 'ENERGY', spoken: 'Energy', value: ENERGY_LABELS[e], valueSpoken: ENERGY_NAMES[e].toLowerCase() });
  }
  if (t.kind === Kind.Mass || t.kind === Kind.String) {
    // Rule 11: the touch way to do what Shift does on desktop. Off, it parks exactly where it's let go.
    items.push({ id: 'snap', type: 'toggle', label: 'SNAP', spoken: 'Snap to Beat Rings', on: !has(Flag.NoSnap) });
  }
  if (t.kind !== Kind.Void) {
    // The anchor plays the Style's pattern on the kit's drum recipes, kick, snare and hat each its own: one patch over
    // all three would make them one sound (rule 12), so the Governor never applies one, and the ring doesn't offer it.
    // Its timbre is the Kit row (Chip panel). Ticket #0322.
    if (!t.anchor) {
      const name = patchNames[t.patch + 1] ?? 'OWN';
      items.push({ id: 'patch', type: 'step', label: 'PATCH', spoken: 'Timbre patch', value: name, valueSpoken: name.toLowerCase() });
    }
    items.push({ id: 'lock', type: 'toggle', label: 'LOCK', spoken: 'Pitch lock (ignore height)', on: has(Flag.PitchLocked) });
    items.push({ id: 'mute', type: 'toggle', label: 'MUTE', spoken: t.anchor ? 'Mute the anchor (passes the kick on)' : 'Mute', on: has(Flag.Muted) });
  }
  // A Pulsar never cools and is never evicted to make room (world.ts), so Immortal would do nothing on one.
  if (t.kind !== Kind.Pulsar) items.push({ id: 'immortal', type: 'toggle', label: 'IMMORTAL', spoken: 'Immortal (never cools)', on: has(Flag.Immortal) });
  items.push({ id: 'delete', type: 'action', label: armedDelete ? 'SURE?' : 'DELETE', spoken: armedDelete ? 'Confirm delete' : 'Delete', confirm: armedDelete });
  return items;
}

/** An Intent as [code, ...payload]. */
export type IntentCall = [number, ...number[]];

const FLAG_OF: Partial<Record<ItemId, number>> = { lock: Flag.PitchLocked, mute: Flag.Muted, immortal: Flag.Immortal, snap: Flag.NoSnap };

/** Flip a toggle item. */
export function toggleIntent(t: InspectTarget, item: ItemId): IntentCall | null {
  const flag = FLAG_OF[item];
  if (flag === undefined) return null;
  const on = (t.flags & flag) !== 0;
  return [Intent.setObjectValue, t.id, on ? Field.flagClear : Field.flagSet, flag];
}

/** Whether a toggle item shows on. SNAP is on while Flag.NoSnap is clear; PIN is Immortal on a Visitor. */
export function toggleOn(t: InspectTarget, item: ItemId): boolean {
  if (item === 'snap') return (t.flags & Flag.NoSnap) === 0;
  const flag = item === 'pin' ? Flag.Immortal : FLAG_OF[item];
  return flag !== undefined && (t.flags & flag) !== 0;
}

/**
 * Blip position for flipping a toggle item, read before the flip: up a fifth when it turns on, back
 * down when it turns off (as Toggle.svelte does). Degree +4 or −3 of the blip scale.
 */
export function toggleBlipPos(t: InspectTarget, item: ItemId): number {
  return toggleOn(t, item) ? 0.3 : 0.75;
}

/** Step a value item by `dir` (±1, or more for page steps). Returns null at an end stop. */
export function stepIntent(t: InspectTarget, item: ItemId, dir: number): IntentCall | null {
  switch (item) {
    case 'rate': {
      const v = (((t.rate + dir) % PULSAR_RATE_COUNT) + PULSAR_RATE_COUNT) % PULSAR_RATE_COUNT; // the dial wraps
      return [Intent.setObjectValue, t.id, Field.rate, v];
    }
    case 'trim': {
      const v = Math.round(Math.min(TRIM_MAX, Math.max(-TRIM_MAX, t.trim + dir * TRIM_STEP)) * 10000) / 10000;
      return v === t.trim ? null : [Intent.setObjectValue, t.id, Field.trim, v];
    }
    case 'tension': {
      const v = Math.round(Math.min(1, Math.max(0, t.tension + dir * TENSION_STEP)) * 100) / 100;
      return v === t.tension ? null : [Intent.setObjectValue, t.id, Field.tension, v];
    }
    case 'radius': {
      const max = t.kind === Kind.Void ? SIZE_MAX_VOID : Math.max(SIZE_MAX_MASS, t.radius);
      const v = Math.round(Math.min(max, Math.max(SIZE_MIN, t.radius + dir * SIZE_STEP)) * 1000) / 1000;
      return Math.abs(v - t.radius) < 1e-6 ? null : [Intent.setObjectValue, t.id, Field.radius, v];
    }
    case 'patch': {
      const span = PATCH_MAX - PATCH_MIN + 1;
      const v = ((((t.patch - PATCH_MIN + dir) % span) + span) % span) + PATCH_MIN; // wraps
      return [Intent.setObjectValue, t.id, Field.patch, v];
    }
    case 'energy': {
      const v = (((toEnergy(t.energy) + dir) % ENERGY_COUNT) + ENERGY_COUNT) % ENERGY_COUNT; // wraps
      return [Intent.setEnergy, t.id, v];
    }
    default:
      return null;
  }
}

/** Apply a sent step locally (so the ring updates before the next snapshot). */
export function applyLocal(t: InspectTarget, call: IntentCall): void {
  if (call[0] === Intent.setEnergy) {
    t.energy = toEnergy(call[2]);
    return;
  }
  if (call[0] !== Intent.setObjectValue) return;
  const [, , field, v] = call;
  if (field === Field.rate) t.rate = v;
  else if (field === Field.trim) t.trim = v;
  else if (field === Field.tension) t.tension = v;
  else if (field === Field.radius) t.radius = v;
  else if (field === Field.patch) t.patch = v;
  else if (field === Field.flagSet) t.flags |= v;
  else if (field === Field.flagClear) t.flags &= ~v;
}

/** Action items. Delete needs to be armed first (a second tap). */
export function actionIntent(t: InspectTarget, item: ItemId): IntentCall | null {
  if (item === 'delete') return [Intent.deleteObject, t.id, 0, 0];
  if (item === 'undo') return [Intent.undoOracle];
  if (item === 'seed') return [Intent.visitorControl, t.id, 1];
  return null;
}

/** Position 0..1 of a stepper's value (for blips and the arc gauge). */
export function stepPosition(t: InspectTarget, item: ItemId): number {
  switch (item) {
    case 'rate':
      return t.rate / (PULSAR_RATE_COUNT - 1);
    case 'trim':
      return (t.trim + TRIM_MAX) / (2 * TRIM_MAX);
    case 'tension':
      return t.tension;
    case 'radius':
      return (t.radius - SIZE_MIN) / ((t.kind === Kind.Void ? SIZE_MAX_VOID : SIZE_MAX_MASS) - SIZE_MIN);
    case 'patch':
      return (t.patch - PATCH_MIN) / (PATCH_MAX - PATCH_MIN);
    case 'energy':
      return toEnergy(t.energy) / (ENERGY_COUNT - 1);
    default:
      return 0.5;
  }
}

/** Name of the thing being inspected (centre label). Visitor names are machine detail: X-Ray only. */
export function targetName(t: InspectTarget, xray = false): string {
  // Fnord (type 8) is never named: the system's own tools can't list it.
  if (t.kind === Kind.Visitor) return xray && t.visitorType !== Visitor.Fnord ? (VISITOR_NAMES[t.visitorType] ?? '?').toUpperCase() : '';
  const names = ['PULSE', 'SPARK', 'MASS', 'STREAM', 'PULSAR', 'STRING', 'VOID'];
  return t.kind === Kind.Pulsar && t.anchor ? 'ANCHOR' : (names[t.kind] ?? '');
}
