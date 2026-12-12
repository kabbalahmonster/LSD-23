/**
 * The full channel bundle (20-system-spec.md §2 "Channels"). Created once on the main thread;
 * each thread rebuilds its ends from `ChannelInits` (structured-cloneable).
 *
 * Triple buffers have exactly one reader, so multi-reader channels get one buffer per reader.
 */
import { SpscRing, TripleBuffer, SharedBlock, hasSharedMemory, type RingInit, type TripleInit, type BlockInit } from '../core/channels';
import { INTENT_SLOT, REQ_SLOT, TOUCH_SLOT, TOUCH_STATE_SIZE, EVT_SLOT, SNAP_SIZE, REPORT_SIZE, CLOCK_I32, CLOCK_F64 } from '../core/protocol';
import type { MemoryInit } from '../memory/working-memory';
import { CAM_SIZE } from '../core/camera';

export interface ChannelInits {
  shared: boolean;
  /** Main → Sim: Intents. */
  intents: RingInit;
  /** Main → Audio: Contact Ticks. */
  touch: RingInit;
  /** Main → Render: finger positions. */
  touchState: TripleInit;
  /** Sim → Audio: socket requests. */
  notes: RingInit;
  /** Sim → Render: flashes and world events. */
  eventsRender: RingInit;
  /** Sim → Main: events for haptics, UI. */
  eventsMain: RingInit;
  /** Sim → Render / Sim → Main: world snapshot. */
  snapRender: TripleInit;
  snapMain: TripleInit;
  /** Audio → Sim / Main / Render: Chip Report. */
  reportSim: TripleInit;
  reportMain: TripleInit;
  reportRender: TripleInit;
  /** Audio clock + audible-time sync. */
  clock: BlockInit;
  /** Main → Render / Main → Sim: the camera (CAM record, src/core/camera.ts; 26, N1). Additive, Session 8. */
  camRender?: TripleInit;
  camSim?: TripleInit;
  /** Working Memory (filled by the Sim Worker, which owns the ROM and Clean Image). Absent until the Sim creates it. */
  memory?: MemoryInit;
}

export interface Channels {
  shared: boolean;
  intents: SpscRing;
  touch: SpscRing;
  touchState: TripleBuffer;
  notes: SpscRing;
  eventsRender: SpscRing;
  eventsMain: SpscRing;
  snapRender: TripleBuffer;
  snapMain: TripleBuffer;
  reportSim: TripleBuffer;
  reportMain: TripleBuffer;
  reportRender: TripleBuffer;
  clock: SharedBlock;
  camRender: TripleBuffer;
  camSim: TripleBuffer;
}

export function createChannels(shared = hasSharedMemory()): Channels {
  return {
    shared,
    intents: new SpscRing(1024, INTENT_SLOT, shared),
    touch: new SpscRing(64, TOUCH_SLOT, shared),
    touchState: new TripleBuffer(TOUCH_STATE_SIZE, shared),
    notes: new SpscRing(4096, REQ_SLOT, shared),
    eventsRender: new SpscRing(1024, EVT_SLOT, shared),
    eventsMain: new SpscRing(512, EVT_SLOT, shared),
    snapRender: new TripleBuffer(SNAP_SIZE, shared),
    snapMain: new TripleBuffer(SNAP_SIZE, shared),
    reportSim: new TripleBuffer(REPORT_SIZE, shared),
    reportMain: new TripleBuffer(REPORT_SIZE, shared),
    reportRender: new TripleBuffer(REPORT_SIZE, shared),
    clock: new SharedBlock(CLOCK_I32, CLOCK_F64, shared),
    camRender: new TripleBuffer(CAM_SIZE, shared),
    camSim: new TripleBuffer(CAM_SIZE, shared),
  };
}

export function toInits(c: Channels): ChannelInits {
  return {
    shared: c.shared,
    intents: c.intents.toInit(),
    touch: c.touch.toInit(),
    touchState: c.touchState.toInit(),
    notes: c.notes.toInit(),
    eventsRender: c.eventsRender.toInit(),
    eventsMain: c.eventsMain.toInit(),
    snapRender: c.snapRender.toInit(),
    snapMain: c.snapMain.toInit(),
    reportSim: c.reportSim.toInit(),
    reportMain: c.reportMain.toInit(),
    reportRender: c.reportRender.toInit(),
    clock: c.clock.toInit(),
    camRender: c.camRender.toInit(),
    camSim: c.camSim.toInit(),
  };
}

export function fromInits(i: ChannelInits): Channels {
  return {
    shared: i.shared,
    intents: SpscRing.from(i.intents),
    touch: SpscRing.from(i.touch),
    touchState: TripleBuffer.from(i.touchState),
    notes: SpscRing.from(i.notes),
    eventsRender: SpscRing.from(i.eventsRender),
    eventsMain: SpscRing.from(i.eventsMain),
    snapRender: TripleBuffer.from(i.snapRender),
    snapMain: TripleBuffer.from(i.snapMain),
    reportSim: TripleBuffer.from(i.reportSim),
    reportMain: TripleBuffer.from(i.reportMain),
    reportRender: TripleBuffer.from(i.reportRender),
    clock: SharedBlock.from(i.clock),
    // Older inits (labs, tests) have no camera: a local buffer that always reads Home.
    camRender: i.camRender ? TripleBuffer.from(i.camRender) : new TripleBuffer(CAM_SIZE, false),
    camSim: i.camSim ? TripleBuffer.from(i.camSim) : new TripleBuffer(CAM_SIZE, false),
  };
}
