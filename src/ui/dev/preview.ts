/**
 * UI preview harness (dev only): a fake Sim and chip feed the real channels so the Strip, Deck,
 * panels and touch glow can be seen and screenshotted without the other modules.
 * Query: ?started=1&deck=1&panel=laws|time|chip|dims&settings=1&fault=audio|cartridge|video&pressure=1..4&glyphs=1
 *        &inspect=<object id>&hover=1&scale=1.5|2&contrast=1&install=1
 *        Session 3: &ghosts=<n>&plan=1&boot=1&faults=1&stress=1&undo=1&dock=time,chip,laws,dims&carts=1&pair=1&visitors=1
 *        Session 5: &oracle=<n> (Oracle changes to undo: the Laws panel's UNDO)
 */
import { createChannels } from '../../app/channels';
import { SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, RH, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, UnitFlag, TS, IF, Intent } from '../../core/protocol';
import { Kind, HOME_HUES } from '../../core/types';
import { attachInput } from '../../input/pointer';
import { mountUI } from '../bridge';
import { actions } from '../state.svelte';
import { SoundChipId, VideoChipId } from '../../core/types';
import { setChipAvailable } from '../../data/dimensions';
import { EVT_SLOT, EF, Evt } from '../../core/protocol';
import { validateCartridge } from '../../storage/cartridge';
import { saveToLibrary } from '../cartridges';

const q = new URLSearchParams(location.search);
const channels = createChannels(false);
const canvas = document.getElementById('void') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

// Session 3 chips: Halcyon, Sparrow, Nebula, Glyph.
// &chips=all shows the whole catalogue (layout checks, before a chip is really switched on). &a= &b= &v= seat chips, &split= sets the Daughterboard.
if (q.get('chips') === 'all') setChipAvailable(() => true);
else setChipAvailable((k, id) => (k === 'sound' ? id === SoundChipId.Halcyon || id === SoundChipId.Sparrow : id === VideoChipId.Nebula || id === VideoChipId.Glyph));
const chips = { a: Number(q.get('a') ?? 0), b: Number(q.get('b') ?? -1), v: Number(q.get('v') ?? 0), split: Number(q.get('split') ?? 16) };
const nGhosts = Number(q.get('ghosts') ?? 0);
let ghostMask = (1 << nGhosts) - 1;
let ghostMute = nGhosts > 2 ? 0b10 : 0;
let flightStep = -1;
let stress = 0;
let kit = 0;
let pinned = 0;
let visMask = 0x1ff;
let pair = q.get('pair') ? [7, 12] : [0, 0];
const later: { at: number; rec: number[]; run?: () => void }[] = [];
function evt(type: number, a = 0, b = 0, kind = 0): number[] {
  const r = new Array(EVT_SLOT).fill(0);
  r[EF.type] = type;
  r[EF.time] = -1;
  r[EF.a] = a;
  r[EF.b] = b;
  r[EF.kind] = kind;
  return r;
}


interface Obj { id: number; kind: number; x: number; y: number; r: number; x2?: number; y2?: number; }
const objs: Obj[] = [
  { id: 1, kind: Kind.Pulsar, x: 0, y: 0, r: 0.025 },
  { id: 2, kind: Kind.Mass, x: 0.25, y: 0.12, r: 0.07 },
  { id: 3, kind: Kind.Mass, x: -0.18, y: -0.2, r: 0.04 },
  { id: 4, kind: Kind.String, x: -0.35, y: 0.3, r: 0, x2: -0.05, y2: 0.36 },
  { id: 5, kind: Kind.Stream, x: 0.1, y: -0.3, r: 0 },
  { id: 101, kind: Kind.Visitor, x: 0.32, y: -0.25, r: 0.03 },
];
const owners = [1, 1, 2, 2, 2, 3, 3, 4, 4, 5, 5, 5, 101, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
const pressure = Number(q.get('pressure') ?? 1);
if (pressure >= 3) for (let i = 13; i < 23; i++) owners[i] = [2, 3, 5, 4][i % 4];
let seq = 0;
const macros = [0.33, 0.35, 0.5, 0, 0];
const rings: { x: number; y: number; t: number }[] = [];
const log: number[] = [];

function publish(t: number): void {
  const s = channels.snapMain.writeFrame();
  s[SH.seq] = ++seq;
  s[SH.beat] = t / 500;
  s[SH.bpm] = 120;
  s[SH.beatsPerBar] = 4;
  s[SH.timeMul] = 1;
  s[SH.leash] = macros[0];
  s[SH.crunch] = macros[1];
  s[SH.heat] = macros[2];
  s[SH.threshold] = macros[3];
  s[SH.strangeness] = macros[4];
  s[SH.elasticity] = 0.6;
  s[SH.viscosity] = 0.1;
  s[SH.reflections] = 2;
  s[SH.gravity] = 1;
  s[SH.gravityStrength] = 1;
  s[SH.swing] = 54;
  s[SH.dimension] = 7;
  s[SH.soundA] = chips.a;
  s[SH.soundB] = chips.b;
  s[SH.video] = chips.v;
  s[SH.ghostMask] = ghostMask;
  s[SH.ghostMuteMask] = ghostMute;
  s[SH.ghostCount] = nGhosts;
  s[SH.flightStep] = flightStep;
  s[SH.stress] = stress;
  s[SH.kit] = kit;
  s[SH.pinned] = pinned;
  s[SH.visitorEnabledMask] = visMask;
  s[SH.thresholdA] = pair[0];
  s[SH.thresholdB] = pair[1];
  s[SH.corruptionStage] = q.get('faults') ? 3 : 0;
  s[62] = Number(q.get('oracle') ?? 0) || 0; // SNAP_ORACLE_UNDO: the Laws panel's UNDO
  s[SH.tideRoot] = (Math.floor(t / 4000) % 4) * 5;
  s[SH.anchorId] = 1;
  s[SH.objectCount] = objs.length;
  objs.forEach((o, i) => {
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    s[b + OF.id] = o.id;
    s[b + OF.kind] = o.kind;
    s[b + OF.x] = o.x;
    s[b + OF.y] = o.y;
    s[b + OF.radius] = o.r;
    if (o.kind === Kind.Pulsar) {
      s[b + OE.pulsar.rate] = 0;
      s[b + OE.pulsar.trim] = 0.002;
      s[b + OF.flags] = 512;
    }
    if (o.kind === Kind.Visitor) s[b + OE.visitor.type] = 6;
    if (o.kind === Kind.String) {
      s[b + OE.string.x2] = o.x2!;
      s[b + OE.string.y2] = o.y2!;
      s[b + OE.string.tension] = 0.5;
    }
  });
  channels.snapMain.publish();

  const r = channels.reportMain.writeFrame();
  r[RH.seq] = seq;
  r[RH.pressure] = pressure;
  r[RH.load] = 0.31 + 0.05 * Math.sin(t / 900);
  r[RH.kickLevel] = Math.max(0, 1 - ((t % 500) / 160));
  r[RH.noiseOwner] = 5;
  r[RH.dacOwner] = -1;
  r[RH.chipA] = chips.a;
  r[RH.chipB] = chips.b;
  r[RH.splitA] = chips.b >= 0 ? chips.split : 23;
  for (let i = 0; i < 23; i++) {
    r[REPORT_UNITS_BASE + i] = owners[i];
    let f = owners[i] >= 0 ? UnitFlag.Sounding : 0;
    if (i < 2) f |= UnitFlag.Keeper;
    if (owners[i] === 5 || (pressure >= 3 && i > 15)) f |= UnitFlag.Sharing;
    if (owners[i] === 101) f |= UnitFlag.Visitor;
    if (chips.b >= 0 && i >= chips.split) f |= UnitFlag.ChipB;
    if (owners[i] === 2 && (Math.floor(t / 250) % 2)) f &= ~UnitFlag.Sounding;
    r[REPORT_UNIT_FLAGS_BASE + i] = f;
  }
  channels.reportMain.publish();
}

function drain(t: number): void {
  for (let o = channels.intents.peek(); o >= 0; o = channels.intents.peek()) {
    const d = channels.intents.data;
    const type = d[o + IF.type];
    if (type !== Intent.contact) log.push(type);
    if (type === Intent.createPulse) rings.push({ x: d[o + IF.p0], y: d[o + IF.p0 + 1], t });
    if (type === Intent.setMacro) macros[d[o + IF.p0]] = d[o + IF.p0 + 1];
    const p = (n: number): number => d[o + IF.p0 + n];
    if (type === Intent.installChip) {
      const sock = p(0);
      const id = p(1);
      const split = p(2);
      later.push({ at: t + 900, rec: evt(Evt.chipSwapped, sock, id), run: () => { if (sock === 0) chips.a = id; else if (sock === 1) { chips.b = id; if (split) chips.split = split; } else chips.v = id; } });
      later.push({ at: t + 901, rec: evt(Evt.boot, id, sock === 2 ? 2 : 0) });
    }
    if (type === Intent.stress) stress = p(0);
    if (type === Intent.setKit) kit = p(0);
    if (type === Intent.pinChip) pinned = p(1) ? pinned | (1 << p(0)) : pinned & ~(1 << p(0));
    if (type === Intent.setVisitorEnabled) visMask = p(1) ? visMask | (1 << p(0)) : visMask & ~(1 << p(0));
    if (type === Intent.setThresholdPair) pair = [p(0), p(1)];
    if (type === Intent.ghostControl) {
      if (p(1) === 2) { ghostMask &= ~(1 << p(0)); later.push({ at: t, rec: evt(Evt.ghostEnded, p(0)) }); }
      else ghostMute = p(1) === 0 ? ghostMute | (1 << p(0)) : ghostMute & ~(1 << p(0));
    }
    if (type === Intent.flightPlanControl) flightStep = p(0) === 1 || p(0) === 2 ? 0 : -1;
    if (type === Intent.captureBars) {
      const id = [...Array(23).keys()].find((i) => !(ghostMask & (1 << i))) ?? -1;
      if (id >= 0) { ghostMask |= 1 << id; later.push({ at: t + 400, rec: evt(Evt.ghostCaptured, id, p(0) || 4) }); }
    }
    channels.intents.release();
  }
  for (let o = channels.touch.peek(); o >= 0; o = channels.touch.peek()) channels.touch.release();
  for (let i = later.length - 1; i >= 0; i--) if (t >= later[i].at) { later[i].run?.(); channels.eventsMain.push(later[i].rec); later.splice(i, 1); }
}

const hex = (c: number, a: number): string => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

function draw(t: number): void {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  if (!ui.state.started) return;
  const S = Math.min(w, h);
  const P = (x: number, y: number): [number, number] => [x * S + w / 2, h / 2 - y * S];
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 1; k <= 6; k++) {
    const [cx, cy] = P(0, 0);
    ctx.strokeStyle = hex(HOME_HUES[0], 0.05);
    ctx.beginPath(); ctx.arc(cx, cy, k * 0.125 * S, 0, 7); ctx.stroke();
  }
  for (const o of objs) {
    const [x, y] = P(o.x, o.y);
    const c = HOME_HUES[o.kind];
    if (o.kind === Kind.String) {
      const [x2, y2] = P(o.x2!, o.y2!);
      ctx.strokeStyle = hex(c, 0.9); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
      continue;
    }
    if (o.kind === Kind.Stream) {
      ctx.strokeStyle = hex(c, 0.8); ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i < 30; i++) { const [a, b] = P(o.x - i * 0.012, o.y + Math.sin(i / 4 + t / 400) * 0.03); if (i) ctx.lineTo(a, b); else ctx.moveTo(a, b); }
      ctx.stroke();
      continue;
    }
    const r = Math.max(3, o.r * S);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.6);
    g.addColorStop(0, hex(c, 0.95)); g.addColorStop(0.35, hex(c, 0.5)); g.addColorStop(1, hex(c, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 2.6, 0, 7); ctx.fill();
  }
  for (let i = rings.length - 1; i >= 0; i--) {
    const rg = rings[i];
    const age = (t - rg.t) / 1000;
    if (age > 4) { rings.splice(i, 1); continue; }
    const [x, y] = P(rg.x, rg.y);
    ctx.strokeStyle = hex(HOME_HUES[0], 0.8 * (1 - age / 4)); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, age * 0.25 * S, 0, 7); ctx.stroke();
  }
  // Touch glow from touch state (what the renderer would do).
  const ts = channels.touchState.read();
  for (let i = 0; i < ts[TS.count]; i++) {
    const b = TS.base + i * TS.stride;
    const [x, y] = P(ts[b + TS.x], ts[b + TS.y]);
    const rr = 26 + ts[b + TS.radius] * S;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
    g.addColorStop(0, 'rgba(220,250,255,0.55)'); g.addColorStop(1, 'rgba(63,242,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

const input = attachInput(canvas, channels, {});
const ui = mountUI(document.getElementById('ui')!, {
  channels,
  input,
  storage: null,
  glyphDelayMs: q.get('glyphs') ? 0 : 45000,
  onSave: async (title) => validateCartridge({ format: 1, seed: (Math.random() * 1e6) | 0, dimension: { slot: ui.state.dimension }, label: { title, catalogue: '' }, matter: objs.filter((o) => [2, 4, 5, 6].includes(o.kind)).map((o) => ({ kind: o.kind, nx: o.x, ny: o.y, radius: o.r })) }),
  onLoad: (c) => console.log('[preview] load', c.label),
});
(window as unknown as { lsd: unknown }).lsd = { ui, input, channels, log };

if (q.get('started')) ui.start();
if (q.get('deck')) ui.state.deckOpen = true;
const panel = q.get('panel');
if (panel) ui.state.panel = panel as 'laws';
if (q.get('settings')) ui.state.settingsOpen = true;
const fault = q.get('fault');
if (fault) ui.showFault(fault as 'audio');
if (q.get('onefinger')) ui.setSettings({ oneFinger: true });
if (q.get('scale')) ui.setSettings({ glyphScale: Number(q.get('scale')) });
if (q.get('contrast')) ui.setSettings({ highContrast: true });
if (q.get('install')) ui.state.installable = true;
const insp = Number(q.get('inspect') ?? -1);
if (insp >= 0)
  setTimeout(() => {
    const o = objs.find((x) => x.id === insp);
    if (!o) return;
    const S = Math.min(innerWidth, innerHeight);
    actions.inspect(o.id, o.kind, o.x * S + innerWidth / 2, innerHeight / 2 - o.y * S);
  }, 300);
if (q.get('hover'))
  setTimeout(() => {
    ui.state.hover = { xSu: 0.12, ySu: 0.21, degree: 2, beat: 1.5, bars: 0.4, pulsarId: 1, objectId: -1, objectKind: -1 };
  }, 300);

const t0 = performance.now();
if (nGhosts) for (let i = 0; i < nGhosts; i++) later.push({ at: t0 + 100, rec: evt(Evt.ghostCaptured, i + 1, [4, 2, 8, 1][i % 4]) });
if (q.get('plan')) {
  ui.state.flight.steps = [{ slot: 5, bars: 8 }, { slot: 7, bars: 4 }, { slot: 16, bars: 16 }, { slot: 22, bars: 2 }];
  ui.state.flight.mode = 2;
  flightStep = 1;
}
if (q.get('stress')) stress = 1;
if (q.get('undo')) setTimeout(() => actions.roll(0), 400);
if (q.get('visitors')) ui.state.visitorSeen = 0b11;
const dock = q.get('dock');
if (dock) ui.state.docked = dock.split(',') as never;
if (q.get('boot')) setTimeout(() => later.push({ at: 0, rec: evt(Evt.boot, 3, 2) }), 2700);
if (q.get('faults')) {
  const codes = [0x17, 0x10018, 0x2044, 0x07];
  codes.forEach((c, i) => setTimeout(() => later.push({ at: 0, rec: evt(Evt.fault, c) }), 400 + i * 350));
}
if (q.get('carts')) {
  const mk = (seed: number, slot: number, title: string, n: number) =>
    validateCartridge({
      format: 1, seed, dimension: { slot }, shape: 1.6, label: { title, catalogue: '' },
      matter: Array.from({ length: n }, (_, i) => ({ kind: [4, 2, 2, 5, 6][i % 5], nx: Math.sin(seed + i * 1.7) * 0.4, ny: Math.cos(seed * 0.3 + i * 2.1) * 0.4, radius: 0.03 + (i % 3) * 0.03, nx2: Math.sin(i) * 0.3, ny2: Math.cos(i) * 0.3 })),
      ghosts: Array.from({ length: seed % 4 }, () => ({ lengthBars: 4, intents: [] })),
    });
  void (async () => {
    await saveToLibrary(mk(101, 5, 'Nursery rhyme', 6), undefined, 1);
    await saveToLibrary(mk(7, 16, 'Burnt toast', 9), undefined, 2);
    await saveToLibrary(mk(23, 22, '', 3), undefined, 3);
  })();
}

function loop(t: number): void {
  drain(t);
  publish(t);
  draw(t);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
