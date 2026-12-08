/**
 * X-Ray harness (dev only): fake snapshot, report, events and Working Memory drive the real overlay.
 * Query: ?touch=1 (a finger stays down) &ghost=1 (Ghost strikes) &collapsed=1 &stage=0..5 &shared=1
 *        &nomem=1 &attract=1 &rm=1 (reduced motion)
 * Also consumes eventsMain like the bridge would, to prove the tap never steals records.
 */
import { createChannels } from '../../app/channels';
import { SH, OF, OE, EF, Evt, RH, SNAP_HEADER, OBJ_STRIDE, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, UnitFlag, EVT_SLOT } from '../../core/protocol';
import { Kind, Flag, Role, HOME_HUES } from '../../core/types';
import { MEM_SIZE, R } from '../../memory/map';
import { CHAR_ROM } from '../font/charrom';
import { mountXRay } from './index';

const q = new URLSearchParams(location.search);
const channels = createChannels(false);
if (q.get('shared') === '1') (channels as { shared: boolean }).shared = true;
const SR = 48000;
const stage = Number(q.get('stage') ?? 2);

// ── Fake Operator Strip ──
const strip = document.createElement('div');
strip.className = 'strip';
strip.setAttribute('role', 'group');
strip.innerHTML =
  '<span class="bracket l"></span><span class="aux" data-pip="23"><span class="pip"></span></span><span class="pips">' +
  Array.from({ length: 23 }, (_, i) => `<span class="pip" data-pip="${i}"></span>`).join('') +
  '</span><span class="aux" data-pip="24"><span class="pip"></span></span><span class="bracket r"></span>';
document.body.appendChild(strip);

// ── Fake world ──
interface O { id: number; kind: number; x: number; y: number; r: number; owner: number; flags: number; e: number[] }
const objs: O[] = [
  { id: 1, kind: Kind.Pulsar, x: 0, y: 0, r: 0.02, owner: 0, flags: Flag.Anchor, e: [3, 0, 0, 0, 0, 0] },
  { id: 2, kind: Kind.Pulsar, x: 0.45, y: 0.18, r: 0.016, owner: 0, flags: 0, e: [4, 0, 0, 0, 0, 0] },
  { id: 12, kind: Kind.Mass, x: 0.18, y: 0.1, r: 0.05, owner: 0, flags: 0, e: [-1, 0, 0, -1, 3, 0] },
  { id: 13, kind: Kind.Mass, x: -0.22, y: -0.12, r: 0.035, owner: 0, flags: Flag.Corrupted, e: [-1, 0, 0, -1, 2, 0] },
  { id: 14, kind: Kind.Mass, x: -0.05, y: 0.3, r: 0.03, owner: 4, flags: Flag.GhostMade, e: [-1, 0, 0, -1, 2, 0] },
  { id: 20, kind: Kind.String, x: -0.6, y: 0.25, r: 0, owner: 0, flags: 0, e: [-0.3, 0.32, 0.5, 0, 0, 2] },
  { id: 21, kind: Kind.Void, x: 0.55, y: -0.28, r: 0.06, owner: 0, flags: 0, e: [0.03, 0.12, 0.4, 0, 0, 0] },
  { id: 101, kind: Kind.Visitor, x: -0.45, y: -0.3, r: 0.025, owner: 101, flags: 0, e: [0, 0.5, 1, 12, 0, 0] },
  { id: 102, kind: Kind.Visitor, x: 0.3, y: 0.36, r: 0.02, owner: 102, flags: 0, e: [1, 0.5, 1, -1, 0, 0] },
  { id: 103, kind: Kind.Visitor, x: 0.62, y: 0.05, r: 0.01, owner: 103, flags: 0, e: [8, 0, 0, -1, 0, 0] }, // never listed
];
const owners = [1, 1, 12, 12, 12, 13, 13, 14, 14, 20, 20, 21, 101, 102, 102, 2, -1, -1, -1, -1, -1, -1, -1];
const patches = new Map<number, number>([[12, 0], [13, 5], [20, 1]]);

const t0 = performance.now();
let seq = 0;
const simTime = (): number => ((performance.now() - t0) / 1000) * SR;

function publish(): void {
  const t = (performance.now() - t0) / 1000;
  const s = channels.snapMain.writeFrame();
  s.fill(0);
  s[SH.seq] = ++seq;
  s[SH.time] = simTime();
  s[SH.beat] = t * 2;
  s[SH.bpm] = 120;
  s[SH.beatsPerBar] = 4;
  s[SH.sampleRate] = SR;
  s[SH.soundB] = -1;
  s[SH.video] = 0;
  s[SH.captureBand] = 0.03;
  s[SH.corruptionStage] = stage;
  s[SH.visitorCount] = 3;
  s[SH.started] = 1;
  s[SH.objectCount] = objs.length;
  objs.forEach((o, i) => {
    if (o.kind === Kind.Mass && o.id === 12) {
      o.x = 0.18 + 0.03 * Math.cos(t * 0.7);
      o.y = 0.1 + 0.03 * Math.sin(t * 0.7);
    }
    if (o.id === 101) {
      o.x = -0.45 + 0.05 * Math.sin(t * 0.4);
    }
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    s[b + OF.id] = o.id;
    s[b + OF.kind] = o.kind;
    s[b + OF.x] = o.x;
    s[b + OF.y] = o.y;
    s[b + OF.radius] = o.r;
    s[b + OF.flags] = o.flags;
    s[b + OF.owner] = o.owner >= 100 ? 100 : o.owner === 0 ? 0 : o.owner;
    for (let k = 0; k < 6; k++) s[b + OF.e0 + k] = o.e[k];
  });
  channels.snapMain.publish();

  const r = channels.reportMain.writeFrame();
  r[RH.seq] = seq;
  r[RH.pressure] = 2;
  r[RH.free] = owners.filter((x) => x < 0).length;
  r[RH.voiceCount] = 9;
  r[RH.chipA] = 0;
  r[RH.shared] = channels.shared ? 1 : 0;
  for (let i = 0; i < 23; i++) {
    r[REPORT_UNITS_BASE + i] = owners[i];
    let f = 0;
    if (owners[i] >= 100) f |= UnitFlag.Visitor;
    if (i < 2) f |= UnitFlag.Keeper;
    if ((i + Math.floor(t * 2)) % 3 === 0) f |= UnitFlag.Sounding;
    r[REPORT_UNIT_FLAGS_BASE + i] = f;
  }
  channels.reportMain.publish();
}

// ── Events ──
const rec = new Float64Array(EVT_SLOT);
function emit(type: number, time: number, x: number, y: number, strength: number, id: number, role: number, a = 0, b = 0): void {
  rec.fill(0);
  rec[EF.type] = type;
  rec[EF.time] = time;
  rec[EF.x] = x;
  rec[EF.y] = y;
  rec[EF.strength] = strength;
  rec[EF.id] = id;
  rec[EF.role] = role;
  rec[EF.a] = a;
  rec[EF.b] = b;
  channels.eventsMain.push(rec);
}
let nextBeat = 0;
function events(): void {
  const t = (performance.now() - t0) / 1000;
  while (t >= nextBeat * 0.5) {
    const st = nextBeat * 0.5 * SR;
    emit(Evt.flash, st, 0, 0, 1, 1, Role.Kick);
    emit(Evt.pulsarFire, st, 0, 0, 1, 1, -1, 0, 1);
    const m = objs[2 + (nextBeat % 3)];
    const off = (8 + (nextBeat % 5) * 7) * (SR / 1000);
    emit(Evt.flash, st + off, m.x, m.y, 0.8, m.id, [Role.Lead, Role.Bass, Role.Pluck][nextBeat % 3]);
    emit(Evt.strike, st, m.x, m.y, 0.8, m.id, -1);
    if (nextBeat % 2 === 1) {
      emit(Evt.flash, st - 3 * (SR / 1000), -0.45, 0.28, 0.6, 20, Role.Bell);
      emit(Evt.strike, st, -0.45, 0.28, 0.6, 20, -1);
    }
    if (q.get('ghost') === '1') emit(Evt.strike, st, objs[4].x, objs[4].y, 0.6, 14, -1);
    nextBeat++;
  }
}

// ── Fake Working Memory ──
const mem = new Uint8Array(MEM_SIZE);
const clean = new Uint8Array(MEM_SIZE);
for (let a = 0; a < MEM_SIZE; a++) {
  let v = 0;
  if (a < 0x100) v = a < 0x40 ? (a * 37) & 0xff : 0;
  else if (a < R.laws.start) v = ((a & 0x7f) < 0x50 ? (a * 13) ^ (a >> 3) : 0) & 0xff;
  else if (a < R.patches.start) v = ((a & 0xff) < 0xa0 ? 0x40 + ((a * 7) & 0x3f) : 0) & 0xff;
  else if (a < R.programs.start) v = (a & 0x3f) < 0x30 ? (a * 29 + (a >> 6)) & 0xff : 0;
  else if (a < R.shared.start) v = (a & 0xff) < 0x60 ? (a * 3) & 0xff : 0;
  else if (a < R.video.start) v = (a - 0x6000) < 3072 ? (((a - 0x6000) % 96) * 2.6) & 0xff : 0;
  else if (a < R.video.start + 2048) v = CHAR_ROM[a - R.video.start];
  else if (a < R.dac.start) v = (a & 0x1ff) < 0x80 ? (a >> 2) & 0xff : 0;
  clean[a] = v;
}
mem.set(clean);
const wounds: { a: number; until: number }[] = [];
let devour = 0x4000 + 5 * 256;
function corrupt(now: number): void {
  // A Tick Program devouring its neighbour, plus scattered bit flips.
  const rate = [0, 1, 4, 10, 23, 23][stage] ?? 0;
  for (let k = 0; k < rate; k++) {
    const a = Math.random() < 0.6 ? devour++ : 0x0100 + Math.floor(Math.random() * 0x6f00);
    if (devour > 0x4000 + 7 * 256) devour = 0x4000 + 5 * 256;
    mem[a] = Math.floor(Math.random() * 256);
    wounds.push({ a, until: now + 1500 + Math.random() * 4000 });
    if (k % 3 === 0) emit(Evt.damage, simTime(), 0, 0, 0, -1, -1, a, mem[a]);
  }
  for (let i = wounds.length - 1; i >= 0; i--) {
    if (now >= wounds[i].until) {
      mem[wounds[i].a] = clean[wounds[i].a];
      wounds.splice(i, 1);
    }
  }
  // Live DAC: a slowly morphing wave in a few pages; scratch noise.
  const t = now / 1000;
  for (let p = 0; p < 4; p++) for (let i = 0; i < 256; i++) mem[R.dac.start + p * 256 + i] = 128 + 100 * Math.sin((i / 256) * Math.PI * 2 * (p + 1) + t);
  for (let i = 0; i < 64; i++) mem[R.scratch.start + Math.floor(Math.random() * 2048)] = Math.random() * 255;
}

// ── Background (stand-in for the world) ──
const bg = document.getElementById('void') as HTMLCanvasElement;
const g = bg.getContext('2d')!;
function drawWorld(): void {
  if (bg.width !== innerWidth || bg.height !== innerHeight) {
    bg.width = innerWidth;
    bg.height = innerHeight;
  }
  const w = bg.width;
  const h = bg.height;
  const short = Math.min(w, h);
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  for (const o of objs) {
    if (o.kind === Kind.Visitor && o.e[0] === 8) continue;
    const x = o.x * short + w / 2;
    const y = h / 2 - o.y * short;
    const c = HOME_HUES[o.kind];
    g.fillStyle = `rgb(${c >> 16},${(c >> 8) & 255},${c & 255})`;
    g.shadowColor = g.fillStyle;
    g.shadowBlur = q.get('blur') === '1' ? 12 : 0;
    if (o.kind === Kind.String) {
      g.strokeStyle = g.fillStyle;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(o.e[0] * short + w / 2, h / 2 - o.e[1] * short);
      g.stroke();
    } else {
      g.beginPath();
      g.arc(x, y, Math.max(3, o.r * short), 0, Math.PI * 2);
      if (o.kind === Kind.Void) {
        g.strokeStyle = g.fillStyle;
        g.lineWidth = 2;
        g.stroke();
      } else g.fill();
    }
    g.shadowBlur = 0;
  }
  // Paint strip pips like the bridge would.
  strip.querySelectorAll<HTMLElement>('.pips .pip').forEach((el, i) => {
    const id = owners[i];
    const o = objs.find((x) => x.id === id);
    if (o) {
      el.classList.add('held');
      const c = HOME_HUES[o.kind];
      el.style.setProperty('--h', `rgb(${c >> 16},${(c >> 8) & 255},${c & 255})`);
    }
  });
}

if (q.get('collapsed') === '1') localStorage.setItem('lsd23.xray.mapCollapsed', '1');
else localStorage.removeItem('lsd23.xray.mapCollapsed');
const xray = mountXRay(document.getElementById('ui')!, {
  channels,
  memory: () => (q.get('nomem') === '1' ? null : mem),
  patchOf: (id) => patches.get(id) ?? -2,
  attract: q.get('attract') === '1' ? () => true : undefined,
  reducedMotion: q.get('rm') === '1' ? () => true : undefined,
});
if (q.get('touch') === '1') setTimeout(() => dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7 })), 50);

let consumed = 0;
function loop(): void {
  requestAnimationFrame(loop);
  const now = performance.now();
  publish();
  events();
  corrupt(now);
  drawWorld();
  // Be the bridge: drain eventsMain.
  const ev = channels.eventsMain;
  for (let off = ev.peek(); off >= 0; off = ev.peek()) {
    consumed++;
    ev.release();
  }
}
loop();
if (q.get('off') !== '1') xray.setOn(true);
(globalThis as { __xray?: unknown }).__xray = { xray, consumed: () => consumed };
