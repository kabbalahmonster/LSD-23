/**
 * Lab A (checkpoint H1): the Halcyon kit, through the real socket path.
 * The page plays the Governor's part: it owns Working Memory and writes socket requests into the
 * Note ring with sample times, exactly as the Sim Worker will.
 */
import { createChannels } from '../../src/app/channels';
import { WorkingMemory } from '../../src/memory/working-memory';
import { installLawDefaults } from '../../src/memory/tables';
import { PATCH_A } from '../../src/memory/map';
import { installHalcyon } from '../../src/chips/sound/halcyon/kit';
import { HH, H_HEADER } from '../../src/chips/sound/halcyon/layout';
import { createAudioEngine, AudioFault, type AudioEngine } from '../../src/audio/host';
import { RingRequestWriter } from '../../src/core/writers';
import { CK, Op, RH, TF, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, REPORT_VOICES_BASE, REPORT_VOICE_STRIDE, VF, UnitFlag } from '../../src/core/protocol';
import { Role, Tier, ROLE_NAMES } from '../../src/core/types';
import { newLoopState, scheduleLoop, stopLoop, pressureStep, stepFrames, RECIPE_HZ, midi, LOOP_BPM, type LoopState } from '../../src/audio/kit-loop';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const channels = createChannels();
const wm = WorkingMemory.create([installLawDefaults, (rom) => installHalcyon(rom, 0)], channels.shared);
const writer = new RingRequestWriter(channels.notes);
let engine: AudioEngine | null = null;
let sr = 48000;

// ── Role colours (home hues of the matter that plays each role) ──
const ROLE_HUE: Record<number, string> = {
  [Role.Kick]: '#ffb22e',
  [Role.Snare]: '#ffb22e',
  [Role.Hat]: '#ffe9a8',
  [Role.Tom]: '#ff7a2a',
  [Role.Clang]: '#ff7a2a',
  [Role.Bass]: '#ff7a2a',
  [Role.Lead]: '#ff3fd2',
  [Role.Pad]: '#8a4dff',
  [Role.Pluck]: '#9dff3a',
  [Role.Bell]: '#3ff2ff',
};
const HELD = new Set<number>([Role.Bass, Role.Lead, Role.Pad]);
const PITCHES: Record<number, number[]> = {
  [Role.Kick]: [0.8, 1, 1.2, 1.5].map((k) => RECIPE_HZ[Role.Kick] * k),
  [Role.Snare]: [0.85, 1, 1.15, 1.3].map((k) => RECIPE_HZ[Role.Snare] * k),
  [Role.Hat]: [0.7, 1, 1.4, 2].map((k) => RECIPE_HZ[Role.Hat] * k),
  [Role.Tom]: [0.8, 1, 1.25, 1.5].map((k) => RECIPE_HZ[Role.Tom] * k),
  [Role.Clang]: [0.75, 1, 1.33, 1.78].map((k) => RECIPE_HZ[Role.Clang] * k),
  [Role.Bass]: [45, 48, 50, 52].map(midi),
  [Role.Lead]: [69, 72, 76, 79].map(midi),
  [Role.Pad]: [57, 60, 64, 67].map(midi),
  [Role.Pluck]: [57, 60, 62, 64].map(midi),
  [Role.Bell]: [76, 81, 84, 88].map(midi),
};
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const label = (role: number, hz: number, i: number) => {
  if (role <= Role.Clang) return ['low', 'mid', 'high', 'top'][i];
  const m = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
};
const PANS = [-0.45, -0.15, 0.15, 0.45];

// ── State ──
let tier: Tier = Tier.Full;
let loop: LoopState | null = null;
let pressure: { step: number; ids: number[]; nextAt: number; endAt: number } | null = null;
let nextId = 10_000;
const frameNow = () => channels.clock.load(CK.frame) >>> 0;

function send(op: number, ...f: number[]) {
  writer.system(-1, op, -1, ...f);
  engine?.flush();
}

function contact(strength: number, pan: number) {
  const o = channels.touch.beginWrite();
  if (o < 0) return;
  const d = channels.touch.data;
  d[o + TF.strength] = strength;
  d[o + TF.pan] = pan;
  d[o + TF.kind] = 0;
  d[o + TF.reserved] = 0;
  channels.touch.commitWrite();
}

// ── Pads ──
function buildPads() {
  const host = $('pads');
  for (let role = 0; role < 10; role++) {
    const row = document.createElement('div');
    row.className = 'prow';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = ROLE_NAMES[role];
    name.style.color = ROLE_HUE[role];
    row.appendChild(name);
    PITCHES[role].forEach((hz, i) => {
      const pad = document.createElement('button');
      pad.className = 'pad';
      pad.style.setProperty('--hue', ROLE_HUE[role]);
      pad.innerHTML = `<span>${label(role, hz, i)}</span>`;
      let heldId = -1;
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        pad.setPointerCapture(e.pointerId);
        const pan = PANS[i];
        const strength = 0.85;
        contact(0.7, pan);
        const id = nextId++;
        writer.claim(-1, id, tier, 0.8, role as Role, false, false);
        if (HELD.has(role)) {
          writer.sustain(-1, id, hz, role === Role.Pad ? 0.35 : 0.22, role === Role.Lead ? 0.45 : 0.2, pan, 0);
          heldId = id;
        }
        writer.strike(-1, id, role as Role, hz, strength, pan, false);
        engine?.flush();
        pad.classList.add('hit');
        requestAnimationFrame(() => requestAnimationFrame(() => pad.classList.remove('hit')));
      });
      const up = () => {
        if (heldId >= 0) {
          writer.release(-1, heldId);
          engine?.flush();
          heldId = -1;
        }
      };
      pad.addEventListener('pointerup', up);
      pad.addEventListener('pointercancel', up);
      row.appendChild(pad);
    });
    host.appendChild(row);
  }
}

// ── Segmented controls ──
function seg(id: string, attr: string, on: (v: number) => void) {
  const el = $(id);
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    for (const x of el.querySelectorAll('button')) x.classList.toggle('on', x === b);
    on(Number(b.getAttribute(attr)));
  });
}

function setKit(k: number) {
  const addr = PATCH_A + H_HEADER + HH.kit;
  wm.writeLegit(addr, k);
  engine?.postMemory(addr, Uint8Array.of(k));
}

// ── Loop and Pressure demo scheduling ──
function startLoop() {
  const origin = frameNow() + Math.round(sr * 0.08);
  loop = newLoopState(origin);
  $('loopBtn').classList.add('on');
}
function stopLoopNow() {
  if (!loop) return;
  stopLoop(writer, -1);
  engine?.flush();
  loop = null;
  $('loopBtn').classList.remove('on');
}
function startPressure() {
  if (!loop) startLoop();
  const bar = stepFrames(sr) * 16;
  const lp = loop!;
  const next = lp.origin + Math.ceil((frameNow() - lp.origin) / bar + 0.25) * bar;
  pressure = { step: 0, ids: [], nextAt: next, endAt: next + bar * 10 };
  $('pressureBtn').classList.add('on');
}
function stopPressure() {
  if (!pressure) return;
  for (const id of pressure.ids) writer.release(-1, id);
  engine?.flush();
  pressure = null;
  $('pressureBtn').classList.remove('on');
}

function schedule() {
  if (!engine) return;
  const until = frameNow() + Math.round(sr * 0.12);
  if (loop) scheduleLoop(writer, loop, sr, until, { tier: tier === Tier.Full ? undefined : tier });
  if (pressure && loop) {
    const bar = stepFrames(sr) * 16;
    while (pressure.step < 8 && pressure.nextAt < until) {
      const ids = pressureStep(writer, pressure.nextAt, pressure.step, 60_000 + pressure.step * 100);
      pressure.ids.push(...ids);
      pressure.step++;
      pressure.nextAt += bar;
    }
    if (pressure.endAt < until) stopPressure();
  }
  engine.flush();
}

// ── Readouts ──
const pips: HTMLElement[] = [];
function buildPips() {
  const el = $('pips');
  for (let i = 0; i < 23; i++) {
    const p = document.createElement('div');
    p.className = 'pip';
    el.appendChild(p);
    pips.push(p);
  }
  const steps = $('steps');
  for (let i = 0; i < 16; i++) {
    const s = document.createElement('i');
    if (i % 4 === 0) s.className = 'beat';
    steps.appendChild(s);
  }
  const pd = $('pd');
  for (let i = 0; i < 8; i++) pd.appendChild(document.createElement('i'));
}

const STAGES = ['', 'Abundant', 'Thin', 'Share', 'Crush'];
let lastSeq = -1;
function draw() {
  requestAnimationFrame(draw);
  if (!engine) return;
  const r = channels.reportMain.read();
  if (r[RH.seq] !== lastSeq) {
    lastSeq = r[RH.seq];
    const load = r[RH.load];
    const peakLoad = r[RH.peakLoad];
    $('load').innerHTML = `${(load * 100).toFixed(1)}% <small>peak ${(peakLoad * 100).toFixed(0)}%</small>`;
    $('loadBar').style.width = `${Math.min(100, load * 100)}%`;
    const st = r[RH.pressure] | 0;
    const stage = $('stage');
    stage.textContent = `${st} ${STAGES[st] ?? ''}`;
    stage.className = `v stage${st}`;
    $('poolTxt').textContent = `pool ${r[RH.pool]} · free ${r[RH.free]} · waiting ${r[RH.waiting]}`;
    $('units').innerHTML = `${23 - r[RH.free]} <small>/ 23</small>`;
    $('voices').textContent = `voices ${r[RH.voiceCount]} · echoes ${r[RH.echoCount]}${r[RH.stress] ? ' · stress' : ''}`;
    const gr = r[RH.gainReduction];
    $('gr').innerHTML = `${gr.toFixed(1)} <small>dB</small>`;
    $('grBar').style.width = `${Math.min(100, (gr / 12) * 100)}%`;
    const lufs = r[RH.loudness];
    $('lufs').innerHTML = `${lufs > -70 ? lufs.toFixed(1) : '—'} <small>LUFS</small>`;
    $('peakBar').style.width = `${Math.min(100, r[RH.peak] * 100)}%`;

    // Pips: coloured by the owning voice's role.
    const nv = r[RH.voiceCount] | 0;
    for (let u = 0; u < 23; u++) {
      const owner = r[REPORT_UNITS_BASE + u];
      const flags = r[REPORT_UNIT_FLAGS_BASE + u];
      const p = pips[u];
      if (owner === -1 || Number.isNaN(owner)) {
        p.style.background = '';
        p.style.opacity = '1';
        p.style.outline = '';
        continue;
      }
      let role = -1;
      let amp = 0;
      for (let k = 0; k < nv; k++) {
        const b = REPORT_VOICES_BASE + k * REPORT_VOICE_STRIDE;
        if (r[b + VF.id] === owner) {
          role = r[b + VF.role];
          amp = r[b + VF.amp];
          break;
        }
      }
      p.style.background = flags & UnitFlag.Visitor ? '#7dffcf' : (ROLE_HUE[role] ?? '#888');
      const sharing = (flags & UnitFlag.Sharing) !== 0;
      p.style.opacity = String(Math.max(0.25, Math.min(1, 0.3 + amp * 2.5)) * (sharing && lastSeq % 2 ? 0.45 : 1));
      p.style.outline = flags & UnitFlag.Keeper ? '1px solid #fff4' : '';
    }
    $('auxNoise').style.background = r[RH.noiseOwner] !== -1 ? '#ffe9a8' : '';
    $('auxDac').style.background = r[RH.dacOwner] !== -1 ? '#8a4dff' : '';
    $('kickDot').style.color = r[RH.kickLevel] > 0.2 ? '#ffb22e' : '';
    if (r[RH.shared] !== undefined) $('status').innerHTML = `transport <b>${r[RH.shared] ? 'shared' : 'postMessage'}</b> · <b>${sr}</b> Hz · latency <b>${((engine.outputLatencyFrames() / sr) * 1000).toFixed(0)}</b> ms`;
  }
  // Step light at the audible position.
  if (loop) {
    const f = frameNow() - engine.outputLatencyFrames() - loop.origin;
    const s = f >= 0 ? Math.floor(f / stepFrames(sr)) % 16 : -1;
    const cells = $('steps').children;
    for (let i = 0; i < 16; i++) cells[i].classList.toggle('now', i === s);
  }
  const pd = $('pd').children;
  for (let i = 0; i < 8; i++) pd[i].classList.toggle('done', !!pressure && i < pressure.step);
}

// ── Boot ──
async function boot() {
  buildPads();
  buildPips();
  try {
    engine = await createAudioEngine(channels, wm.toInit());
  } catch (e) {
    $('wake').textContent = e instanceof AudioFault ? e.message : `FAULT 0x05: ${(e as Error).message}`;
    return;
  }
  sr = engine.sampleRate;
  const coarse = matchMedia('(pointer: coarse)').matches;
  for (const b of $('voiceSeg').querySelectorAll('button')) b.classList.toggle('on', Number(b.getAttribute('data-v')) === (coarse ? 1 : 0));
  $('wake').addEventListener(
    'pointerdown',
    async () => {
      await engine!.resume();
      send(Op.setTempoInfo, LOOP_BPM, 4);
      send(Op.setCrunch, 0.3);
      send(Op.wake, 220, 1, 0.7);
      $('wake').classList.add('hidden');
      $('lab').classList.remove('hidden');
    },
    { once: true },
  );
  seg('tierSeg', 'data-t', (t) => {
    tier = t as Tier;
    if (loop) {
      stopLoopNow();
      startLoop();
    }
  });
  seg('kitSeg', 'data-k', setKit);
  seg('voiceSeg', 'data-v', (v) => send(Op.setSpeakerVoicing, v));
  $('loopBtn').addEventListener('click', () => (loop ? (stopPressure(), stopLoopNow()) : startLoop()));
  $('stressBtn').addEventListener('click', (e) => {
    const on = (e.currentTarget as HTMLElement).classList.toggle('on');
    send(Op.stress, on ? 1 : 0);
  });
  $('pressureBtn').addEventListener('click', () => (pressure ? stopPressure() : startPressure()));
  const crunch = $<HTMLInputElement>('crunch');
  crunch.addEventListener('input', () => {
    const v = Number(crunch.value);
    $('crunchV').textContent = v.toFixed(2);
    send(Op.setCrunch, v);
  });
  setInterval(schedule, 20);
  requestAnimationFrame(draw);
}

void boot();
