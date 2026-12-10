import { describe, it, expect } from 'vitest';
import { TickMachine, TState, MAX_STEPS, CODE_START, RELEASE_MAX_TICKS, RELEASE_FADE_TICKS, KEEPER_PROGRAM_SLOTS, KEEPER_SHAKEN_LEASH_BYTE, assemble, TOp } from './tick-machine';
import { L } from './tables';
import { leashLevel, LeashLevel } from './corruption';
import { MEM_SIZE, PROGRAM_BASE, PROGRAM_SLOT_BYTES, PROGRAM_SLOTS } from './map';

function setup(cap = 4) {
  const mem = new Uint8Array(MEM_SIZE);
  const poked = new Uint8Array(MEM_SIZE / 8);
  const tm = new TickMachine(cap, mem, poked, 7);
  return { mem, poked, tm };
}
const load = (mem: Uint8Array, slot: number, img: Uint8Array) => mem.set(img, PROGRAM_BASE + slot * PROGRAM_SLOT_BYTES);
const finiteState = (tm: TickMachine, v: number) =>
  [tm.pitch[v], tm.slide[v], tm.level[v], tm.fade[v], tm.fadeStep[v]].every((x) => Number.isFinite(x));

describe('tick machine', () => {
  it('runs a kick-like recipe: pitch sweep, level, END', () => {
    const { mem, tm } = setup();
    load(mem, 0, assemble([['PITCH', 24], ['SLIDE', -16], ['LEVEL', 255], ['WAIT', 5], ['SLIDE', 0], ['FADE', -64], ['WAIT', 10], ['END', 0]]));
    tm.start(0, 0);
    tm.tick(0);
    expect(tm.pitch[0]).toBe(24);
    for (let i = 0; i < 6; i++) tm.tick(0);
    expect(tm.pitch[0]).toBe(0); // 6 ticks × −4 semitones
    for (let i = 0; i < 12; i++) tm.tick(0);
    expect(tm.state[0]).toBe(TState.Ended);
    expect(tm.ended[0]).toBe(1);
    expect(tm.level[0]).toBe(0);
  });

  it('WAIT n resumes n+1 ticks later', () => {
    const { mem, tm } = setup();
    load(mem, 0, assemble([['WAIT', 2], ['LEVEL', 7], ['WAIT', 200]]));
    tm.start(0, 0);
    tm.tick(0); // runs WAIT 2
    tm.tick(0);
    tm.tick(0);
    expect(tm.level[0]).toBe(255);
    tm.tick(0); // 3rd tick after → runs LEVEL 7
    expect(tm.level[0]).toBe(7);
  });

  it('every byte value is executable as opcode and operand', () => {
    const { mem, tm } = setup(1);
    for (let op = 0; op < 256; op++) {
      for (const arg of [0, 1, 127, 128, 255]) {
        const base = PROGRAM_BASE;
        for (let i = 0; i < 256; i += 2) {
          mem[base + i] = op;
          mem[base + i + 1] = arg;
        }
        tm.start(0, 0, CODE_START);
        for (let t = 0; t < 8; t++) tm.tick(0);
        tm.release(0);
        for (let t = 0; t < 8; t++) tm.tick(0);
        expect(finiteState(tm, 0)).toBe(true);
      }
    }
  });

  it('step limit: an infinite loop runs at most 16 instructions per tick', () => {
    const { mem, tm } = setup(1);
    // JUMP −1 jumps to itself.
    load(mem, 0, assemble([['LEVEL', 10], ['JUMP', -1]]));
    tm.start(0, 0);
    tm.tick(0);
    expect(tm.steps[0]).toBe(MAX_STEPS);
    tm.tick(0);
    expect(tm.steps[0]).toBe(MAX_STEPS);
    expect(tm.state[0]).toBe(TState.Running);
  });

  it('addresses wrap inside the slot', () => {
    const { mem, tm } = setup(1);
    const base = PROGRAM_BASE + 3 * PROGRAM_SLOT_BYTES;
    mem.fill(0x0f, base - 4, base); // neighbour slot ends with END: must never be reached by wrapping
    mem[base + 254] = TOp.LEVEL;
    mem[base + 255] = 99;
    mem[base + 0] = TOp.WAIT; // wraps to byte 0
    mem[base + 1] = 50;
    tm.start(0, 3, 254);
    tm.tick(0);
    expect(tm.level[0]).toBe(99);
    expect(tm.pc[0]).toBe(2);
    expect(tm.state[0]).toBe(TState.Running);
    // JUMP far back wraps within the slot as well.
    mem[base + 2] = TOp.JUMP;
    mem[base + 3] = 0x80; // −128 instructions
    tm.start(0, 3, 2);
    tm.tick(0);
    expect(tm.pc[0]).toBeGreaterThanOrEqual(0);
    expect(tm.pc[0]).toBeLessThan(256);
  });

  it('POKE stays in its own slot below Mutiny and marks the poked bitmap', () => {
    const { mem, poked, tm } = setup(1);
    const slot = 5;
    const base = PROGRAM_BASE + slot * PROGRAM_SLOT_BYTES;
    const before = mem.slice();
    // PEEK 0 (register = header byte), RAND 255 → POKE <random>, JUMP back.
    load(mem, slot, assemble([['LEVEL', 0xab], ['PEEK', 2], ['RAND', 255], ['POKE', 0], ['JUMP', -3]]));
    const loaded = mem.slice();
    tm.start(0, slot);
    for (let t = 0; t < 500; t++) tm.tick(0);
    for (let a = 0; a < MEM_SIZE; a++) {
      if (a >= base && a < base + PROGRAM_SLOT_BYTES) continue;
      if (mem[a] !== loaded[a]) throw new Error(`POKE escaped to ${a.toString(16)}`);
    }
    let marked = 0;
    for (let a = base; a < base + 256; a++) if (poked[a >> 3] & (1 << (a & 7))) marked++;
    expect(marked).toBeGreaterThan(0);
    void before;
  });

  it('at Mutiny, POKE can reach neighbouring slots but never leaves the program region', () => {
    const { mem, tm } = setup(1);
    tm.mutiny = true;
    const slot = 0; // neighbours wrap to slot 31
    load(mem, slot, assemble([['PEEK', 2], ['RAND', 255], ['POKE', 0], ['JUMP', -3]]));
    const loaded = mem.slice();
    tm.start(0, slot);
    for (let t = 0; t < 2000; t++) tm.tick(0);
    let neighbour = 0;
    for (let a = 0; a < MEM_SIZE; a++) {
      if (mem[a] === loaded[a]) continue;
      expect(a >= PROGRAM_BASE && a < PROGRAM_BASE + PROGRAM_SLOTS * PROGRAM_SLOT_BYTES).toBe(true);
      if (a >= PROGRAM_BASE + PROGRAM_SLOT_BYTES) neighbour++;
    }
    expect(neighbour).toBeGreaterThan(0);
  });

  it("at Mutiny, a neighbour's POKE never lands in the Keeper's slots below Drift, and can at Drift and looser", () => {
    // The byte the guard uses is Drift's lower edge, as corruption.ts reads the Leash.
    expect(leashLevel((KEEPER_SHAKEN_LEASH_BYTE - 1) / 255)).toBe(LeashLevel.Groove);
    expect(leashLevel(KEEPER_SHAKEN_LEASH_BYTE / 255)).toBe(LeashLevel.Drift);
    const hits = (leashByte: number) => {
      const { mem, tm } = setup(2);
      mem[L.leash] = leashByte;
      tm.mutiny = true;
      // Slots 1 and 9 sit beside the two Keeper slots (0 and 10); both POKE random bytes forever.
      const prog = assemble([['PEEK', 2], ['RAND', 255], ['POKE', 0], ['JUMP', -3]]);
      load(mem, 1, prog);
      load(mem, 9, prog);
      const loaded = mem.slice();
      tm.start(0, 1);
      tm.start(1, 9);
      for (let t = 0; t < 2000; t++) {
        tm.tick(0);
        tm.tick(1);
      }
      let n = 0;
      for (const k of KEEPER_PROGRAM_SLOTS) for (let a = PROGRAM_BASE + k * PROGRAM_SLOT_BYTES; a < PROGRAM_BASE + (k + 1) * PROGRAM_SLOT_BYTES; a++) if (mem[a] !== loaded[a]) n++;
      return n;
    };
    expect(hits(0)).toBe(0); // Locked
    expect(hits(KEEPER_SHAKEN_LEASH_BYTE - 1)).toBe(0); // Groove
    expect(hits(KEEPER_SHAKEN_LEASH_BYTE)).toBeGreaterThan(0); // Drift: the Keeper can be shaken
  });

  it('LOOP repeats the last jump n times', () => {
    const { mem, tm } = setup(1);
    // count with level: LEVEL 0; [FADE +1? no] use PITCH increments via SLIDE inside wait-free loop
    load(mem, 0, assemble([['LEVEL', 0], ['JUMP', 0], ['TRIG', 1], ['LOOP', 3], ['WAIT', 255]]));
    // JUMP 0 sets lastJump = next instruction (TRIG). LOOP 3 jumps back there 3 times.
    tm.start(0, 0);
    let trigs = 0;
    // Count TRIG executions by stepping: run tick and inspect; trig is overwritten each time so count via steps.
    tm.tick(0);
    // steps: LEVEL, JUMP, (TRIG, LOOP)×4 (1 + 3 repeats), WAIT = 2 + 8 + 1 = 11
    expect(tm.steps[0]).toBe(11);
    trigs = tm.trig[0];
    expect(trigs).toBe(1);
  });

  it('release jumps to the release offset, or fades over 6 ticks when it is 0', () => {
    const { mem, tm } = setup(2);
    load(mem, 0, assemble([['LEVEL', 200], ['WAIT', 0], ['JUMP', -2]], [['LEVEL', 17], ['WAIT', 255]]));
    tm.start(0, 0);
    tm.tick(0);
    tm.release(0);
    tm.tick(0);
    expect(tm.level[0]).toBe(17);
    load(mem, 1, assemble([['LEVEL', 120], ['WAIT', 0], ['JUMP', -2]]));
    tm.start(1, 1);
    tm.tick(1);
    tm.release(1);
    for (let i = 0; i < 5; i++) tm.tick(1);
    expect(tm.state[1]).toBe(TState.Fading);
    tm.tick(1);
    expect(tm.state[1]).toBe(TState.Ended);
    expect(tm.ended[1]).toBe(1);
  });

  it('fuzz: random programs never produce NaN or out-of-range outputs', () => {
    const { mem, tm } = setup(8);
    let s = 12345;
    const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) & 255;
    let bad = 0;
    for (let round = 0; round < 200; round++) {
      for (let a = PROGRAM_BASE; a < PROGRAM_BASE + 8 * 256; a++) mem[a] = rnd();
      for (let v = 0; v < 8; v++) tm.start(v, v, rnd());
      for (let t = 0; t < 120; t++) {
        for (let v = 0; v < 8; v++) {
          if (t === 60 + v) tm.release(v);
          tm.decayMul[v] = 0.25 + (v % 4);
          tm.tick(v);
          if (!finiteState(tm, v) || tm.level[v] < 0 || tm.level[v] > 255 || Math.abs(tm.pitch[v]) > 60) bad++;
        }
      }
    }
    expect(bad).toBe(0);
  });

  it('a run that ends lifts its POKE marks so healing can repair the byte; a run still going keeps them', () => {
    const { mem, poked, tm } = setup(2);
    const slot = 4;
    load(mem, slot, assemble([['PEEK', 200], ['POKE', 5], ['WAIT', 3], ['END', 0]]));
    const a = PROGRAM_BASE + slot * PROGRAM_SLOT_BYTES + 5;
    const marked = () => (poked[a >> 3] & (1 << (a & 7))) !== 0;
    tm.start(0, slot);
    tm.start(1, slot);
    tm.tick(0);
    tm.tick(1);
    expect(marked()).toBe(true);
    // Voice 0 ends: voice 1's run still holds the mark.
    for (let i = 0; i < 6; i++) tm.tick(0);
    expect(tm.state[0]).toBe(TState.Ended);
    expect(marked()).toBe(true);
    // A restart ends a run too (a Keeper voice never ends, it's only struck again).
    tm.start(1, slot, 100);
    expect(marked()).toBe(false);
  });

  it('a release that never ends (damage jumped it back into the hold code) fades out, so its units come back', () => {
    const { mem, tm } = setup();
    // Hold: LEVEL then a WAIT/JUMP loop. Release section at byte 20: a jump straight back into the hold loop,
    // as a rotted byte (or a run copied over it) can leave it, and as it stays once the bytes heal.
    const img = assemble([['LEVEL', 200], ['WAIT', 3], ['JUMP', -2]]);
    img[0] = 20;
    img[20] = TOp.JUMP;
    img[21] = 256 - 10; // back to code start
    load(mem, 0, img);
    tm.start(0, 0);
    for (let i = 0; i < 20; i++) tm.tick(0);
    tm.release(0);
    let n = 0;
    while (tm.state[0] === TState.Running || tm.state[0] === TState.Fading) {
      tm.tick(0);
      if (++n > 2 * RELEASE_MAX_TICKS) break;
    }
    expect(tm.state[0]).toBe(TState.Ended);
    expect(tm.ended[0]).toBe(1);
    expect(n).toBeLessThanOrEqual(RELEASE_MAX_TICKS + RELEASE_FADE_TICKS + 1);
    expect(n).toBeGreaterThan(RELEASE_MAX_TICKS);
  });

  it('a clean release is untouched by that cap, and a restart resets it', () => {
    const { mem, tm } = setup();
    load(mem, 0, assemble([['LEVEL', 255], ['WAIT', 255]], [['FADE', -2], ['WAIT', 200], ['END', 0]]));
    tm.start(0, 0);
    tm.tick(0);
    tm.release(0);
    for (let i = 0; i < 150; i++) tm.tick(0);
    expect(tm.state[0]).toBe(TState.Running); // still fading by its own FADE, well inside the cap
    expect(tm.releaseTicks[0]).toBe(150);
    tm.start(0, 0);
    expect(tm.releaseTicks[0]).toBe(0);
    expect(tm.released[0]).toBe(0);
  });
});
