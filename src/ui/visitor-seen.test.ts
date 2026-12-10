import { describe, it, expect } from 'vitest';
import { Visitor } from '../governor/vocab';
import { SEEN_KEY, SEEN_START, loadSeen, meet, sanitizeSeen, saveSeen } from './visitor-seen';

const mem = () => {
  const store = new Map<string, string>();
  return { store, getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
};

describe('VISITOR CAST lights (visitorSeen)', () => {
  it('starts with the Saucer and the Surveyor lit, and nothing else', () => {
    expect(SEEN_START).toBe((1 << Visitor.Saucer) | (1 << Visitor.Surveyor));
    expect(loadSeen(null)).toBe(SEEN_START);
    expect(loadSeen(mem())).toBe(SEEN_START);
  });

  it('lights each of the six newer Visitors the first time it arrives, and keeps it', () => {
    const s = mem();
    let m = loadSeen(s);
    for (const t of [Visitor.Swarm, Visitor.Mimic, Visitor.Gardener, Visitor.Hive, Visitor.Oracle, Visitor.Parasite]) {
      expect(m & (1 << t)).toBe(0);
      m = meet(m, t);
      expect(m & (1 << t)).not.toBe(0);
      expect(meet(m, t)).toBe(m); // a second visit changes nothing
      saveSeen(m, s);
    }
    expect(loadSeen(s)).toBe(0xff);
  });

  it('never lights Fnord, and ignores junk', () => {
    expect(meet(SEEN_START, Visitor.Fnord)).toBe(SEEN_START);
    for (const t of [-1, 9, 31, 1.5, NaN, Infinity]) expect(meet(SEEN_START, t)).toBe(SEEN_START);
    expect(sanitizeSeen(0x1ff)).toBe(0xff);
    expect(sanitizeSeen('255')).toBe(SEEN_START);
    const s = mem();
    s.setItem(SEEN_KEY, '{bad');
    expect(loadSeen(s)).toBe(SEEN_START);
    s.setItem(SEEN_KEY, String(-1));
    expect(loadSeen(s)).toBe(0xff);
  });
});
