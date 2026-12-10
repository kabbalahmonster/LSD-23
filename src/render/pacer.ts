/**
 * GPU back-pressure. WebGL commands queue up in the browser's GPU process and nothing stops rAF from
 * submitting faster than the GPU drains them. On a very slow GPU the queue grows without bound: the
 * compositor and every synchronous call into the GPU process (from the page's main thread too) wait
 * behind it, so input and panels starve (rule 2). Measured under SwiftShader: rAF submitted 54 frames/s
 * against ~3 frames/s of GPU throughput.
 *
 * One fence per drawn frame. A frame only starts when few enough earlier frames are still in flight.
 * Allocation is one small sync object per frame; a healthy GPU never skips.
 */
export const PACER_WATCHDOG_S = 4;

/**
 * A backlog only counts once the oldest frame still in flight is this old (s). Counting frames alone
 * skipped frames on healthy phones: on a 90 or 120 Hz screen, a fence whose status comes back through
 * the browser two or three ticks late is three frames in flight at only 25 to 35 ms. Every skip then
 * read as a missed frame to adaptive quality, which stepped the resolution down and never climbed back.
 * A genuinely slow GPU (SwiftShader: 300 ms a frame) is still held.
 */
export const PACER_BACKLOG_S = 0.075;

/**
 * Frames allowed in flight. A fence reads as signalled a tick or two late even on an idle GPU (the status
 * comes back through the browser), so a healthy GPU needs three to never skip. A slow one gets fewer,
 * which keeps the touch-to-light delay short.
 */
export function maxInFlight(fenceMs: number): number {
  return fenceMs > 150 ? 1 : fenceMs > 66 ? 2 : 3;
}

/** The little of WebGL2 the pacer needs (a fake in tests). */
export interface FenceGl {
  fenceSync(condition: number, flags: number): WebGLSync | null;
  getSyncParameter(sync: WebGLSync, pname: number): unknown;
  deleteSync(sync: WebGLSync | null): void;
  flush(): void;
  readonly SYNC_GPU_COMMANDS_COMPLETE: number;
  readonly SYNC_STATUS: number;
  readonly SIGNALED: number;
}

export class GpuPacer {
  private fences: { sync: WebGLSync; at: number }[] = [];
  private everSignaled = false;
  /** Fence latency (ms, smoothed), quantised to rAF ticks. */
  fenceMs = 0;
  /** Off when fences turn out not to work on this driver. */
  disabled = false;
  private restUntil = -Infinity;

  /** True when the GPU is behind and this frame should not be drawn. `now` in seconds. */
  behind(gl: FenceGl, now: number): boolean {
    if (this.disabled) return false;
    while (this.fences.length > 0) {
      const f = this.fences[0];
      if (gl.getSyncParameter(f.sync, gl.SYNC_STATUS) === gl.SIGNALED) {
        this.everSignaled = true;
        const ms = (now - f.at) * 1000;
        this.fenceMs += (ms - this.fenceMs) * (this.fenceMs === 0 ? 1 : 0.25);
        // Very slow GPU: leave it (and on software GL, the CPU) some idle time between frames.
        if (this.fenceMs > 150) this.restUntil = now + (this.fenceMs / 1000) * REST_FRACTION;
        gl.deleteSync(f.sync);
        this.fences.shift();
      } else if (now - f.at > PACER_WATCHDOG_S) {
        // Never let a stuck fence freeze the picture; a driver that never signals loses the pacer.
        gl.deleteSync(f.sync);
        this.fences.shift();
        if (!this.everSignaled) {
          this.disabled = true;
          this.reset(gl);
          return false;
        }
      } else break;
    }
    if (now < this.restUntil) return true;
    if (this.fences.length < maxInFlight(this.fenceMs)) return false;
    return now - this.fences[0].at >= PACER_BACKLOG_S;
  }

  /** Call after the frame's last GL command. */
  mark(gl: FenceGl, now: number): void {
    if (this.disabled) return;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (sync) this.fences.push({ sync, at: now });
    else this.disabled = true;
  }

  reset(gl: FenceGl | null): void {
    if (gl) for (const f of this.fences) gl.deleteSync(f.sync);
    this.fences = [];
    this.fenceMs = 0;
    this.restUntil = -Infinity;
  }

  /** The context is gone: its sync objects are too. */
  lost(): void {
    this.reset(null);
  }
}

/** Idle time after each frame on a very slow GPU, as a fraction of that frame's GPU time. */
export const REST_FRACTION = 0.5;
