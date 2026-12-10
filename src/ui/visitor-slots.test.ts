import { describe, it, expect } from 'vitest';
import { SNAP_HEADER, SH } from '../core/protocol';
import * as director from '../visitors/director';
import { SNAP_ATTRACT, SNAP_ORACLE_UNDO, attractOn, oracleUndoCount } from './visitor-slots';

describe('Visitor snapshot slots the UI mirrors', () => {
  it('match the director, sit in the header and clash with no named slot', () => {
    expect(SNAP_ATTRACT).toBe(director.SNAP_ATTRACT);
    expect(SNAP_ORACLE_UNDO).toBe(director.SNAP_ORACLE_UNDO);
    for (const s of [SNAP_ATTRACT, SNAP_ORACLE_UNDO]) {
      expect(s).toBeLessThan(SNAP_HEADER);
      const named = Object.entries(SH).filter(([, v]) => v === s).map(([k]) => k);
      // Once protocol.ts names them, the names must be these.
      expect(named.every((k) => k === 'attract' || k === 'oracleUndo')).toBe(true);
    }
  });
});

describe('what the UI reads from them', () => {
  const snap = (attract: number, undo: number, seq = 5): Float64Array => {
    const s = new Float64Array(SNAP_HEADER);
    s[SH.seq] = seq;
    s[SNAP_ATTRACT] = attract;
    s[SNAP_ORACLE_UNDO] = undo;
    return s;
  };
  it('the 24th pip goes dark only while Attract Mode runs', () => {
    expect(attractOn(snap(1, 0))).toBe(true);
    expect(attractOn(snap(0, 0))).toBe(false);
    expect(attractOn(snap(1, 0, 0))).toBe(false); // no snapshot yet
    expect(attractOn(new Float64Array(8))).toBe(false);
  });
  it('UNDO is offered only while the Oracle has something to put back', () => {
    expect(oracleUndoCount(snap(0, 3))).toBe(3);
    expect(oracleUndoCount(snap(0, 0))).toBe(0);
    for (const bad of [-2, NaN, Infinity]) expect(oracleUndoCount(snap(0, bad))).toBe(0);
    expect(oracleUndoCount(snap(0, 3, 0))).toBe(0);
  });
});
