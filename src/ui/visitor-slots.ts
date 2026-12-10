import { SH } from '../core/protocol';

/**
 * Snapshot header slots the Visitor director writes (src/visitors/director.ts) that the UI reads.
 * Named in protocol.ts as `SH.attract` and `SH.oracleUndo`; `visitor-slots.test.ts` keeps the director in step.
 */
/** 1 while Attract Mode runs. */
export const SNAP_ATTRACT = SH.attract;
/** Oracle changes UNDO can still put back (0 = nothing to undo). */
export const SNAP_ORACLE_UNDO = SH.oracleUndo;

/** Attract Mode is running (the 24th pip goes dark for it). False before the first snapshot. */
export const attractOn = (snap: Float64Array): boolean => snap.length > SNAP_ATTRACT && snap[SH.seq] > 0 && snap[SNAP_ATTRACT] === 1;
/** How many Oracle changes can still be undone (0 before the first snapshot). */
export const oracleUndoCount = (snap: Float64Array): number => {
  if (snap.length <= SNAP_ORACLE_UNDO || !(snap[SH.seq] > 0)) return 0;
  const n = snap[SNAP_ORACLE_UNDO];
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};
