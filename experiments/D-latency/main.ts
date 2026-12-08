/**
 * Lab D (checkpoint H2, finger drum). Pointer-down → instant visual + Contact Tick + chip strike.
 *
 * Runs the real product audio path: `createAudioEngine` (src/audio/host.ts) with the 'lsd-socket'
 * worklet, Working Memory built from the product ROM (Halcyon), the Touch ring for the Contact
 * Tick and the Note ring for Socket requests. The lab stands in for the Sim: it writes claim +
 * strike requests itself (immediate, or on the next 16th when "quantized" is on). Without
 * cross-origin isolation the engine's postMessage fallback carries the same records.
 */
import { createChannels } from '../../src/app/channels';
import { ROM_INSTALLERS } from '../../src/app/rom';
import { createAudioEngine, type AudioEngine } from '../../src/audio/host';
import { WorkingMemory } from '../../src/memory/working-memory';
import { RingRequestWriter } from '../../src/core/writers';
import { CK, TF } from '../../src/core/protocol';
import { Role, Tier } from '../../src/core/types';
import { createHaptics } from '../../src/input/haptics';
import { contactStrength } from '../../src/input/recognizer';

const BPM = 120;
const GRACE_S = 0.03;
const channels = createChannels();
const shared = channels.shared;
const notes = new RingRequestWriter(channels.notes);
const haptics = createHaptics();
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const pad = $<HTMLDivElement>('pad');
const canvas = pad.querySelector('canvas')!;
const g = canvas.getContext('2d')!;
const readout = $<HTMLDivElement>('readout');
const opt = { quant: $<HTMLInputElement>('quant'), tick: $<HTMLInputElement>('tick'), haptic: $<HTMLInputElement>('haptic'), metro: $<HTMLInputElement>('metro') };

let engine: AudioEngine | null = null;
let booting = false;
let fault = '';
const lags: number[] = [];
const rings: { x: number; y: number; t: number; hue: string }[] = [];
let voiceId = 1;

async function boot(): Promise<void> {
  if (engine || booting) return;
  booting = true;
  try {
    const wm = WorkingMemory.create(ROM_INSTALLERS, shared);
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    // Create (and resume) the context inside the gesture, before the async worklet load.
    const context = AC ? new AC({ latencyHint: 'interactive' }) : undefined;
    void context?.resume();
    engine = await createAudioEngine(channels, wm.toInit(), { context, volume: 0.8 });
    await engine.resume();
  } catch (e) {
    fault = (e as Error).message || 'FAULT 0x05: NO AUDIO BUS';
  }
  booting = false;
}

/** Contact Tick on the Touch ring (the socket plays it on the next quantum). */
function tick(strength: number, pan: number): void {
  const o = channels.touch.beginWrite();
  if (o < 0) return;
  const d = channels.touch.data;
  d[o + TF.strength] = strength;
  d[o + TF.pan] = pan;
  d[o + TF.kind] = 0;
  d[o + TF.reserved] = 0;
  channels.touch.commitWrite();
  engine?.flush();
}

/** Strike a one-shot voice: now (time 0 = late = immediately) or on the next 16th. */
function strike(role: number, pitchHz: number, strength: number, pan: number, quantize: boolean): void {
  if (!engine) return;
  const sr = engine.sampleRate;
  let at = 0;
  if (quantize) {
    const now = channels.clock.load(CK.frame) >>> 0;
    const grid = (sr * 60) / BPM / 4;
    const prev = Math.floor(now / grid) * grid;
    at = now - prev <= GRACE_S * sr ? 0 : Math.round(prev + grid);
  }
  const id = voiceId++;
  notes.claim(at, id, Tier.Full, 1, role as Role, false, false);
  notes.strike(at, id, role as Role, pitchHz, strength, pan, false);
  notes.release((at || channels.clock.load(CK.frame) >>> 0) + Math.round(sr * 0.7), id);
  engine.flush();
}

// Metronome: a quiet hat on every beat, scheduled a little ahead from the audio clock.
let nextBeat = -1;
setInterval(() => {
  if (!engine || !opt.metro.checked || engine.context.state !== 'running') {
    nextBeat = -1;
    return;
  }
  const sr = engine.sampleRate;
  const spb = (sr * 60) / BPM;
  const now = channels.clock.load(CK.frame) >>> 0;
  if (nextBeat < now) nextBeat = Math.ceil(now / spb) * spb;
  while (nextBeat < now + sr * 0.2) {
    const id = voiceId++;
    const t = Math.round(nextBeat);
    notes.claim(t, id, Tier.Thin, 0, Role.Hat, false, false);
    notes.strike(t, id, Role.Hat, 6000, 0.35, 0, false);
    notes.release(t + Math.round(sr * 0.2), id);
    nextBeat += spb;
  }
  engine.flush();
}, 50);

pad.addEventListener(
  'pointerdown',
  (e) => {
    e.preventDefault();
    const lag = performance.now() - e.timeStamp;
    // Instant visual first (paints on the very next frame), then sound and haptics.
    pad.classList.add('lit');
    setTimeout(() => pad.classList.remove('lit'), 50);
    const r = pad.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const pan = Math.max(-1, Math.min(1, (x / r.width) * 2 - 1)) * 0.6;
    const strength = contactStrength(e.pressure, 0.9);
    const kind = x < r.width / 2 ? 0 : 1;
    rings.push({ x, y, t: performance.now(), hue: kind === 0 ? '255,122,42' : '63,242,255' });
    if (opt.tick.checked) tick(strength, pan);
    if (kind === 0) strike(Role.Kick, 55, strength, pan, opt.quant.checked);
    else strike(Role.Snare, 196, strength, pan, opt.quant.checked);
    if (opt.haptic.checked) haptics.play('kick');
    lags.push(lag);
    if (lags.length > 30) lags.shift();
    if (!engine) void boot();
    else if (engine.context.state !== 'running') void engine.resume();
  },
  { passive: false },
);
pad.addEventListener('pointerup', () => void engine?.resume().catch(() => undefined));
for (const ev of ['contextmenu', 'touchstart', 'dblclick', 'gesturestart']) pad.addEventListener(ev, (e) => e.preventDefault(), { passive: false });

function frame(): void {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(130,170,255,0.12)';
  g.fillRect(w / 2, 0, 1, h);
  const now = performance.now();
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    const age = (now - r.t) / 600;
    if (age >= 1) {
      rings.splice(i, 1);
      continue;
    }
    g.strokeStyle = `rgba(${r.hue},${(1 - age).toFixed(3)})`;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(r.x, r.y, 18 + age * 160, 0, Math.PI * 2);
    g.stroke();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

setInterval(() => {
  const avg = lags.length ? lags.reduce((a, b) => a + b, 0) / lags.length : 0;
  const c = engine?.context as (AudioContext & { outputLatency?: number }) | undefined;
  readout.textContent = fault
    ? fault
    : c
      ? `audio ${c.state} · ${c.sampleRate} Hz · baseLatency ${(c.baseLatency * 1000).toFixed(1)} ms · outputLatency ${c.outputLatency !== undefined ? (c.outputLatency * 1000).toFixed(1) + ' ms' : 'n/a'}\n` +
        `real socket + Halcyon · transport ${shared ? 'shared ring (SAB)' : 'postMessage'} · event→handler ${avg.toFixed(1)} ms avg (${lags.length} taps) · haptics ${haptics.available ? 'yes' : 'not on this device'}`
      : booting
        ? 'Loading the chip…'
        : 'Touch the pad to start audio.';
}, 500);

// Read-only test hook (headless checks).
(globalThis as { __labd?: unknown }).__labd = { channels, get engine() { return engine; }, get fault() { return fault; } };
