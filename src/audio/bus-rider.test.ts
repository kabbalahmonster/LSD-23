/**
 * Crawl 0-19 (Session 5): one damaged quantum far above full scale (Corruption on Glitch / IDM) held the loudness
 * rider's measurement up for ~6 bars, so the trim sat near −14 dB and the music fell to −30 dB long after the burst.
 * The rider now hears at most a full-scale signal; the limiter deals with anything louder.
 */
import { describe, it, expect } from 'vitest';
import { MasterBus } from './bus';
import { QUANTUM } from './quantum';
import { Role } from '../core/types';

const SR = 48000;

function ride(burstGain: number) {
  const bus = new MasterBus(SR);
  const L = bus.roleBufs[Role.Pad * 2];
  const R = bus.roleBufs[Role.Pad * 2 + 1];
  const trim = () => (bus as unknown as { trimDb: number }).trimDb;
  let phase = 0;
  const quanta = (s: number) => Math.ceil((s * SR) / QUANTUM);
  let f = 0;
  const run = (seconds: number, amp: number) => {
    for (let q = 0; q < quanta(seconds); q++) {
      for (const b of bus.roleBufs) b.fill(0);
      for (let i = 0; i < QUANTUM; i++) {
        const x = amp * Math.sin(phase);
        phase += (2 * Math.PI * 220) / SR;
        L[i] = x;
        R[i] = x;
      }
      bus.process(QUANTUM, f, null, 0);
      f += QUANTUM;
    }
  };
  run(12, 0.25);
  const before = trim();
  run(0.05, 0.25 * burstGain);
  run(2, 0.25);
  return { before, after: trim() };
}

describe('loudness rider', () => {
  it('a 50 ms burst 40 dB over full scale moves the trim by under 3 dB, two seconds later', () => {
    const { before, after } = ride(1000);
    expect(Number.isFinite(after)).toBe(true);
    expect(Math.abs(after - before)).toBeLessThan(3);
  });
  it('control: an ordinary loud passage (+6 dB for 50 ms) barely moves it', () => {
    const { before, after } = ride(2);
    expect(Math.abs(after - before)).toBeLessThan(1);
  });
});
