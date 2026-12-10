/**
 * Fault codes (18-lore.md §Fault codes): short messages the machine shows during Corruption, in the
 * deadpan voice of a service manual that has seen things. Never explained in the app.
 *
 * Where they live:
 *  - `HDR.faultA` holds the code and `HDR.faultB` the page (address >> 8) of the latest fault. They are
 *    written as damage, so healing clears them like any other bad byte, and they are never saved.
 *  - Every fault is also sent as `Evt.fault` with a = code, b = the full address.
 *
 * Codes 0x00–0x0F are reserved for REAL errors (0x05 = the audio fault screen, ui/bridge.ts).
 * Corruption only ever uses 0x10 and up, so a fictional fault can never open a real fault screen.
 */
import { HDR, PROGRAM_BASE } from './map';

/** The eight Corruption effects of 13 §What Corruption does (also the `id` field of Evt.damage). */
export const Effect = {
  BitFlip: 0,
  AddressSlip: 1,
  StuckBit: 2,
  TableScramble: 3,
  ProgramRot: 4,
  ClockSlip: 5,
  LawLeak: 6,
  GovernorFault: 7,
} as const;
export type EffectId = (typeof Effect)[keyof typeof Effect];
export const EFFECT_NAMES = ['Bit Flip', 'Address Slip', 'Stuck Bit', 'Table Scramble', 'Program Rot', 'Clock Slip', 'Law Leak', 'Governor Fault'] as const;

/** First code Corruption may use. Anything below is a real error. */
export const FICTIONAL_FAULT_BASE = 0x10;

export interface FaultCode {
  code: number;
  effect: EffectId;
  /** Message template: `$ADDR` → `$hhhh`, `$NN` → the two-digit Tick Program slot holding the address. */
  text: string;
}

/**
 * The table the UI shows. `FAULT 0x17` (23) is the common one: Flicker only ever flips bits.
 * `TABLE FAULT AT $0018` (24) is the rare form of a Table Scramble: the machine reporting a fault in
 * its own fault register. Both are from the lore; do not explain them.
 */
export const FAULT_CODES: readonly FaultCode[] = [
  { code: 0x17, effect: Effect.BitFlip, text: 'FAULT 0x17' },
  { code: 0x1a, effect: Effect.AddressSlip, text: 'VOICE MAP SLIP AT $ADDR' },
  { code: 0x1b, effect: Effect.StuckBit, text: 'BIT STUCK AT $ADDR. WAIT' },
  { code: 0x18, effect: Effect.TableScramble, text: 'TABLE FAULT AT $ADDR' },
  { code: 0x1c, effect: Effect.ProgramRot, text: 'PROGRAM ROT IN SLOT $NN' },
  { code: 0x1d, effect: Effect.ClockSlip, text: 'CLOCK OUT OF SPEC' },
  { code: 0x1e, effect: Effect.LawLeak, text: 'LAW CONSTANT LEAKING' },
  { code: 0x1f, effect: Effect.GovernorFault, text: 'GOVERNOR FAULT. DO NOT ADJUST' },
];

/** Code for an effect. */
export const FAULT_FOR_EFFECT: readonly number[] = (() => {
  const t = new Array<number>(8).fill(0x17);
  for (const f of FAULT_CODES) t[f.effect] = f.code;
  return t;
})();

/** The register a rare Table Scramble reports itself in (lore: `TABLE FAULT AT $0018`). */
export const SELF_FAULT_ADDR = HDR.faultA;

const hex = (v: number, n: number): string => (v >>> 0).toString(16).toUpperCase().padStart(n, '0').slice(-n);

/** Human text for a fault (`Evt.fault` a = code, b = address). Unknown codes read as `FAULT 0xNN`. */
export function faultMessage(code: number, addr = 0): string {
  const c = code & 255;
  const f = FAULT_CODES.find((x) => x.code === c);
  if (!f) return `FAULT 0x${hex(c, 2)}`;
  const a = '$' + hex(addr & 0xffff, 4);
  const slot = String((((addr & 0xffff) - PROGRAM_BASE) >> 8) & 31).padStart(2, '0');
  return f.text.replace('$ADDR', () => a).replace('$NN', () => slot);
}

/** The fault currently showing in the header bytes, or null when the register is clean (zero). */
export function readFault(mem: Uint8Array): string | null {
  const c = mem[HDR.faultA];
  if (c < FICTIONAL_FAULT_BASE) return null;
  return faultMessage(c, mem[HDR.faultB] << 8);
}

/**
 * Rare second readings of some faults (18 "Easter eggs", D53). Operator 24 turns up as a fault nobody can account
 * for: never connected to anything, never explained. A fault reads this way about one time in ASIDE_ONE_IN, picked
 * from its address, so the same fault always reads the same. Same templates as FAULT_CODES. Do not "fix" these.
 */
export const ASIDE_ONE_IN = 23;
export const FAULT_ASIDES: Readonly<Record<number, string>> = {
  0x17: 'FAULT 0x17: OPERATOR 24 NOT IN TABLE',
  0x1a: 'VOICE MAP SLIP AT $ADDR. ENTRY 24 SKIPPED',
  0x1b: 'BIT 24 STUCK AT $ADDR. BYTE HAS 8',
  0x1d: 'CLOCK OUT OF SPEC. COUNTED TO 24',
  0x1e: 'LAW CONSTANT 24 UNDEFINED',
};

/** Whether the fault at this address takes its aside (deterministic, about 1 in ASIDE_ONE_IN). */
export function takesAside(addr: number): boolean {
  return (Math.imul(((addr & 0xffff) + 0x17) ^ 0x5eed, 0x9e3779b1) >>> 0) % ASIDE_ONE_IN === 0;
}

/**
 * The line the fault strip shows for a Corruption fault when its address changes it: the rare self-report
 * (`TABLE FAULT AT $0018`, a Table Scramble naming its own fault register) or an aside. Otherwise null, and the
 * caller shows the code's usual line.
 */
export function faultAside(code: number, addr: number): string | null {
  const c = code & 255;
  const a = addr & 0xffff;
  if (c === 0x18 && a === SELF_FAULT_ADDR) return faultMessage(c, a);
  const t = FAULT_ASIDES[c];
  if (!t || !takesAside(a)) return null;
  return t.replace('$ADDR', () => '$' + hex(a, 4));
}
