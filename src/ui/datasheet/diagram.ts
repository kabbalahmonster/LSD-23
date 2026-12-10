/**
 * A datasheet's block diagram (D54), laid out from the chip's data: boxes and wires on a fixed grid, drawn as SVG by
 * Datasheet.svelte. Pure, so a test can read every label. The shape is the socket agreement's (15, 20): requests in,
 * the 23 in the middle, sound out to the bus or one image out to Safe Light. Nothing here is per chip.
 */
import { n } from './format';

export type Tone = 'io' | 'core' | 'mem' | 'out' | 'safe' | 'bus';

export interface DBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines: string[];
  tone: Tone;
  /** Draw this many unit cells (the 23) inside the box. */
  cells?: number;
}

export interface DWire {
  from: string;
  to: string;
  /** Polyline points, start to end (the arrow is at the end). */
  pts: [number, number][];
  dashed?: boolean;
  label?: string;
}

export interface Diagram {
  w: number;
  h: number;
  boxes: DBox[];
  wires: DWire[];
  /** The diagram in words, for screen readers. */
  summary: string;
}

export type DiagramInput =
  | {
      kind: 'sound';
      unitName: string;
      units: number;
      tickRate: number;
      tiers: [number, number, number];
      aux: string[];
      singleWire: boolean;
      roles: number;
      tables: string[];
      crossBus: boolean;
    }
  | {
      kind: 'video';
      unitName: string;
      units: number;
      resolution: string;
      tables: string[];
      controls: string[];
      palette: string;
      crossBus: boolean;
    };

const W = 640;
const COL = { a: 12, b: 214, c: 446 } as const;
const CW = { a: 160, b: 196, c: 182 } as const;

/** Word-wrap for a box (monospace, so characters are a fair measure). */
export function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    if (line && line.length + 1 + word.length > max) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

/** A right-angled wire from the right edge of `a` to the left edge of `b` (or straight down/up in one column). */
function link(a: DBox, b: DBox, opts: { dashed?: boolean; label?: string; fromY?: number } = {}): DWire {
  const { fromY, ...rest } = opts;
  const ay = fromY ?? a.y + a.h / 2;
  if (a.x < b.x + b.w && b.x < a.x + a.w) {
    const down = b.y > a.y;
    const x = a.x + a.w / 2;
    return { from: a.id, to: b.id, pts: [[x, down ? a.y + a.h : a.y], [x, down ? b.y : b.y + b.h]], ...rest };
  }
  const x0 = a.x + a.w;
  const x1 = b.x;
  const mx = Math.round((x0 + x1) / 2);
  const y1 = Math.max(b.y + 8, Math.min(b.y + b.h - 8, ay));
  return { from: a.id, to: b.id, pts: [[x0, ay], [mx, ay], [mx, y1], [x1, y1]].filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]) as [number, number][], ...rest };
}

function describe(boxes: DBox[], wires: DWire[]): string {
  const name = (id: string): string => boxes.find((b) => b.id === id)?.title ?? id;
  return wires.map((w) => `${name(w.from)} ${w.dashed ? 'linked to' : 'into'} ${name(w.to)}`).join('. ') + '.';
}

export function buildDiagram(d: DiagramInput): Diagram {
  const boxes: DBox[] = [];
  const add = (b: DBox): DBox => (boxes.push(b), b);
  const coreLines = wrap(d.unitName.toUpperCase(), 26);
  const wires: DWire[] = [];

  if (d.kind === 'sound') {
    const sock = add({ id: 'socket', x: COL.a, y: 16, w: CW.a, h: 104, title: 'SOCKET', lines: ['Claim', 'Strike, Sustain', 'Couple', 'Release'], tone: 'io' });
    const tick = add({ id: 'tick', x: COL.a, y: 140, w: CW.a, h: 60, title: 'TICK PROGRAMS', lines: [`${n(d.tickRate)} Hz`], tone: 'mem' });
    const tab = add({ id: 'tables', x: COL.a, y: 220, w: CW.a, h: 60, title: 'PATCH HALF', lines: [d.tables.join(' / ')], tone: 'mem' });
    const core = add({
      id: 'core',
      x: COL.b,
      y: 16,
      w: CW.b,
      h: d.aux.length ? 212 : 264,
      title: `${n(d.units)} UNITS`,
      lines: [...coreLines, `Thin ${n(d.tiers[0])}  Med ${n(d.tiers[1])}  Full ${n(d.tiers[2])}`],
      tone: 'core',
      cells: d.units,
    });
    const aux = d.aux.map((a, i, all) => add({ id: `aux${i}`, x: COL.b + (i * CW.b) / all.length + (i ? 4 : 0), y: 244, w: CW.b / all.length - (all.length > 1 ? 4 : 0), h: 36, title: a.toUpperCase(), lines: [], tone: 'mem' }));
    const bus = add({ id: 'bus', x: COL.c, y: 16, w: CW.c, h: 60, title: d.singleWire ? 'ONE WIRE' : 'ROLE BUSES', lines: [d.singleWire ? 'Every role, one bit stream' : `${n(d.roles)} roles`], tone: 'out' });
    const stage = add({ id: 'stage', x: COL.c, y: 96, w: CW.c, h: 60, title: 'OUTPUT STAGE', lines: ['Crunch'], tone: 'out' });
    const lim = add({ id: 'limiter', x: COL.c, y: 176, w: CW.c, h: 60, title: 'MIX, LIMITER', lines: ['After the socket'], tone: 'safe' });
    wires.push(link(sock, core), link(tick, core), link(tab, core), link(core, bus), link(bus, stage), link(stage, lim));
    for (const a of aux) wires.push(link(a, core));
    if (d.crossBus) {
      const cb = add({ id: 'xbus', x: COL.c, y: 252, w: CW.c, h: 40, title: 'CROSS-BUS', lines: ['Video memory'], tone: 'bus' });
      wires.push(link(core, cb, { dashed: true, fromY: core.y + core.h - 16 }));
    }
  } else {
    const world = add({ id: 'world', x: COL.a, y: 16, w: CW.a, h: 56, title: 'WORLD', lines: ['Objects, events'], tone: 'io' });
    const report = add({ id: 'report', x: COL.a, y: 84, w: CW.a, h: 56, title: 'CHIP REPORT', lines: ['Pitch, loudness, kick'], tone: 'io' });
    const pal = add({ id: 'palette', x: COL.a, y: 152, w: CW.a, h: 56, title: 'PALETTE', lines: [d.palette], tone: 'mem' });
    const tab = d.tables.length ? add({ id: 'tables', x: COL.a, y: 220, w: CW.a, h: 60, title: 'TABLES', lines: d.tables, tone: 'mem' }) : null;
    const core = add({ id: 'core', x: COL.b, y: 16, w: CW.b, h: d.controls.length ? 212 : 264, title: `${n(d.units)} UNITS`, lines: coreLines, tone: 'core', cells: d.units });
    const regs = d.controls.length ? add({ id: 'regs', x: COL.b, y: 244, w: CW.b, h: 36, title: 'REGISTERS', lines: [d.controls.join(', ')], tone: 'mem' }) : null;
    const img = add({ id: 'image', x: COL.c, y: 16, w: CW.c, h: 60, title: 'ONE IMAGE', lines: wrap(d.resolution, 26), tone: 'out' });
    const safe = add({ id: 'safe', x: COL.c, y: 96, w: CW.c, h: 60, title: 'SAFE LIGHT', lines: ['Always after the socket'], tone: 'safe' });
    const scr = add({ id: 'screen', x: COL.c, y: 176, w: CW.c, h: 60, title: 'DISPLAY', lines: [], tone: 'out' });
    wires.push(link(world, core), link(report, core), link(pal, core));
    if (tab) wires.push(link(tab, core));
    if (regs) wires.push(link(regs, core));
    wires.push(link(core, img), link(img, safe), link(safe, scr));
    if (d.crossBus) {
      const cb = add({ id: 'xbus', x: COL.c, y: 252, w: CW.c, h: 40, title: 'CROSS-BUS', lines: ['Sound chip'], tone: 'bus' });
      wires.push(link(core, cb, { dashed: true, fromY: core.y + core.h - 16 }));
    }
  }
  return { w: W, h: 300, boxes, wires, summary: describe(boxes, wires) };
}
