/**
 * The Tick Program machine (design/23-music-and-audio-spec.md §"The Tick Program machine").
 *
 * Programs are bytes in Working Memory ($4000–$5FFF, 32 slots × 256 bytes) and run on the audio
 * thread, once per tick, per voice. Every byte is a legal instruction, every operand decodes to a
 * safe value, addresses wrap inside the program's own slot, and each tick runs at most 16
 * instructions. Voice state is struct-of-arrays, preallocated; `tick()` never allocates.
 *
 * Slot layout (decision, logged in the build log):
 *   byte 0  release offset: byte address inside the slot that Release jumps to (0 → fade over 6 ticks)
 *   byte 1  hold offset: where a held voice re-enters after a borrowed recipe ENDs (0 → code start)
 *   byte 2… code: 2-byte instructions [opcode, operand]; opcode = byte & 0x0F
 *
 * Instruction set (operand n; "signed" = two's-complement 8-bit):
 *   0 WAIT n    stop until n+1 ticks from now
 *   1 PITCH n   pitch offset = signed n semitones
 *   2 SLIDE n   add signed n/4 semitones to the pitch offset each tick
 *   3 LEVEL n   program level = n (0..255)
 *   4 FADE n    add signed n to the program level each tick (negative fades scaled by decayMul)
 *   5 TIMBRE n  select timbre-table entry n
 *   6 HARSH n   program harshness = n
 *   7 NOISE n   noise level = n
 *   8 PAN n     pan offset = signed n (/128 by the chip)
 *   9 JUMP n    move by signed n instructions, relative to the next instruction
 *   A LOOP n    repeat the last jump n times (one counter per voice, no nesting)
 *   B RAND n    the next instruction's operand becomes a random value 0..n
 *   C PEEK n    register = byte n of this slot
 *   D POKE n    byte n of this slot = register (marks the poked bitmap). At Mutiny, a POKE may land
 *               in a neighbouring slot instead (chosen by the machine's RNG), still inside $4000–$5FFF,
 *               but never in a Keeper's slot below Drift (13: the Keeper is protected; it stays in its own).
 *   E TRIG n    re-trigger the envelope by amount n (the chip consumes `trig`)
 *   F END n     silence the voice and release recipe-only units (the chip consumes `ended`)
 */
import { PROGRAM_BASE, PROGRAM_SLOT_BYTES, PROGRAM_SLOTS, programSlotFor } from './map';
import { L } from './tables';
import { Role } from '../core/types';

export const TOp = {
  WAIT: 0,
  PITCH: 1,
  SLIDE: 2,
  LEVEL: 3,
  FADE: 4,
  TIMBRE: 5,
  HARSH: 6,
  NOISE: 7,
  PAN: 8,
  JUMP: 9,
  LOOP: 10,
  RAND: 11,
  PEEK: 12,
  POKE: 13,
  TRIG: 14,
  END: 15,
} as const;

/** Max instructions per voice per tick. */
export const MAX_STEPS = 16;
/** Release with offset 0 fades over this many ticks. */
export const RELEASE_FADE_TICKS = 6;
/**
 * A released voice still running after this many ticks fades out as if its release offset were 0. A clean
 * release section ends in at most ~62 ticks (every built chip's ROM, Elasticity at its slowest); a damaged one
 * can jump out of it, wrap past byte 255 into the hold code and hold forever, keeping its units after the
 * Governor let go (rule 7) even once the bytes have healed (rule 9). About 4 to 6 seconds at 40 to 60 Hz.
 */
export const RELEASE_MAX_TICKS = 255;
/** First code byte (bytes 0 and 1 are the header). */
export const CODE_START = 2;
/** The Keeper's program slots (each sound chip half's kick), out of a mutinous POKE's reach below Drift. */
export const KEEPER_PROGRAM_SLOTS = [programSlotFor(0, Role.Kick), programSlotFor(1, Role.Kick)] as const;
/** Leash byte below which the Keeper's slots are spared (Drift's lower edge, leashLevel in corruption.ts: 0.495). */
export const KEEPER_SHAKEN_LEASH_BYTE = Math.ceil(0.495 * 255);

/** Pitch offset is clamped to ±this many semitones (keeps frequencies sane under corruption). */
export const PITCH_LIMIT = 60;

/** Voice run states. */
export const TState = { Idle: 0, Running: 1, Fading: 2, Ended: 3 } as const;

const signed = (b: number): number => ((b & 255) ^ 128) - 128;

export class TickMachine {
  readonly capacity: number;
  mem: Uint8Array;
  poked: Uint8Array;
  /** At Corruption stage 4 (Mutiny), POKE may reach neighbouring slots. */
  mutiny = false;

  readonly state: Uint8Array;
  readonly slot: Uint8Array;
  readonly pc: Uint8Array;
  readonly wait: Uint16Array;
  readonly released: Uint8Array;
  /** Ticks since Release (capped by RELEASE_MAX_TICKS). */
  readonly releaseTicks: Uint16Array;
  readonly fadeLeft: Uint8Array;
  readonly fadeStep: Float32Array;
  /** Outputs read by the chip. */
  readonly pitch: Float32Array;
  readonly slide: Float32Array;
  readonly level: Float32Array;
  readonly fade: Float32Array;
  readonly timbre: Uint8Array;
  readonly harsh: Uint8Array;
  readonly noise: Uint8Array;
  readonly pan: Int16Array;
  /** Pending TRIG amount (−1 = none). The chip consumes it and sets −1. */
  readonly trig: Int16Array;
  /** Set to 1 when END ran (or a release fade finished). The chip consumes it and clears it. */
  readonly ended: Uint8Array;
  /** Fade length multiplier (elasticity). Negative FADE values are divided by it. */
  readonly decayMul: Float32Array;
  readonly reg: Uint8Array;
  readonly loopActive: Uint8Array;
  readonly loopCount: Int16Array;
  readonly lastJump: Int16Array;
  readonly randNext: Int16Array;
  /** Instructions executed on the last tick (diagnostics/tests). */
  readonly steps: Uint8Array;
  /** Slots each voice's current run has POKEd (one bit per slot; 32 slots). */
  readonly pokedSlots: Uint32Array;

  private rng: number;
  private readonly sharedPoked: boolean;

  constructor(capacity: number, mem: Uint8Array, poked: Uint8Array, seed = 23) {
    this.capacity = capacity;
    this.mem = mem;
    this.poked = poked;
    this.sharedPoked = typeof SharedArrayBuffer !== 'undefined' && poked.buffer instanceof SharedArrayBuffer;
    this.state = new Uint8Array(capacity);
    this.slot = new Uint8Array(capacity);
    this.pc = new Uint8Array(capacity);
    this.wait = new Uint16Array(capacity);
    this.released = new Uint8Array(capacity);
    this.releaseTicks = new Uint16Array(capacity);
    this.fadeLeft = new Uint8Array(capacity);
    this.fadeStep = new Float32Array(capacity);
    this.pitch = new Float32Array(capacity);
    this.slide = new Float32Array(capacity);
    this.level = new Float32Array(capacity);
    this.fade = new Float32Array(capacity);
    this.timbre = new Uint8Array(capacity);
    this.harsh = new Uint8Array(capacity);
    this.noise = new Uint8Array(capacity);
    this.pan = new Int16Array(capacity);
    this.trig = new Int16Array(capacity).fill(-1);
    this.ended = new Uint8Array(capacity);
    this.decayMul = new Float32Array(capacity).fill(1);
    this.reg = new Uint8Array(capacity);
    this.loopActive = new Uint8Array(capacity);
    this.loopCount = new Int16Array(capacity);
    this.lastJump = new Int16Array(capacity).fill(-1);
    this.randNext = new Int16Array(capacity).fill(-1);
    this.steps = new Uint8Array(capacity);
    this.pokedSlots = new Uint32Array(capacity);
    this.rng = (seed >>> 0) || 0x2323;
  }

  /** Address of the first byte of a slot. */
  static slotBase(slot: number): number {
    return PROGRAM_BASE + (slot % PROGRAM_SLOTS) * PROGRAM_SLOT_BYTES;
  }

  /** Header: hold offset of a slot (0 → code start). */
  holdOffset(slot: number): number {
    const h = this.mem[TickMachine.slotBase(slot) + 1];
    return h === 0 ? CODE_START : h;
  }

  /** Start (or restart) voice `v` on `slot` at byte `pc`. Resets program outputs. */
  start(v: number, slot: number, pc = CODE_START, keepOutputs = false): void {
    if (this.pokedSlots[v] !== 0) this.settlePokes(v);
    this.state[v] = TState.Running;
    this.slot[v] = slot % PROGRAM_SLOTS;
    this.pc[v] = pc & 255;
    this.wait[v] = 0;
    this.released[v] = 0;
    this.releaseTicks[v] = 0;
    this.fadeLeft[v] = 0;
    this.ended[v] = 0;
    this.loopActive[v] = 0;
    this.loopCount[v] = 0;
    this.lastJump[v] = -1;
    this.randNext[v] = -1;
    this.trig[v] = -1;
    if (!keepOutputs) {
      this.pitch[v] = 0;
      this.slide[v] = 0;
      this.level[v] = 255;
      this.fade[v] = 0;
      this.timbre[v] = 0;
      this.harsh[v] = 0;
      this.noise[v] = 0;
      this.pan[v] = 0;
    } else {
      this.slide[v] = 0;
      this.fade[v] = 0;
    }
  }

  /** Stop a voice without signalling END (reset / reuse). */
  stop(v: number): void {
    if (this.pokedSlots[v] !== 0) this.settlePokes(v);
    this.state[v] = TState.Idle;
    this.ended[v] = 0;
    this.level[v] = 0;
    this.noise[v] = 0;
    this.slide[v] = 0;
    this.fade[v] = 0;
  }

  /** Release: jump to the release offset, or fade over 6 ticks if it's 0. Idempotent. */
  release(v: number): void {
    if (this.released[v]) return;
    this.released[v] = 1;
    this.releaseTicks[v] = 0;
    const st = this.state[v];
    if (st === TState.Idle || st === TState.Ended) {
      this.end(v);
      return;
    }
    const off = this.mem[TickMachine.slotBase(this.slot[v])];
    if (off !== 0) {
      this.state[v] = TState.Running;
      this.pc[v] = off;
      this.wait[v] = 0;
      this.loopActive[v] = 0;
      this.randNext[v] = -1;
    } else this.fadeOut(v);
  }

  /** Fade over RELEASE_FADE_TICKS, then end. */
  private fadeOut(v: number): void {
    this.state[v] = TState.Fading;
    this.fadeLeft[v] = RELEASE_FADE_TICKS;
    this.fadeStep[v] = this.level[v] / RELEASE_FADE_TICKS;
    this.slide[v] = 0;
    this.fade[v] = 0;
  }

  private end(v: number): void {
    if (this.pokedSlots[v] !== 0) this.settlePokes(v);
    this.state[v] = TState.Ended;
    this.ended[v] = 1;
    this.level[v] = 0;
    this.noise[v] = 0;
    this.slide[v] = 0;
    this.fade[v] = 0;
  }

  private rand(): number {
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return this.rng / 4294967296;
  }

  /**
   * This voice's program run is over: lift the "poked on purpose" marks on the slots it wrote, unless another
   * voice's run still holds them, so healing can restore the bytes (design/20: healing leaves them "until that
   * voice ends"). A run ends at END, a release, a stop or a restart. The last two matter for voices that never
   * end as voices, above all the Keeper: without this a single rotted POKE silences its kick until a Reseat.
   * Audio thread, allocation-free, and rare: only a voice that actually POKEd pays for it.
   */
  private settlePokes(v: number): void {
    let mask = this.pokedSlots[v];
    this.pokedSlots[v] = 0;
    for (let o = 0; o < this.capacity && mask !== 0; o++) mask &= ~this.pokedSlots[o];
    for (let s = 0; s < PROGRAM_SLOTS && mask !== 0; s++) {
      if ((mask & (1 << s)) === 0) continue;
      mask &= ~(1 << s);
      const first = (PROGRAM_BASE + s * PROGRAM_SLOT_BYTES) >> 3;
      const last = first + (PROGRAM_SLOT_BYTES >> 3);
      for (let i = first; i < last; i++) {
        if (this.sharedPoked) Atomics.store(this.poked, i, 0);
        else this.poked[i] = 0;
      }
    }
  }

  private markPoked(a: number): void {
    const i = a >> 3;
    const bit = 1 << (a & 7);
    if (this.sharedPoked) Atomics.or(this.poked, i, bit);
    else this.poked[i] |= bit;
  }

  /** Run one tick for voice `v`. Allocation-free. */
  tick(v: number): void {
    const st = this.state[v];
    if (st === TState.Fading) {
      let l = this.level[v] - this.fadeStep[v];
      if (l < 0) l = 0;
      this.level[v] = l;
      if (--this.fadeLeft[v] === 0) this.end(v);
      return;
    }
    if (st !== TState.Running) return;
    // A release that never ends (a damaged program wandered back into its hold code): fade it out.
    if (this.released[v] && ++this.releaseTicks[v] > RELEASE_MAX_TICKS) {
      this.fadeOut(v);
      return;
    }

    // Continuous per-tick effects.
    let p = this.pitch[v] + this.slide[v];
    if (p > PITCH_LIMIT) p = PITCH_LIMIT;
    else if (p < -PITCH_LIMIT) p = -PITCH_LIMIT;
    this.pitch[v] = p;
    const f = this.fade[v];
    if (f !== 0) {
      let l = this.level[v] + (f < 0 ? f / this.decayMul[v] : f);
      if (l < 0) l = 0;
      else if (l > 255) l = 255;
      this.level[v] = l;
    }
    if (this.wait[v] > 0) {
      this.wait[v]--;
      this.steps[v] = 0;
      return;
    }

    const mem = this.mem;
    const slot = this.slot[v];
    const base = PROGRAM_BASE + slot * PROGRAM_SLOT_BYTES;
    let pc = this.pc[v];
    let n = 0;
    while (n < MAX_STEPS) {
      const op = mem[base + pc] & 15;
      let arg = mem[base + ((pc + 1) & 255)];
      const rn = this.randNext[v];
      if (rn >= 0) {
        arg = rn;
        this.randNext[v] = -1;
      }
      pc = (pc + 2) & 255;
      n++;
      switch (op) {
        case 0: // WAIT
          this.wait[v] = arg;
          this.pc[v] = pc;
          this.steps[v] = n;
          return;
        case 1: {
          // PITCH (clamped to ±PITCH_LIMIT)
          const sp = signed(arg);
          this.pitch[v] = sp > PITCH_LIMIT ? PITCH_LIMIT : sp < -PITCH_LIMIT ? -PITCH_LIMIT : sp;
          break;
        }
        case 2: // SLIDE
          this.slide[v] = signed(arg) / 4;
          break;
        case 3: // LEVEL
          this.level[v] = arg;
          break;
        case 4: // FADE
          this.fade[v] = signed(arg);
          break;
        case 5: // TIMBRE
          this.timbre[v] = arg;
          break;
        case 6: // HARSH
          this.harsh[v] = arg;
          break;
        case 7: // NOISE
          this.noise[v] = arg;
          break;
        case 8: // PAN
          this.pan[v] = signed(arg);
          break;
        case 9: {
          // JUMP
          const dest = (pc + 2 * signed(arg)) & 255;
          this.lastJump[v] = dest;
          pc = dest;
          break;
        }
        case 10: {
          // LOOP
          const lj = this.lastJump[v];
          if (lj < 0) break;
          if (!this.loopActive[v]) {
            this.loopActive[v] = 1;
            this.loopCount[v] = arg;
          }
          if (this.loopCount[v] > 0) {
            this.loopCount[v]--;
            pc = lj;
          } else this.loopActive[v] = 0;
          break;
        }
        case 11: // RAND
          this.randNext[v] = Math.floor(this.rand() * (arg + 1));
          break;
        case 12: // PEEK
          this.reg[v] = mem[base + arg];
          break;
        case 13: {
          // POKE
          let s = slot;
          if (this.mutiny && this.rand() < 0.5) {
            const nb = (slot + (this.rand() < 0.5 ? 1 : PROGRAM_SLOTS - 1)) % PROGRAM_SLOTS;
            // Below Drift a neighbour that is the Keeper's is out of reach: the write stays in this slot.
            const spared = (nb === KEEPER_PROGRAM_SLOTS[0] || nb === KEEPER_PROGRAM_SLOTS[1]) && mem[L.leash] < KEEPER_SHAKEN_LEASH_BYTE;
            if (!spared) s = nb;
          }
          const a = PROGRAM_BASE + s * PROGRAM_SLOT_BYTES + arg;
          mem[a] = this.reg[v];
          this.markPoked(a);
          this.pokedSlots[v] |= 1 << s;
          break;
        }
        case 14: // TRIG
          this.trig[v] = arg;
          break;
        default: // 15 END
          this.pc[v] = pc;
          this.steps[v] = n;
          this.end(v);
          return;
      }
    }
    this.pc[v] = pc;
    this.steps[v] = n;
  }
}

// ───────────── Assembler (ROM building and tests; not used on the audio thread) ─────────────

export type Asm = [keyof typeof TOp, number];

/**
 * Assemble a program into a 256-byte slot image.
 * `code` and `release` are instruction lists; `holdAt` is an instruction index into `code`
 * where a held voice re-enters (−1 = code start). Release code is placed after the main code.
 */
export function assemble(code: Asm[], release: Asm[] = [], holdAt = -1): Uint8Array {
  if (CODE_START + (code.length + release.length) * 2 > PROGRAM_SLOT_BYTES) throw new Error('program too long');
  const out = new Uint8Array(PROGRAM_SLOT_BYTES);
  let pc = CODE_START;
  const put = (ins: Asm) => {
    const [name, n] = ins;
    out[pc] = TOp[name];
    out[(pc + 1) & 255] = n & 255;
    pc = (pc + 2) & 255;
  };
  for (const ins of code) put(ins);
  if (release.length) {
    out[0] = pc;
    for (const ins of release) put(ins);
  }
  out[1] = holdAt >= 0 ? CODE_START + holdAt * 2 : 0;
  return out;
}
