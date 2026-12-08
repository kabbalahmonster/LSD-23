/**
 * Lab D (checkpoint H2, finger drum). Pointer-down → instant visual + Contact Tick + chip strike.
 *
 * `src/audio/host.ts` (createAudioEngine) did not exist when this lab was written, so it carries a
 * minimal self-contained AudioWorklet: a Contact Tick plus a two-voice drum, fed by the same
 * lock-free SpscRing the product uses for the touch ring (postMessage when not cross-origin
 * isolated). Swap in createAudioEngine once the Audio module lands; the input side stays the same.
 */
import { SpscRing, hasSharedMemory } from '../../src/core/channels';
import { TOUCH_SLOT, TF } from '../../src/core/protocol';
import { createHaptics } from '../../src/input/haptics';
import { contactStrength } from '../../src/input/recognizer';

const STRIKE_SLOT = 4; // kind (0 kick, 1 snare), strength, quantize (0/1), pan

const WORKLET = /* js */ `
const TICK_SLOT = 4, STRIKE_SLOT = 4, CAP = 64;
class Ring {
  constructor(buf, slot) { this.ctl = new Int32Array(buf, 0, 4); this.d = new Float64Array(buf, 16, CAP * slot); this.slot = slot; }
  peek() { const r = Atomics.load(this.ctl, 0); return r === Atomics.load(this.ctl, 1) ? -1 : (r & (CAP - 1)) * this.slot; }
  release() { Atomics.store(this.ctl, 0, (Atomics.load(this.ctl, 0) + 1) | 0); }
}
class LabD extends AudioWorkletProcessor {
  constructor(opts) {
    super();
    const o = opts.processorOptions;
    this.shared = o.shared;
    if (o.shared) { this.touch = new Ring(o.touch, TICK_SLOT); this.strikes = new Ring(o.strike, STRIKE_SLOT); }
    this.q = new Float64Array(64 * 5); this.qn = 0; // fallback queue: type, a, b, c, d
    this.port.onmessage = (e) => { const m = e.data; if (m.metro !== undefined) { this.metro = m.metro; return; } if (this.qn < 64) { this.q.set(m, this.qn * 5); this.qn++; } };
    this.sched = new Float64Array(16 * 4); this.sn = 0; // at, kind, strength, pan
    this.click = 0; this.clickPan = 0;
    this.kEnv = 0; this.kPh = 0; this.kT = 1; this.kPan = 0;
    this.sEnv = 0; this.sT = 1; this.sPan = 0; this.hp = 0; this.lastN = 0;
    this.hat = 0; this.seed = 22222; this.metro = 0;
    this.spb = sampleRate * 60 / 120; this.grid = this.spb / 4; this.grace = 0.03 * sampleRate;
  }
  rnd() { let x = this.seed; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.seed = x; return ((x >>> 0) / 4294967296) * 2 - 1; }
  tick(strength, pan) { this.click = 0.125 * (0.5 + strength); this.clickPan = pan; }
  strike(kind, strength, quant, pan, now) {
    let at = now;
    if (quant) {
      const prev = Math.floor(now / this.grid) * this.grid;
      at = now - prev <= this.grace ? now : prev + this.grid;
    }
    if (this.sn < 16) { const o = this.sn * 4; this.sched[o] = at; this.sched[o + 1] = kind; this.sched[o + 2] = strength; this.sched[o + 3] = pan; this.sn++; }
  }
  fire(kind, strength, pan) {
    if (kind === 0) { this.kEnv = strength; this.kT = 0; this.kPan = pan; }
    else { this.sEnv = strength; this.sT = 0; this.sPan = pan; }
  }
  process(_in, outputs) {
    const out = outputs[0]; const L = out[0]; const R = out[1] || out[0]; const n = L.length; const now = currentFrame;
    if (this.shared) {
      for (let o = this.touch.peek(); o >= 0; o = this.touch.peek()) { if (this.touch.d[o + 2] === 0) this.tick(this.touch.d[o], this.touch.d[o + 1]); this.touch.release(); }
      for (let o = this.strikes.peek(); o >= 0; o = this.strikes.peek()) { const d = this.strikes.d; this.strike(d[o], d[o + 1], d[o + 2], d[o + 3], now); this.strikes.release(); }
    }
    for (let k = 0; k < this.qn; k++) { const o = k * 5; if (this.q[o] === 0) this.tick(this.q[o + 1], this.q[o + 2]); else this.strike(this.q[o + 1], this.q[o + 2], this.q[o + 3], this.q[o + 4], now); }
    this.qn = 0;
    const dt = 1 / sampleRate;
    for (let i = 0; i < n; i++) {
      const f = now + i;
      for (let s = this.sn - 1; s >= 0; s--) {
        const o = s * 4;
        if (this.sched[o] <= f) { this.fire(this.sched[o + 1], this.sched[o + 2], this.sched[o + 3]); this.sched.copyWithin(o, (this.sn - 1) * 4, this.sn * 4); this.sn--; }
      }
      if (this.metro && f % Math.round(this.spb) === 0) this.hat = 0.05;
      let l = 0, r = 0;
      if (this.click > 1e-4) { const v = this.click * (this.rnd() * 0.5 + 0.5); this.click *= 0.96; l += v * (1 - this.clickPan) * 0.5; r += v * (1 + this.clickPan) * 0.5; }
      if (this.kT < 0.6) {
        const freq = 45 + 110 * Math.exp(-this.kT / 0.03);
        this.kPh += 2 * Math.PI * freq * dt;
        const v = Math.sin(this.kPh) * this.kEnv * Math.exp(-this.kT / 0.16) * 0.8;
        this.kT += dt; l += v * (1 - this.kPan * 0.3); r += v * (1 + this.kPan * 0.3);
      }
      if (this.sT < 0.4) {
        const nz = this.rnd(); this.hp = 0.6 * (this.hp + nz - this.lastN); this.lastN = nz;
        const v = (this.hp * 0.7 * Math.exp(-this.sT / 0.07) + Math.sin(2 * Math.PI * 190 * this.sT) * 0.4 * Math.exp(-this.sT / 0.03)) * this.sEnv * 0.6;
        this.sT += dt; l += v * (1 - this.sPan * 0.4); r += v * (1 + this.sPan * 0.4);
      }
      if (this.hat > 1e-4) { const v = this.rnd() * this.hat; this.hat *= 0.996; l += v; r += v; }
      L[i] = Math.tanh(l); R[i] = Math.tanh(r);
    }
    return true;
  }
}
registerProcessor('lab-d', LabD);
`;

const shared = hasSharedMemory();
const touch = new SpscRing(64, TOUCH_SLOT, shared);
const strikes = new SpscRing(64, STRIKE_SLOT, shared);
const haptics = createHaptics();
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const pad = $<HTMLDivElement>('pad');
const canvas = pad.querySelector('canvas')!;
const g = canvas.getContext('2d')!;
const readout = $<HTMLDivElement>('readout');
const opt = { quant: $<HTMLInputElement>('quant'), tick: $<HTMLInputElement>('tick'), haptic: $<HTMLInputElement>('haptic'), metro: $<HTMLInputElement>('metro') };

let ctx: AudioContext | null = null;
let node: AudioWorkletNode | null = null;
let fault = '';
const lags: number[] = [];
const rings: { x: number; y: number; t: number; hue: string }[] = [];

async function boot(): Promise<void> {
  if (ctx) return;
  try {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    if (!ctx.audioWorklet) throw new Error('no worklet');
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    node = new AudioWorkletNode(ctx, 'lab-d', {
      outputChannelCount: [2],
      processorOptions: { shared, touch: shared ? touch.buffer : null, strike: shared ? strikes.buffer : null },
    });
    node.connect(ctx.destination);
    node.port.postMessage({ metro: opt.metro.checked ? 1 : 0 });
  } catch {
    fault = 'FAULT 0x05: NO AUDIO BUS';
  }
}

function send(ring: SpscRing, rec: number[], type: number): void {
  if (shared) {
    ring.push(rec);
    return;
  }
  node?.port.postMessage(Float64Array.from([type, ...rec.slice(0, 4)]));
}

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
    if (opt.tick.checked) {
      const rec = [0, 0, 0, 0];
      rec[TF.strength] = strength;
      rec[TF.pan] = pan;
      rec[TF.kind] = 0;
      send(touch, rec, 0);
    }
    send(strikes, [kind, strength, opt.quant.checked ? 1 : 0, pan], 1);
    if (opt.haptic.checked) haptics.play('kick');
    lags.push(lag);
    if (lags.length > 30) lags.shift();
    if (!ctx) void boot();
    else if (ctx.state !== 'running') void ctx.resume();
  },
  { passive: false },
);
pad.addEventListener('pointerup', () => void ctx?.resume());
for (const ev of ['contextmenu', 'touchstart', 'dblclick', 'gesturestart']) pad.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
opt.metro.addEventListener('change', () => node?.port.postMessage({ metro: opt.metro.checked ? 1 : 0 }));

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
  const c = ctx as (AudioContext & { outputLatency?: number }) | null;
  readout.textContent = fault
    ? fault
    : c
      ? `audio ${c.state} · ${c.sampleRate} Hz · baseLatency ${(c.baseLatency * 1000).toFixed(1)} ms · outputLatency ${c.outputLatency !== undefined ? (c.outputLatency * 1000).toFixed(1) + ' ms' : 'n/a'}\n` +
        `transport ${shared ? 'shared ring (SAB)' : 'postMessage'} · event→handler ${avg.toFixed(1)} ms avg (${lags.length} taps) · haptics ${haptics.available ? 'yes' : 'not on this device'}`
      : 'Touch the pad to start audio.';
}, 500);
