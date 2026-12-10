/**
 * Adaptive quality (20-system-spec.md §5, normative).
 *
 * | Level | Trigger            | Change                                             |
 * | 0     | start (capable)    | native resolution (DPR capped at 2)                |
 * | 1     | avg > 18 ms        | render at 75%                                      |
 * | 2     | again              | fluid grid halved; particles halved                |
 * | 3     | again              | render at 50%; bloom simplified                    |
 * | 4     | again              | lowest fluid grid; decorative particles off        |
 *
 * Average frame time over 2 s. 10 s between changes (except very slow frames, see `slowMs`). Back up
 * after 60 s under 12 ms.
 * Never touches sound or physics: this module only produces render settings.
 */

export const QUALITY_LEVELS = 5;

/**
 * The fewest canvas pixels per CSS pixel any level may render at. `renderScale` is a fraction of the
 * DPR-capped native size, so on a phone (DPR 2–3) 50% is still a canvas pixel or more per CSS pixel,
 * but on a desktop at DPR 1 it halved the picture: soft, and everything drawn in canvas pixels looked
 * zoomed in (Session 6, the owner's low-spec desktop). The ladder still sheds the fluid, bloom,
 * particles and solver iterations on a weak device; only the resolution has a floor.
 */
export const MIN_CSS_DENSITY = 0.75;

/** The scale actually applied to the DPR-capped size: the level's renderScale, floored at MIN_CSS_DENSITY canvas px per CSS px. */
export function effectiveScale(renderScale: number, dpr: number): number {
  const d = Math.max(1e-3, Math.min(2, dpr));
  return Math.min(1, Math.max(renderScale, MIN_CSS_DENSITY / d));
}

export interface QualityProfile {
  level: number;
  /** Fraction of native (DPR-capped) resolution. */
  renderScale: number;
  /** Fluid simulation grid, cells along the short side. */
  fluidShort: number;
  /** Dye (fluid colour) texture, texels along the short side (capped by the render size). */
  dyeShort: number;
  /** Pressure solver iterations. */
  pressureIters: number;
  /** Viscous diffusion iterations (only when viscosity > 0). */
  diffuseIters: number;
  /** Decorative GPU particle capacity (0 = off). */
  particles: number;
  /** Bloom: number of dual-filter levels, and the cheap 4-tap kernel. */
  bloomLevels: number;
  bloomSimple: boolean;
}

/**
 * The ladder. "Halved" is per the spec; the base numbers are tuned starting values.
 * TUNED (logged, Session 2): level 0 is the "glorious" tier for strong GPUs (only devices that measure
 * or identify as strong get there): a finer fluid and dye, 7 bloom levels and dense decorative
 * particles. Level 1 keeps the Session 1 full-quality simulation at 75% resolution, so the 0 → 1 step
 * sheds both resolution and the extra richness. Levels 2–4 are unchanged (the low-spec path).
 */
export function profileFor(level: number): QualityProfile {
  const l = Math.max(0, Math.min(4, level | 0));
  const base = { fluidShort: 160, dyeShort: 720, particles: 12288 };
  switch (l) {
    case 0:
      return { level: 0, renderScale: 1, fluidShort: 256, dyeShort: 1080, particles: 32768, pressureIters: 28, diffuseIters: 3, bloomLevels: 7, bloomSimple: false };
    case 1:
      return { level: 1, renderScale: 0.75, ...base, pressureIters: 20, diffuseIters: 2, bloomLevels: 6, bloomSimple: false };
    case 2:
      return {
        level: 2,
        renderScale: 0.75,
        fluidShort: base.fluidShort / 2,
        dyeShort: base.dyeShort / 2,
        particles: base.particles / 2,
        pressureIters: 16,
        diffuseIters: 1,
        bloomLevels: 5,
        bloomSimple: false,
      };
    case 3:
      return {
        level: 3,
        renderScale: 0.5,
        fluidShort: base.fluidShort / 2,
        dyeShort: base.dyeShort / 2,
        particles: base.particles / 2,
        pressureIters: 12,
        diffuseIters: 0,
        bloomLevels: 4,
        bloomSimple: true,
      };
    default:
      return { level: 4, renderScale: 0.5, fluidShort: 48, dyeShort: 192, particles: 0, pressureIters: 8, diffuseIters: 0, bloomLevels: 3, bloomSimple: true };
  }
}

export interface AdaptiveOptions {
  windowS: number;
  downMs: number;
  upMs: number;
  gapS: number;
  upAfterS: number;
  /**
   * TUNED (logged): if a step up has to be undone within `backoffWindowS`, the next wait to step up
   * doubles (up to 8×), so a device on the edge doesn't flip-flop every 70 s.
   */
  backoff: boolean;
  backoffWindowS: number;
  /**
   * TUNED (logged): fast climb. For `fastS` seconds after start, a full window averaging under
   * `fastUpMs` steps up at once (one level per window), so a strong GPU that the probe under-rated
   * (masked or unknown renderer string) reaches level 0 in seconds, not minutes. Needs a real GPU
   * measurement (timer query or a synchronised probe frame); the host only feeds those.
   */
  fastUpMs: number;
  fastS: number;
  /**
   * TUNED (logged): very slow frames can't wait out the 10 s gap. A full window averaging over `slowMs`
   * steps down at once (one level per window); over `crawlMs` it goes straight to the lowest level.
   * A device at seconds per frame reaches level 4 about 2 s after it starts struggling.
   */
  slowMs: number;
  crawlMs: number;
}

export const ADAPTIVE_DEFAULTS: AdaptiveOptions = {
  windowS: 2,
  downMs: 18,
  upMs: 12,
  gapS: 10,
  upAfterS: 60,
  backoff: true,
  backoffWindowS: 30,
  fastUpMs: 6.5,
  fastS: 20,
  slowMs: 50,
  crawlMs: 150,
};

/** Pure state machine. Feed it one frame time per frame with the current time in seconds. */
export class AdaptiveQuality {
  level: number;
  readonly opts: AdaptiveOptions;
  private readonly times = new Float64Array(1024);
  private readonly ms = new Float64Array(1024);
  private head = 0;
  private tail = 0;
  private sum = 0;
  private lastChange = -Infinity;
  private windowStart = NaN;
  private underSince = NaN;
  private lastUpAt = -Infinity;
  private upMul = 1;
  /** Current 2-second average (ms). */
  average = 0;
  /** Set true to stop automatic changes (lab selector). */
  locked = false;
  /** Fast-climb window end (seconds, same clock as `sample`); −∞ = off. */
  fastUntil = -Infinity;

  constructor(startLevel = 0, opts: Partial<AdaptiveOptions> = {}) {
    this.level = Math.max(0, Math.min(4, startLevel | 0));
    this.opts = { ...ADAPTIVE_DEFAULTS, ...opts };
  }

  /** Allow the fast climb for the next `fastS` seconds (called when a chip starts). */
  startFastClimb(now: number): void {
    this.fastUntil = now + this.opts.fastS;
  }

  /** Force a level (lab, or probe correction). Restarts the timers. */
  set(level: number, now: number): void {
    this.level = Math.max(0, Math.min(4, level | 0));
    this.resetWindow(now);
    this.lastChange = now;
  }

  private resetWindow(now: number): void {
    this.head = this.tail = 0;
    this.sum = 0;
    this.windowStart = now;
    this.underSince = NaN;
    this.average = 0;
  }

  /** Returns the (possibly new) level. */
  sample(frameMs: number, now: number): number {
    const o = this.opts;
    if (Number.isNaN(this.windowStart)) this.windowStart = now;
    // Push.
    const cap = this.times.length;
    this.times[this.head % cap] = now;
    this.ms[this.head % cap] = frameMs;
    this.head++;
    this.sum += frameMs;
    if (this.head - this.tail > cap) {
      this.sum -= this.ms[this.tail % cap];
      this.tail++;
    }
    // Drop samples older than the window.
    while (this.tail < this.head && this.times[this.tail % cap] < now - o.windowS) {
      this.sum -= this.ms[this.tail % cap];
      this.tail++;
    }
    const n = this.head - this.tail;
    this.average = n > 0 ? this.sum / n : 0;
    const full = now - this.windowStart >= o.windowS;
    if (!full) return this.level;

    if (this.average < o.upMs) {
      if (Number.isNaN(this.underSince)) this.underSince = now;
    } else this.underSince = NaN;

    if (this.locked) return this.level;
    if (now < this.fastUntil && this.level > 0 && this.average > 0 && this.average < o.fastUpMs) {
      this.level--;
      this.lastChange = now;
      this.resetWindow(now);
      return this.level;
    }
    if (this.level < 4 && this.average > o.slowMs) {
      this.level = this.average > o.crawlMs ? 4 : this.level + 1;
      this.lastChange = now;
      this.resetWindow(now);
      return this.level;
    }
    const canChange = now - this.lastChange >= o.gapS;
    if (!canChange) return this.level;

    if (this.average > o.downMs && this.level < 4) {
      if (o.backoff && now - this.lastUpAt < o.backoffWindowS) this.upMul = Math.min(8, this.upMul * 2);
      this.level++;
      this.lastChange = now;
      this.resetWindow(now);
      return this.level;
    }
    if (this.level > 0 && !Number.isNaN(this.underSince) && now - this.underSince >= o.upAfterS * (o.backoff ? this.upMul : 1)) {
      this.level--;
      this.lastChange = now;
      this.lastUpAt = now;
      this.resetWindow(now);
    }
    return this.level;
  }
}

export interface GpuInfo {
  renderer: string;
  vendor?: string;
  maxTextureSize?: number;
  cores?: number;
  memoryGB?: number;
  /** Device pixels of the canvas at DPR ≤ 2. */
  pixels?: number;
  floatTargets?: boolean;
}

/**
 * Starting level from what the device says about itself. Capable devices start at 0 (spec);
 * weak GPUs start lower and the adaptive loop corrects either way.
 */
export function probeStartLevel(info: GpuInfo): number {
  const r = `${info.renderer} ${info.vendor ?? ''}`.toLowerCase();
  let level: number;
  if (/swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/.test(r)) level = 4;
  else if (/nvidia|geforce|quadro|rtx|radeon(?! r[2-5])|amd|apple m\d|iris\(r\) xe|iris xe|arc/.test(r)) level = 0;
  else if (/apple|adreno.*(6[4-9]\d|7\d\d|8\d\d)|mali-g(7[1-9]|[6-9]\d\d|[7-9]\d)|immortalis|xclipse/.test(r)) level = 1;
  else if (/intel.*(uhd|iris)|adreno.*(5\d\d|6[0-3]\d)|mali-g(5\d|6\d)|powervr.*(b|d)xm/.test(r)) level = 2;
  else if (/intel|hd graphics|haswell|adreno|mali|powervr|videocore|tegra/.test(r)) level = 3;
  else level = (info.cores ?? 4) >= 8 ? 1 : 2;
  if (info.floatTargets === false) level = Math.max(level, 3);
  if ((info.memoryGB ?? 8) <= 2) level = Math.max(level, 3);
  // Big screens on mid GPUs: one step lower.
  if (level >= 1 && level < 4 && (info.pixels ?? 0) > 3_500_000) level++;
  return Math.min(4, level);
}
