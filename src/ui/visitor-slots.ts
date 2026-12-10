import { SH } from '../core/protocol';

/**
 * Snapshot header slots the Visitor director writes (src/visitors/director.ts) that the UI reads.
 * protocol.ts has no names for them yet (requested as `SH.attract = 61`, `SH.oracleUndo = 62`), and
 * importing the director here would pull the whole Visitor cast into the main thread, so they're
 * mirrored. `visitor-slots.test.ts` keeps the two in step. When SH gains them, use those instead.
 */
/** 1 while Attract Mode runs. */
export const SNAP_ATTRACT = 61;
/** Oracle changes UNDO can still put back (0 = nothing to undo). */
export const SNAP_ORACLE_UNDO = 62;

/** Attract Mode is running (the 24th pip goes dark for it). False before the first snapshot. */
export const attractOn = (snap: Float64Array): boolean => snap.length > SNAP_ATTRACT && snap[SH.seq] > 0 && snap[SNAP_ATTRACT] === 1;
/** How many Oracle changes can still be undone (0 before the first snapshot). */
export const oracleUndoCount = (snap: Float64Array): number => {
  if (snap.length <= SNAP_ORACLE_UNDO || !(snap[SH.seq] > 0)) return 0;
  const n = snap[SNAP_ORACLE_UNDO];
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};
