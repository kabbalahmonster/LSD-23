/**
 * Sim Worker entry (20 §2): the Audible World thread. Builds Working Memory from the ROM installers,
 * then steps SimCore until simTime ≥ audio frame + lookahead (30 ms). Idle until audio runs; time
 * stops when audio stops. Never steps past what audio needs.
 *
 * ── Messages IN (main → worker) ──
 *   { type: 'init', channels: ChannelInits, sampleRate: number, settings?: SimSettings }
 *   { type: 'resize', cssW: number, cssH: number }          screen size in CSS px (or { w, h } in su)
 *   { type: 'suspend' } | { type: 'resume' }                 tab hidden / shown (20 §4)
 *   { type: 'restore', matter: CartridgeObject[], shape }    load persistent matter (reflowed)
 *   { type: 'restoreState', state: CartridgeState }          non-matter Cartridge state; send BEFORE the first
 *        touch (right after 'ready', or as init settings.state). CartridgeState (sim-core.ts) =
 *        { dimension: { slot }, macros: { leash, crunch, heat, threshold, strangeness },
 *          laws: { gravity, gravityStrength, edges, reflections, viscosity, elasticity, time, interference },
 *          levels: number[10], mutes: number[10], key: { root, scale }, tempo: { bpm, swing } }
 *        i.e. the same fields of a validated Cartridge. The Dimension loads at once, then the
 *        Cartridge's laws and macros are written over its defaults (legitimate WM writes).
 *   { type: 'cleanImage' }                                   → replies { type: 'cleanImage', bytes } (X-Ray's memory map)
 *   { type: 'save' }                                         → replies { type: 'saved', matter, shape, state }
 *        `state` is a CartridgeState read from the Clean Image and Governor (never damage).
 *   { type: 'capture', bars?: number }                       → replies { type: 'captured', records: Float64Array[] }
 *   Fallback only (channels.shared === false):
 *   { type: 'intents', data: Float64Array }                  Intent records (16 f64 each) for the intent ring
 *   { type: 'report', data: Float64Array }                   latest Chip Report frame (reportSim)
 *   { type: 'clock', frame: number, running: 0 | 1 }         audio frame counter + running flag
 *   { type: 'camera', data: Float64Array }                   latest CAM record (camSim; src/core/camera.ts)
 *
 * The camera (26, N1) arrives on channels.camSim (a CAM record, Main → Sim). Socket requests pass through
 * CameraRequests (src/governor/camera-requests.ts): Strikes and Sustains are panned and faded relative to the
 * camera; held voices follow it when it moves. Closed field at Home: an exact identity.
 *
 * ── Messages OUT (worker → main) ──
 *   { type: 'memory', init: MemoryInit }                     once, right after init (put it in ChannelInits.memory)
 *   { type: 'ready' }
 *   { type: 'saved', matter, shape, state } | { type: 'captured', records }
 *   { type: 'error', message: string }
 *   Fallback only:
 *   { type: 'out', notes?, eventsRender?, eventsMain?, snapRender?, snapMain? }   Float64Arrays (transferred);
 *        ring payloads go to `SpscRing.ingest`, snapshot frames to `TripleBuffer.ingest` on the reader side.
 *   { type: 'memorySync', bytes: Uint8Array }                full Working Memory copy every 15 steps (≈ 4 Hz)
 */
import { fromInits, type ChannelInits } from '../app/channels';
import '../app/chips';
import { ROM_INSTALLERS } from '../app/rom';
import { WorkingMemory } from '../memory/working-memory';
import { RingRequestWriter, RingFlashWriter } from '../core/writers';
import { CK } from '../core/protocol';
import { LOOKAHEAD_S } from '../core/units';
import type { CartridgeObject } from '../storage/cartridge';
import { Governor } from '../governor/governor';
import { CameraRequests } from '../governor/camera-requests';
import { readCamera } from '../core/camera';
import { SimCore, type CartridgeState } from './sim-core';

export interface SimSettings {
  firstVisit?: boolean;
  seed?: number;
  /** Screen in CSS px (preferred) … */
  cssW?: number;
  cssH?: number;
  /** … or in su. */
  w?: number;
  h?: number;
  bpm?: number;
  reducedMotion?: boolean;
  videoChip?: number;
  restore?: { matter: CartridgeObject[]; shape: number } | null;
  /** Field tiles from a Cartridge saved with an open field (26, N1); applied before the restore. */
  tiles?: number;
  /** First-visit Saucer persistence (12): already passed, and total seconds played so far. */
  firstSaucerDone?: boolean;
  playedS?: number;
  /** Non-matter Cartridge state, applied right after construction (before any touch). */
  state?: CartridgeState | null;
}

type InMsg =
  | { type: 'init'; channels: ChannelInits; sampleRate: number; settings?: SimSettings }
  | { type: 'resize'; cssW?: number; cssH?: number; w?: number; h?: number }
  | { type: 'suspend' }
  | { type: 'resume' }
  | { type: 'restore'; matter: CartridgeObject[]; shape: number }
  | { type: 'restoreState'; state: CartridgeState }
  | { type: 'save' }
  | { type: 'cleanImage' }
  | { type: 'capture'; bars?: number }
  | { type: 'intents'; data: Float64Array }
  | { type: 'report'; data: Float64Array }
  | { type: 'clock'; frame: number; running: number }
  | { type: 'camera'; data: Float64Array };

interface WorkerScope {
  postMessage(m: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<InMsg>) => void) | null;
}

const MAX_STEPS_PER_WAKE = 32;
const LOOP_MS = 4;
const SYNC_EVERY = 15;

export function startSimWorker(ctx: WorkerScope): void {
  let core: SimCore | null = null;
  let ch: ReturnType<typeof fromInits> | null = null;
  let wm: WorkingMemory | null = null;
  let sr = 48000;
  let hostSuspended = false;
  let audioWasRunning = false;
  let clockSeeded = false;
  let steps = 0;
  let reqs: CameraRequests | null = null;

  /** Take the latest camera (allocation-free); held voices follow it if it moved. */
  function readCam(): void {
    if (!ch || !reqs || !core) return;
    const f = ch.camSim.read();
    if (!ch.camSim.fresh) return;
    readCamera(f, 0, reqs.cam);
    if (reqs.moved) reqs.refresh(core.simTime);
  }

  const post = (m: unknown, t?: Transferable[]) => ctx.postMessage(m, t);

  function flushFallback(): void {
    if (!ch || ch.shared || !core) return;
    const out: Record<string, unknown> = { type: 'out' };
    const transfer: Transferable[] = [];
    const add = (k: string, v: Float64Array | null) => {
      if (!v) return;
      out[k] = v;
      transfer.push(v.buffer as ArrayBuffer);
    };
    add('notes', ch.notes.drainOutgoing());
    add('eventsRender', ch.eventsRender.drainOutgoing());
    add('eventsMain', ch.eventsMain.drainOutgoing());
    add('snapRender', ch.snapRender.drainOutgoing());
    add('snapMain', ch.snapMain.drainOutgoing());
    if (transfer.length) post(out, transfer);
    if (wm && steps % SYNC_EVERY === 0) {
      const bytes = wm.mem.slice();
      post({ type: 'memorySync', bytes }, [bytes.buffer]);
    }
  }

  function loop(): void {
    setTimeout(loop, LOOP_MS);
    if (!core || !ch) return;
    const frame = ch.clock.load(CK.frame) >>> 0;
    const running = ch.clock.load(CK.running) !== 0;
    if (!running) {
      // Audio suspended (or not started): time stops, and so does physics.
      if (audioWasRunning && !core.suspended) core.suspend();
      audioWasRunning = false;
      return;
    }
    if (!clockSeeded) {
      core.simTime = frame;
      clockSeeded = true;
    }
    if (!audioWasRunning && core.suspended && !hostSuspended) core.resume(frame);
    audioWasRunning = true;
    if (core.suspended) return;
    const target = frame + LOOKAHEAD_S * sr;
    // Far behind (a stall): skip ahead rather than simulate the gap.
    if (target - core.simTime > 0.5 * sr) core.simTime = target - core.stepSamples;
    readCam();
    for (let n = 0; n < MAX_STEPS_PER_WAKE && core.simTime < target; n++) {
      core.step();
      steps++;
    }
    flushFallback();
  }

  ctx.onmessage = (e: MessageEvent<InMsg>) => {
    const m = e.data;
    try {
      switch (m.type) {
        case 'init': {
          sr = m.sampleRate;
          ch = fromInits(m.channels);
          wm = WorkingMemory.create(ROM_INSTALLERS, ch.shared, m.settings?.seed ?? 23);
          post({ type: 'memory', init: wm.toInit() });
          const s = m.settings ?? {};
          const memory = wm;
          // The listener is the camera: requests are placed after the Governor (body positions from the World).
          reqs = new CameraRequests(new RingRequestWriter(ch.notes), (id) => core?.world.get(id));
          core = new SimCore({
            sampleRate: sr,
            wm: memory,
            requests: reqs,
            flash: new RingFlashWriter([ch.eventsRender, ch.eventsMain]),
            intents: ch.intents,
            snapshots: [ch.snapRender, ch.snapMain],
            report: ch.reportSim,
            governor: (o) => new Governor(o),
            seed: s.seed ?? 23,
            w: s.w,
            h: s.h,
            firstVisit: s.firstVisit ?? true,
            heartbeatIfEmpty: true,
            bpm: s.bpm,
            restore: s.restore ?? null,
            tiles: s.tiles,
            videoChip: s.videoChip,
            firstSaucerDone: s.firstSaucerDone,
            playedS: s.playedS,
          });
          if (s.cssW && s.cssH) core.setScreenPx(s.cssW, s.cssH);
          if (s.reducedMotion) core.world.reducedMotion = true;
          if (s.state) core.restoreState(s.state);
          post({ type: 'ready' });
          setTimeout(loop, LOOP_MS);
          break;
        }
        case 'resize':
          if (!core) break;
          if (m.cssW && m.cssH) core.setScreenPx(m.cssW, m.cssH);
          else if (m.w && m.h) core.setScreen(m.w, m.h);
          break;
        case 'suspend':
          hostSuspended = true;
          core?.suspend();
          break;
        case 'resume':
          hostSuspended = false;
          if (core && ch) core.resume(ch.clock.load(CK.frame) >>> 0);
          break;
        case 'restore':
          core?.fromCartridgeMatter(m.matter, m.shape);
          break;
        case 'cleanImage':
          if (core?.wm.clean) {
            const bytes = core.wm.clean.slice();
            post({ type: 'cleanImage', bytes }, [bytes.buffer]);
          }
          break;
        case 'restoreState':
          core?.restoreState(m.state);
          break;
        case 'save':
          if (core) post({ type: 'saved', ...core.toCartridgeMatter(), state: core.saveState() });
          break;
        case 'capture': {
          if (!core) break;
          const bars = Math.max(1, Math.min(16, m.bars ?? 4));
          const from = core.simTime - bars * core.transport.samplesPerBar;
          post({ type: 'captured', records: core.capture.since(from) });
          break;
        }
        case 'intents':
          ch?.intents.ingest(m.data);
          break;
        case 'report':
          ch?.reportSim.ingest(m.data);
          break;
        case 'camera':
          if (ch && !ch.shared) ch.camSim.ingest(m.data);
          break;
        case 'clock':
          if (ch && !ch.shared) {
            ch.clock.store(CK.frame, m.frame | 0);
            ch.clock.store(CK.running, m.running ? 1 : 0);
          }
          break;
      }
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };
}

// Auto-start when loaded as a worker module.
const g = globalThis as unknown as { WorkerGlobalScope?: unknown; postMessage?: unknown };
if (typeof g.WorkerGlobalScope !== 'undefined' && typeof g.postMessage === 'function') startSimWorker(globalThis as unknown as WorkerScope);
