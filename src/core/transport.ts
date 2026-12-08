/**
 * The musical clock, derived from the audio sample counter (rule 3: audio is the master clock).
 * Lives in the Sim Worker (and in offline renders). Converts sample time ↔ beats, finds grid points.
 *
 * Beat 0 is the downbeat of bar 1 (set at the first touch). Tempo changes happen on bar lines,
 * so the map is piecewise: one active segment, plus an optional pending change.
 */
export class Transport {
  readonly sampleRate: number;
  beatsPerBar = 4;
  /** Grid divisions per beat (4 = 1/16 notes). */
  gridPerBeat = 4;
  /** Swing as a percentage: 50 straight, 66 triplet feel. */
  swing = 50;

  private segSample = 0;
  private segBeat = 0;
  private _bpm = 120;
  private pending: { bpm: number; atBeat: number } | null = null;

  constructor(sampleRate: number, bpm = 120) {
    this.sampleRate = sampleRate;
    this._bpm = bpm;
  }

  get bpm(): number {
    return this._bpm;
  }

  get samplesPerBeat(): number {
    return (this.sampleRate * 60) / this._bpm;
  }

  get samplesPerBar(): number {
    return this.samplesPerBeat * this.beatsPerBar;
  }

  /** Restart the clock so that `sample` is the downbeat of bar 1 (beat 0). */
  start(sample: number, bpm = this._bpm): void {
    this.segSample = sample;
    this.segBeat = 0;
    this._bpm = bpm;
    this.pending = null;
  }

  /** Re-anchor so that `sample` lands at `beat` (used when resuming on a downbeat). */
  anchor(sample: number, beat: number): void {
    this.segSample = sample;
    this.segBeat = beat;
  }

  /** Immediately change tempo, keeping beat continuity at `sample`. */
  setTempoNow(bpm: number, sample: number): void {
    const b = this.beatAt(sample);
    this.segSample = sample;
    this.segBeat = b;
    this._bpm = bpm;
  }

  /** Change tempo on the next bar line after `sample`. */
  setTempoAtNextBar(bpm: number, sample: number): void {
    if (bpm === this._bpm && !this.pending) return;
    const b = this.beatAt(sample);
    const atBeat = Math.ceil(b / this.beatsPerBar - 1e-9) * this.beatsPerBar;
    this.pending = { bpm, atBeat: atBeat <= b ? atBeat + this.beatsPerBar : atBeat };
  }

  /** Apply a pending tempo change if its bar has been reached. Call once per sim step. */
  update(sample: number): void {
    if (this.pending && this.beatAt(sample) >= this.pending.atBeat) {
      const s = this.sampleAtBeat(this.pending.atBeat);
      this.segSample = s;
      this.segBeat = this.pending.atBeat;
      this._bpm = this.pending.bpm;
      this.pending = null;
    }
  }

  /** Absolute beat (float) at a sample time. */
  beatAt(sample: number): number {
    return this.segBeat + (sample - this.segSample) / this.samplesPerBeat;
  }

  /** Sample time of an absolute beat. */
  sampleAtBeat(beat: number): number {
    return this.segSample + (beat - this.segBeat) * this.samplesPerBeat;
  }

  barAt(sample: number): number {
    return Math.floor(this.beatAt(sample) / this.beatsPerBar);
  }

  /** Beat position of the grid step `n` (n counts grid steps from beat 0), with swing applied. */
  gridBeat(n: number): number {
    const step = 1 / this.gridPerBeat;
    let b = n * step;
    // Swing shifts every second 16th later: within each pair, the odd step sits at swing% of the pair.
    if (this.swing !== 50 && (n & 1) === 1) b += (2 * step) * (this.swing / 100) - step;
    return b;
  }

  /** The next grid point at or after `sample` (as a sample time). */
  nextGrid(sample: number): number {
    const beat = this.beatAt(sample);
    const step = 1 / this.gridPerBeat;
    let n = Math.floor(beat / step) - 1;
    for (let i = 0; i < 4; i++, n++) {
      const gb = this.gridBeat(n);
      if (gb >= beat - 1e-9) return this.sampleAtBeat(gb);
    }
    return this.sampleAtBeat(this.gridBeat(n));
  }

  /** The most recent grid point at or before `sample`. */
  prevGrid(sample: number): number {
    const beat = this.beatAt(sample);
    const step = 1 / this.gridPerBeat;
    let n = Math.floor(beat / step) + 1;
    for (let i = 0; i < 4; i++, n--) {
      const gb = this.gridBeat(n);
      if (gb <= beat + 1e-9) return this.sampleAtBeat(gb);
    }
    return this.sampleAtBeat(this.gridBeat(n));
  }

  /** The next downbeat (bar line) strictly after `sample`, unless `sample` is on one and `inclusive`. */
  nextDownbeat(sample: number, inclusive = false): number {
    const beat = this.beatAt(sample);
    const bar = beat / this.beatsPerBar;
    let nb = Math.ceil(bar - 1e-9);
    if (!inclusive && Math.abs(nb - bar) < 1e-9) nb += 1;
    return this.sampleAtBeat(nb * this.beatsPerBar);
  }

  /** The next beat line strictly after `sample`. */
  nextBeat(sample: number): number {
    const beat = this.beatAt(sample);
    let nb = Math.ceil(beat - 1e-9);
    if (Math.abs(nb - beat) < 1e-9) nb += 1;
    return this.sampleAtBeat(nb);
  }
}
