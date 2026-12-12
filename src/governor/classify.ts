/**
 * Stage 1, Classify (23 §Units): which role a source plays and which tier it claims.
 * Pure data lookups, no Style-specific paths.
 */
import { Flag, Kind, Role, Tier } from '../core/types';
import type { Matter } from '../core/sim-contract';
import { Visitor } from './vocab';

/** Masses under this radius claim Medium, otherwise Full. */
export const MASS_FULL_RADIUS = 0.09;
/** Tap Pulses play pad instead of bell above this viscosity. */
export const PAD_VISCOSITY = 0.5;
/** Normalised impulse bands for Mass collisions. */
export const KICK_IMPULSE = 0.6;
export const SNARE_IMPULSE = 0.2;
/** Visitors share at most this many units (12 rule 4). */
export const VISITOR_UNIT_CAP = 7;
/** Pulse ring kind of a tap. */
export const RING_TAP = 4;

/** Visitor tier and role by Visitor type (12 §Starting parameters; default stay roles are lead, bell or hat). */
export const VISITOR_TIER: readonly Tier[] = [Tier.Medium, Tier.Thin, Tier.Medium, Tier.Medium, Tier.Medium, Tier.Medium, Tier.Thin, Tier.None, Tier.None];
export const VISITOR_ROLE: readonly Role[] = [Role.Lead, Role.Bell, Role.Hat, Role.Lead, Role.Bell, Role.Hat, Role.Bell, Role.Lead, Role.Bell];

/** Units per tier per sound chip [thin, medium, full, keeper] (16 §Tiers and costs), by SoundChipId. Used only to cap Visitors. */
export const TIER_UNITS: readonly (readonly [number, number, number, number])[] = [
  [1, 2, 4, 3], // Halcyon
  [1, 3, 6, 6], // Sparrow
  [1, 2, 4, 3], // Tin Whisker
  [1, 2, 4, 2], // Mnemosyne
  [1, 3, 5, 5], // Marrow
  [1, 3, 5, 5], // Psalm
  [1, 2, 4, 3], // Dust
  // The second row (28 §Tiers and costs): starting values, each chip's specialist checks its own row.
  [1, 2, 4, 3], // Sinew
  [1, 3, 6, 3], // Cantor
  [1, 2, 3, 2], // Moth
  [1, 2, 3, 3], // Velvet
  [1, 2, 4, 2], // Spool
  [1, 3, 6, 3], // Sieve
  [1, 2, 4, 2], // Bramble
];
export function tierUnits(chip: number, tier: Tier): number {
  if (tier === Tier.None) return 0;
  const row = TIER_UNITS[chip] ?? TIER_UNITS[0];
  return row[Math.min(4, Math.max(1, tier)) - 1];
}

/**
 * Daughterboard routing by kind (15): which socket's chip a voice belongs on, by Kind. The Keeper, Masses, Streams and
 * Strings go to the first chip; Pulses, other Pulsars, Sparks and Visitors to the second. A Void isn't named in 15: it
 * goes with the matter it holds, on the first. The Keeper's claim is first-chip whatever its kind.
 */
export const SOCKET_BY_KIND: readonly number[] = [1, 1, 0, 0, 1, 0, 0, 1]; // Pulse, Spark, Mass, Stream, Pulsar, String, Void, Visitor
export const socketForKind = (kind: number): number => SOCKET_BY_KIND[kind] ?? 0;

/** Visitor type of a Visitor matter record (contract has no field yet: optional `visitorType`). */
export function visitorType(m: Matter): number {
  const t = (m as Matter & { visitorType?: number }).visitorType;
  return typeof t === 'number' && t >= 0 && t < 9 ? t | 0 : Visitor.Saucer;
}

export function isTapPulse(m: Matter): boolean {
  return m.kind === Kind.Pulse && m.ringKind === RING_TAP && m.sourceId < 0 && (m.flags & Flag.Echo) === 0;
}

export interface ClaimSpec {
  role: Role;
  tier: Tier;
}

/**
 * The held claim a newly born object makes, or null when it holds none
 * (Pulsars claim on firing or as the anchor; Pulsar-born and echo Pulses are silent; Sparks share a group).
 */
export function claimFor(m: Matter, viscosity: number, out: ClaimSpec): ClaimSpec | null {
  switch (m.kind) {
    case Kind.Mass:
      out.role = Role.Bass;
      out.tier = m.radius < MASS_FULL_RADIUS ? Tier.Medium : Tier.Full;
      return out;
    case Kind.Stream:
      out.role = Role.Lead;
      out.tier = Tier.Full;
      return out;
    case Kind.String:
      out.role = Role.Pluck;
      out.tier = Tier.Medium;
      return out;
    case Kind.Void:
      out.role = Role.Pad;
      out.tier = Tier.Thin;
      return out;
    case Kind.Pulse:
      if (!isTapPulse(m)) return null;
      out.role = viscosity > PAD_VISCOSITY ? Role.Pad : Role.Bell;
      out.tier = Tier.Medium;
      return out;
    case Kind.Visitor: {
      const t = visitorType(m);
      if (VISITOR_TIER[t] === Tier.None) return null;
      out.role = VISITOR_ROLE[t];
      out.tier = VISITOR_TIER[t];
      return out;
    }
    default:
      return null;
  }
}

/** Mass-collision role by normalised impulse. */
export function collisionRole(impulse: number): Role {
  return impulse >= KICK_IMPULSE ? Role.Kick : impulse >= SNARE_IMPULSE ? Role.Snare : Role.Clang;
}
