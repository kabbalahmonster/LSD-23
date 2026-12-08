/**
 * UI preview harness (dev only): a fake Sim and chip feed the real channels so the Strip, Deck,
 * panels and touch glow can be seen and screenshotted without the other modules.
 * Query: ?started=1&deck=1&panel=laws|time|chip|dims&settings=1&fault=audio|cartridge|video&pressure=1..4&glyphs=1
 *        &inspect=<object id>&hover=1&scale=1.5|2&contrast=1&install=1
 */
import { createChannels } from '../../app/channels';
import { SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, RH, REPORT_UNITS_BASE, REPORT_UNIT_FLAGS_BASE, UnitFlag, TS, IF, Intent } from '../../core/protocol';
import { Kind, HOME_HUES } from '../../core/types';
import { attachInput } from '../../input/pointer';
import { mountUI } from '../bridge';
import { actions } from '../state.svelte';

const q = new URLSearchParams(location.search);
const channels = createChannels(false);
const canvas = document.getElementById('void') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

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
  s[SH.soundB] = -1;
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
  r[RH.chipA] = 0;
  for (let i = 0; i < 23; i++) {
    r[REPORT_UNITS_BASE + i] = owners[i];
    let f = owners[i] >= 0 ? UnitFlag.Sounding : 0;
    if (i < 2) f |= UnitFlag.Keeper;
    if (owners[i] === 5 || (pressure >= 3 && i > 15)) f |= UnitFlag.Sharing;
    if (owners[i] === 101) f |= UnitFlag.Visitor;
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
    channels.intents.release();
  }
  for (let o = channels.touch.peek(); o >= 0; o = channels.touch.peek()) channels.touch.release();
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
const ui = mountUI(document.getElementById('ui')!, { channels, input, storage: null, glyphDelayMs: q.get('glyphs') ? 0 : 45000 });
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

function loop(t: number): void {
  drain(t);
  publish(t);
  draw(t);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
