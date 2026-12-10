/**
 * The only ways a number reaches a datasheet (D54). Every sheet number passes through here, so a test can check that
 * none was typed into the prose by hand (datasheet.test.ts).
 */
let tap: ((out: string) => void) | null = null;
const out = (s: string): string => (tap?.(s), s);
/** A number as the data has it. */
export const n = (v: number): string => out(Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6))));
/** An address or byte in the Service Manual's notation. */
export const hx = (v: number, w = 4): string => out(`$${(v >>> 0).toString(16).toUpperCase().padStart(w, '0')}`);
/** Tests: run `fn` and collect every number `n` and `hx` printed meanwhile. */
export function traceNumbers<T>(fn: () => T): { result: T; printed: Set<string> } {
  const printed = new Set<string>();
  tap = (s) => printed.add(s);
  try {
    return { result: fn(), printed };
  } finally {
    tap = null;
  }
}
