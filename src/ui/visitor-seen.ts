/**
 * Which Visitors the VISITOR CAST list can name (12; 06 "Dimensions"). One bit per type, in
 * 12-visitors.md order. The Saucer and the Surveyor always start lit, so a player can keep one out
 * before it first turns up. Every other cast light comes on the first time that Visitor arrives
 * (Evt.visitorArrive) and stays on: kept per device in localStorage, never in a Cartridge.
 *
 * Fnord (type 8) has no light. It never arrives, and the list never names it.
 */
import type { StorageLike } from './settings';

export const SEEN_KEY = 'lsd23.seen.v1';
/** Saucer and Surveyor. */
export const SEEN_START = 0b11;
/** The eight types the cast list can show (bits 0..7). Bit 8 would be Fnord: never set. */
export const SEEN_LISTABLE = 0xff;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Clean an untrusted mask: listable bits only, the starting two always on. */
export function sanitizeSeen(v: unknown): number {
  const n = typeof v === 'number' && Number.isInteger(v) ? v : 0;
  return (n & SEEN_LISTABLE) | SEEN_START;
}

export function loadSeen(storage: StorageLike | null = defaultStorage()): number {
  try {
    const s = storage?.getItem(SEEN_KEY);
    return sanitizeSeen(s ? JSON.parse(s) : 0);
  } catch {
    return SEEN_START;
  }
}

export function saveSeen(mask: number, storage: StorageLike | null = defaultStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SEEN_KEY, JSON.stringify(sanitizeSeen(mask)));
    return true;
  } catch {
    return false;
  }
}

/** The mask after a Visitor of `type` arrives. Unchanged for Fnord, unknown types or junk. */
export function meet(mask: number, type: number): number {
  const ok = Number.isInteger(type) && type >= 0 && type < 8;
  return sanitizeSeen(ok ? mask | (1 << type) : mask);
}
