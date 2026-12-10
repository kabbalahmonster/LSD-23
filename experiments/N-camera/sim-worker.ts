/**
 * Lab N0 Sim Worker: a trimmed copy of src/world/sim-worker.ts (SharedArrayBuffer transport only) running the
 * REAL SimCore + Governor over a 3 × 3 field (the world is sized in su, not from the screen). THROWAWAY.
 *
 * The one lab hack: every socket request passes through CameraRequests, which re-pans Strikes and Sustains
 * relative to the camera and applies the distance gain (26 "Sound"). The camera arrives by message.
 *
 * IN:  { type: 'init', channels, sampleRate, settings: { w, h, seed, videoChip } }
 *      { type: 'camera', x, y, zoom, visW, visH, screenW, screenH, fieldW, fieldH, fall }
 * OUT: { type: 'memory', init } | { type: 'ready' } | { type: 'error', message }
 */
import { fromInits, type ChannelInits } from '../../src/app/channels';
import '../../src/app/chips';
import { ROM_INSTALLERS } from '../../src/app/rom';
import { WorkingMemory } from '../../src/memory/working-memory';
import { RingRequestWriter, RingFlashWriter } from '../../src/core/writers';
import { CK } from '../../src/core/protocol';
import { LOOKAHEAD_S, stereoWidth } from '../../src/core/units';
import type { RequestWriter } from '../../src/core/sim-contract';
import type { Role, Tier } from '../../src/core/types';
import { Governor } from '../../src/governor/governor';
import { SimCore } from '../../src/world/sim-core';
import { cameraPan, distanceGain, outsideDistance, wrap } from './camera';

interface CamState {
  x: number;
  y: number;
  zoom: number;
  visW: number;
  visH: number;
  screenW: number;
  screenH: number;
  fieldW: number;
  fieldH: number;
  fall: number;
}

/** Socket requests, re-panned and attenuated for the camera. Everything else passes straight through. */
export class CameraRequests implements RequestWriter {
  cam: CamState | null = null;
  /** Last Sustain per voice (unattenuated), re-sent when the camera moves so held sounds follow it. */
  private held = new Map<number, [number, number, number, number]>();

  constructor(
    private inner: RequestWriter,
    private pos: (id: number) => { x: number; y: number } | undefined,
  ) {}

  /** Pan and gain for voice `id`; the Governor's world pan is the fallback for voices with no body. */
  private place(id: number, worldPan: number): [number, number] {
    const c = this.cam;
    if (!c) return [worldPan, 1];
    const b = this.pos(id);
    // No body (rare): undo the world pan (field-wide, so never clamped) to get an x; assume the camera's height.
    const wx = b ? b.x : (worldPan * c.fieldW) / (2 * stereoWidth(c.fieldW / c.fieldH));
    const wy = b ? b.y : c.y;
    const vx = wrap(wx - c.x, c.fieldW);
    const vy = wrap(wy - c.y, c.fieldH);
    return [cameraPan(vx, c.visW, c.screenW, c.screenH, c.zoom), distanceGain(outsideDistance(vx, vy, c.visW, c.visH), c.screenW, c.fall)];
  }

  claim(time: number, id: number, tier: Tier, priority: number, role: Role, keeper: boolean, visitor: boolean, socket?: number): void {
    this.inner.claim(time, id, tier, priority, role, keeper, visitor, socket);
  }
  strike(time: number, id: number, role: Role, pitchHz: number, strength: number, pan: number, echo: boolean, decayMul?: number, attackSoft?: number): void {
    const [p, g] = this.place(id, pan);
    if (g <= 0) return; // beyond earshot: still simulated, units still claimed, just silent
    this.inner.strike(time, id, role, pitchHz, strength * g, p, echo, decayMul, attackSoft);
  }
  sustain(time: number, id: number, pitchHz: number, level: number, harshness: number, pan: number, glide?: number): void {
    this.held.set(id, [pitchHz, level, harshness, glide ?? 0]);
    const [p, g] = this.place(id, pan);
    this.inner.sustain(time, id, pitchHz, level * g, harshness, p, glide);
  }
  couple(time: number, idA: number, idB: number, depth: number, durationS: number): void {
    this.inner.couple(time, idA, idB, depth, durationS);
  }
  release(time: number, id: number): void {
    this.held.delete(id);
    this.inner.release(time, id);
  }
  setLevel(time: number, roleBus: number, level: number, muted: boolean): void {
    this.inner.setLevel(time, roleBus, level, muted);
  }
  system(time: number, op: number, id: number, ...fields: number[]): void {
    this.inner.system(time, op, id, ...fields);
  }

  /** The camera moved: held voices follow (re-pan, re-gain) at `time`. */
  refresh(time: number): void {
    for (const [id, [hz, level, harsh, glide]] of this.held) {
      if (!this.pos(id)) {
        this.held.delete(id);
        continue;
      }
      const [p, g] = this.place(id, 0);
      this.inner.sustain(time, id, hz, level * g, harsh, p, glide);
    }
  }
}

const LOOP_MS = 4;
const MAX_STEPS_PER_WAKE = 32;

let core: SimCore | null = null;
let ch: ReturnType<typeof fromInits> | null = null;
let sr = 48000;
let audioWasRunning = false;
let clockSeeded = false;
let reqs: CameraRequests | null = null;
let camDirty = false;

const post = (m: unknown) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m);

function loop(): void {
  setTimeout(loop, LOOP_MS);
  if (!core || !ch) return;
  const frame = ch.clock.load(CK.frame) >>> 0;
  if (ch.clock.load(CK.running) === 0) {
    if (audioWasRunning && !core.suspended) core.suspend();
    audioWasRunning = false;
    return;
  }
  if (!clockSeeded) {
    core.simTime = frame;
    clockSeeded = true;
  }
  if (!audioWasRunning && core.suspended) core.resume(frame);
  audioWasRunning = true;
  if (core.suspended) return;
  const target = frame + LOOKAHEAD_S * sr;
  if (target - core.simTime > 0.5 * sr) core.simTime = target - core.stepSamples;
  for (let n = 0; n < MAX_STEPS_PER_WAKE && core.simTime < target; n++) core.step();
  if (camDirty && reqs) {
    camDirty = false;
    reqs.refresh(core.simTime);
  }
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data as { type: string; [k: string]: unknown };
  try {
    if (m.type === 'init') {
      sr = m.sampleRate as number;
      ch = fromInits(m.channels as ChannelInits);
      if (!ch.shared) throw new Error('lab N0 needs cross-origin isolation (SharedArrayBuffer)');
      const s = (m.settings ?? {}) as { w: number; h: number; seed?: number; videoChip?: number };
      const wm = WorkingMemory.create(ROM_INSTALLERS, ch.shared, s.seed ?? 23);
      post({ type: 'memory', init: wm.toInit() });
      reqs = new CameraRequests(new RingRequestWriter(ch.notes), (id) => core?.world.get(id));
      core = new SimCore({
        sampleRate: sr,
        wm,
        requests: reqs,
        flash: new RingFlashWriter([ch.eventsRender, ch.eventsMain]),
        intents: ch.intents,
        snapshots: [ch.snapRender, ch.snapMain],
        report: ch.reportSim,
        governor: (o) => new Governor(o),
        seed: s.seed ?? 23,
        w: s.w,
        h: s.h,
        firstVisit: false,
        heartbeatIfEmpty: false,
        videoChip: s.videoChip,
        firstSaucerDone: true,
      });
      post({ type: 'ready' });
      setTimeout(loop, LOOP_MS);
    } else if (m.type === 'camera') {
      if (reqs) reqs.cam = m as unknown as CamState;
      camDirty = true;
    } else if (m.type === 'field') {
      core?.setScreen(m.w as number, m.h as number);
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
