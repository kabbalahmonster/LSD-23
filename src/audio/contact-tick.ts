/**
 * Contact Tick (design/23 §Contact Tick, rule 2): a small fixed click made by the socket, not a chip
 * voice. It uses no units, doesn't go through the Governor, and plays on the next render quantum.
 * Its only job is to make a touch feel instant. About −18 dB, shaped by the chip's brightness byte.
 *
 * Shape: a 1-sample-attack decaying sine "tock" (900 Hz … 4.2 kHz by brightness) plus a 1 ms
 * high-passed noise transient. Down = full tick, refused = dull and lower, up = a faint lift.
 * Four preallocated voices; a fifth tick steals the oldest. Allocation-free.
 */

const VOICES = 4;
/** −18 dB. */
const LEVEL = 0.126;

export class ContactTick {
  private readonly sr: number;
  private brightness = 150;
  private readonly ph = new Float64Array(VOICES);
  private readonly inc = new Float64Array(VOICES);
  private readonly amp = new Float32Array(VOICES);
  private readonly decay = new Float32Array(VOICES);
  private readonly nAmp = new Float32Array(VOICES);
  private readonly nDecay = new Float32Array(VOICES);
  private readonly panL = new Float32Array(VOICES);
  private readonly panR = new Float32Array(VOICES);
  private readonly hpx = new Float32Array(VOICES);
  private next = 0;
  private rng = 0x2323_2323;

  constructor(sampleRate: number) {
    this.sr = sampleRate;
  }

  /** Brightness byte 0..255 from the chip descriptor (or an override). */
  setBrightness(b: number): void {
    this.brightness = Number.isFinite(b) ? Math.max(0, Math.min(255, b)) : 150;
  }

  /** kind: 0 down, 1 refused (dull), 2 up. */
  trigger(strength: number, pan: number, kind: number): void {
    const v = this.next;
    this.next = (v + 1) % VOICES;
    const s = Number.isFinite(strength) ? Math.max(0.2, Math.min(1, strength)) : 0.6;
    const p = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
    const b = this.brightness / 255;
    let hz = 900 * Math.pow(4.7, b);
    let len = 0.006 + 0.006 * (1 - b);
    let lvl = LEVEL * (0.55 + 0.45 * s);
    let noise = 0.5 + 0.5 * b;
    if (kind === 1) {
      hz *= 0.45;
      len *= 1.6;
      lvl *= 0.7;
      noise *= 0.2;
    } else if (kind === 2) {
      hz *= 1.25;
      lvl *= 0.3;
      noise *= 0.4;
    }
    this.ph[v] = 0;
    this.inc[v] = hz / this.sr;
    this.amp[v] = lvl;
    this.decay[v] = Math.exp(-6.9 / (len * this.sr));
    this.nAmp[v] = lvl * noise;
    this.nDecay[v] = Math.exp(-6.9 / (0.001 * this.sr));
    const ang = ((p * 0.7 + 1) * Math.PI) / 4;
    this.panL[v] = Math.cos(ang);
    this.panR[v] = Math.sin(ang);
    this.hpx[v] = 0;
  }

  /** Add active ticks into [start, end). */
  render(l: Float32Array, r: Float32Array, start: number, end: number): void {
    for (let v = 0; v < VOICES; v++) {
      let a = this.amp[v];
      let na = this.nAmp[v];
      if (a < 1e-5 && na < 1e-5) continue;
      let ph = this.ph[v];
      const inc = this.inc[v];
      const d = this.decay[v];
      const nd = this.nDecay[v];
      const pl = this.panL[v];
      const pr = this.panR[v];
      let hx = this.hpx[v];
      let rng = this.rng;
      for (let i = start; i < end; i++) {
        rng ^= rng << 13;
        rng ^= rng >>> 17;
        rng ^= rng << 5;
        const w = rng / 2147483648;
        const hp = w - hx;
        hx = w;
        const y = Math.sin(6.283185307179586 * ph) * a + hp * 0.5 * na;
        ph += inc;
        if (ph >= 1) ph -= 1;
        a *= d;
        na *= nd;
        l[i] += y * pl;
        r[i] += y * pr;
      }
      this.rng = rng;
      this.ph[v] = ph;
      this.amp[v] = a;
      this.nAmp[v] = na;
      this.hpx[v] = hx;
    }
  }

  reset(): void {
    this.amp.fill(0);
    this.nAmp.fill(0);
  }
}
