/**
 * The always-on master limiter (design/23 §Limiter, rule 10). Hearing protection.
 *
 *  - Ceiling −1 dBFS (sample peak), lookahead 2 ms (≤ 3 ms), stereo-linked.
 *  - Any non-finite sample becomes silence. If non-finite input persists for several quanta in a
 *    row, `resetRequested` is raised so the host can reset the chip (and its own filters).
 *  - A final hard clamp at the ceiling guarantees nothing above −1 dBFS leaves, whatever comes in.
 *
 * ISOLATION: this module imports nothing — in particular nothing from chips or Working Memory —
 * so no chip, Cartridge, Style or Corruption can reach or reconfigure it. Its constants are code.
 *
 * Algorithm: required gain r[n] = min(1, ceiling / peak[n]) with instant attack and smooth release,
 * then a sliding-window minimum over W+1 samples, then a moving average over W+1 samples, applied
 * to the input delayed by exactly W. The average of window minima is ≤ the required gain at the delayed
 * sample, so the gain is always low enough in time (no overshoot), and it ramps smoothly.
 * Allocation-free after construction.
 */

export const LIMITER_CEILING_DB = -1;
export const LIMITER_CEILING = Math.pow(10, LIMITER_CEILING_DB / 20);
export const LIMITER_LOOKAHEAD_S = 0.002;
const RELEASE_S = 0.12;
/** Consecutive quanta with non-finite input before asking for a chip reset. */
const NONFINITE_QUANTA_FOR_RESET = 4;

export class Limiter {
  readonly lookahead: number;
  private readonly win: number;
  private readonly dl: Float32Array;
  private readonly dr: Float32Array;
  private dPos = 0;
  // sliding minimum (monotonic deque of indices into a ring of required gains)
  private readonly req: Float32Array;
  private readonly dq: Int32Array;
  private dqHead = 0;
  private dqTail = 0;
  private n = 0;
  // moving average of the window minima
  private readonly avg: Float32Array;
  private avgPos = 0;
  private avgSum = 0;
  private relEnv = 1;
  private readonly relK: number;

  /** Max gain reduction (dB, ≥ 0) during the last `process` call. */
  gainReductionDb = 0;
  /** Peak |output| during the last `process` call. */
  peak = 0;
  /** Non-finite samples replaced (lifetime). */
  nonFinite = 0;
  private badQuanta = 0;
  /** Set when non-finite input persists; the host resets the chip and clears this. */
  resetRequested = false;

  constructor(sampleRate: number) {
    const w = Math.max(1, Math.round(sampleRate * LIMITER_LOOKAHEAD_S));
    this.win = w;
    this.lookahead = w;
    this.dl = new Float32Array(w);
    this.dr = new Float32Array(w);
    this.req = new Float32Array(w + 1);
    this.dq = new Int32Array(w + 2);
    this.avg = new Float32Array(w + 1).fill(1);
    this.avgSum = w + 1;
    this.relK = 1 - Math.exp(-1 / (RELEASE_S * sampleRate));
  }

  reset(): void {
    this.dl.fill(0);
    this.dr.fill(0);
    this.req.fill(1);
    this.avg.fill(1);
    this.avgSum = this.win + 1;
    this.dqHead = this.dqTail = 0;
    this.n = 0;
    this.relEnv = 1;
    this.badQuanta = 0;
  }

  /** Process in place. Output never exceeds the ceiling and is always finite. */
  process(l: Float32Array, r: Float32Array, start: number, end: number): void {
    const W = this.win;
    const size = W + 1;
    const ceil = LIMITER_CEILING;
    let bad = 0;
    let minGain = 1;
    let peak = 0;
    for (let i = start; i < end; i++) {
      let xl = l[i];
      let xr = r[i];
      if (!(xl - xl === 0)) {
        xl = 0;
        bad++;
      }
      if (!(xr - xr === 0)) {
        xr = 0;
        bad++;
      }
      // Required gain for this sample, with instant attack and exponential release.
      const pk = Math.max(xl < 0 ? -xl : xl, xr < 0 ? -xr : xr);
      const g = pk > ceil ? ceil / pk : 1;
      let env = this.relEnv;
      env = g < env ? g : env + (g - env) * this.relK;
      this.relEnv = env;
      // Sliding minimum over the last W+1 values.
      const idx = this.n;
      const slot = idx % size;
      this.req[slot] = env;
      while (this.dqTail > this.dqHead && this.req[this.dq[(this.dqTail - 1) % (W + 2)] % size] >= env) this.dqTail--;
      this.dq[this.dqTail % (W + 2)] = idx;
      this.dqTail++;
      while (this.dq[this.dqHead % (W + 2)] <= idx - size) this.dqHead++;
      const m = this.req[this.dq[this.dqHead % (W + 2)] % size];
      // Moving average of the minima over W+1 values.
      this.avgSum += m - this.avg[this.avgPos];
      this.avg[this.avgPos] = m;
      this.avgPos = this.avgPos + 1 === size ? 0 : this.avgPos + 1;
      let gain = this.avgSum / size;
      if (gain > 1) gain = 1;
      // Delay line.
      const p = this.dPos;
      const ol = this.dl[p];
      const or = this.dr[p];
      this.dl[p] = xl;
      this.dr[p] = xr;
      this.dPos = p + 1 === W ? 0 : p + 1;
      let yl = ol * gain;
      let yr = or * gain;
      // Final guarantee.
      yl = yl > ceil ? ceil : yl < -ceil ? -ceil : yl;
      yr = yr > ceil ? ceil : yr < -ceil ? -ceil : yr;
      l[i] = yl;
      r[i] = yr;
      if (gain < minGain) minGain = gain;
      const ap = Math.max(yl < 0 ? -yl : yl, yr < 0 ? -yr : yr);
      if (ap > peak) peak = ap;
      this.n = idx + 1 >= 0x3fffffff ? 0 : idx + 1;
      if (this.n === 0) {
        // Index wrap (after ~6 h): restart the deque cleanly.
        this.dqHead = this.dqTail = 0;
      }
    }
    // Rounding in the running sum: re-sync it occasionally.
    if ((this.n & 0x3fff) < end - start) {
      let s = 0;
      for (let k = 0; k < size; k++) s += this.avg[k];
      this.avgSum = s;
    }
    if (!(this.avgSum - this.avgSum === 0) || !(this.relEnv - this.relEnv === 0)) this.reset();
    this.gainReductionDb = minGain < 1 ? -20 * Math.log10(minGain > 1e-6 ? minGain : 1e-6) : 0;
    this.peak = peak;
    if (bad > 0) {
      this.nonFinite += bad;
      if (++this.badQuanta >= NONFINITE_QUANTA_FOR_RESET) {
        this.resetRequested = true;
        this.badQuanta = 0;
      }
    } else this.badQuanta = 0;
  }
}
