/**
 * Chip datasheets (D54), built from the chips' own data so they can't drift: descriptors (src/audio/socket.ts,
 * src/chips/video/types.ts), the Bay's part numbers (ui/bay.ts), layouts (memory.ts), Consoles, the Cross-Bus,
 * VIDEO_MEMORY, revisions (storage/chip-versions.ts) and the factory ROMs. Pure: no DOM, no Svelte.
 *
 * Every number that reaches a sheet comes from one of those, through `n` and `hx` below (datasheet.test.ts checks).
 * The words around them are the sheet's, in the Service Manual's voice: dry, technical, never explains.
 */
import type { ChipParameter, SoundChipDescriptor } from '../../audio/socket';
import { SOUND_CHIP_DESCS, soundChipRanges } from '../../chips/sound';
import type { VideoChipDescriptor } from '../../chips/video/types';
import { NEBULA_DESCRIPTOR } from '../../chips/video/nebula';
import { PRISM_DESCRIPTOR } from '../../chips/video/prism';
import { CATHODE_DESCRIPTOR } from '../../chips/video/cathode';
import { GLYPH_DESCRIPTOR } from '../../chips/video/glyph';
import { COPPER_DESCRIPTOR } from '../../chips/video/copper';
import { HORIZON_DESCRIPTOR } from '../../chips/video/horizon';
import { SILT_DESCRIPTOR } from '../../chips/video/silt';
import { videoFactoryByte } from '../../chips/video/controls';
import { ROLE_COUNT, SOUND_CHIP_KEYS, VIDEO_CHIP_KEYS } from '../../core/types';
import { UNITS } from '../../core/units';
import { CHIMES, CONSOLES } from '../../data/consoles';
import { PALETTE_MIRRORS, VIDEO_MEMORY, crossBusFor } from '../../data/cross-bus';
import { DAC_BASE, DAC_PAGE, DAC_PAGES, MEM_SIZE, PALETTE_BASE, PALETTE_BYTES, PALETTE_COLOURS, PATCH_A, PATCH_B, PATCH_HALF, REGIONS } from '../../memory/map';
import { soundRevision, videoRevision } from '../../storage/chip-versions';
import { SOUND_CHIPS, VIDEO_CHIPS, bootText, chipAbbr, chipInfo, hackLibrary, type ChipInfo, type ChipKind } from '../bay';
import { factoryByte, spoken } from '../chip-controls';
import { HALF_REGIONS } from './memory';
import { buildDiagram, type Diagram } from './diagram';
import { hx, n } from './format';

export { hx, n, traceNumbers } from './format';

/** Video descriptors by id. The registry builds chips; a sheet only needs what they are. */
export const VIDEO_DESCS: Readonly<Record<number, VideoChipDescriptor>> = Object.fromEntries(
  [NEBULA_DESCRIPTOR, PRISM_DESCRIPTOR, CATHODE_DESCRIPTOR, GLYPH_DESCRIPTOR, COPPER_DESCRIPTOR, HORIZON_DESCRIPTOR, SILT_DESCRIPTOR].map((d) => [d.id, d]),
);

// ── Number formatting: the only ways a number reaches a sheet ──

const span = (a: number, b: number): string => `${hx(a)}–${hx(b - 1)}`;

export type Block =
  | { t: 'p'; text: string }
  | { t: 'list'; items: string[] }
  | { t: 'table'; caption: string; head: string[]; rows: string[][]; note?: string }
  | { t: 'map' }
  | { t: 'diagram' }
  | { t: 'package' };

export interface Section {
  id: string;
  title: string;
  blocks: Block[];
}

export interface MapBar {
  total: number;
  regions: { start: number; end: number; name: string }[];
  /** This chip's own ranges. */
  marks: { start: number; end: number; label: string }[];
}

export interface Sheet {
  kind: ChipKind;
  id: number;
  key: string;
  name: string;
  part: string;
  abbr: string;
  /** Document number, printed in the corner. */
  doc: string;
  revision: number;
  /** Its 23, as the Bay says them. */
  units: string;
  /** The rule of 23. */
  count: number;
  note: string;
  /** Printed on the package, under the part number. */
  dateCode: string;
  /** Package pins, pin 1 first. */
  pins: string[];
  sections: Section[];
  map: MapBar;
  diagram: Diagram;
}

export interface SheetRef {
  kind: ChipKind;
  id: number;
}

/** Every chip that is built, sound first, in the Bay's order. */
export function builtSheets(): SheetRef[] {
  return [
    ...SOUND_CHIPS.filter((c) => !!SOUND_CHIP_DESCS[c.id]).map((c) => ({ kind: 'sound' as const, id: c.id })),
    ...VIDEO_CHIPS.filter((c) => !!VIDEO_DESCS[c.id]).map((c) => ({ kind: 'video' as const, id: c.id })),
  ];
}

const STOP = new Set(['of', 'per', 'the', 'on', 'across', 'a']);
/** Two letters for a unit's pin: the initials of its name, or its first two letters. */
export function pinPrefix(unitName: string): string {
  const words = unitName.toUpperCase().split(/[\s-]+/).filter((w) => w && !STOP.has(w.toLowerCase()));
  return words.length >= 2 ? words[0][0] + words[1][0] : (words[0] ?? 'U').slice(0, 2);
}

function packagePins(unitName: string): string[] {
  const p = pinPrefix(unitName);
  // Twenty-three units, one pin each. The package is the standard 24-pin size; the last has nothing behind it.
  return [...Array.from({ length: UNITS }, (_, i) => `${p}${n(i + 1)}`), 'NC'];
}

function decodeText(p: Pick<ChipParameter, 'decode'>): string {
  return p.decode === 'exp' ? 'Exponential' : p.decode === 'enum' ? 'Select' : p.decode === 'signed' ? 'Signed' : 'Linear';
}
function rangeText(p: Pick<ChipParameter, 'decode' | 'min' | 'max' | 'options'>): string {
  if (p.decode === 'enum' && p.options?.length) return p.options.join(' / ');
  return `${n(p.min)} to ${n(p.max)}`;
}

function pinoutSection(rows: string[][], head: string[], note: string): Section {
  return {
    id: 'pinout',
    title: 'Pin and register description',
    blocks: [
      { t: 'package' },
      {
        t: 'table',
        caption: 'Package pins',
        head: ['Pins', 'Name', 'Function'],
        rows: [],
        note: '',
      },
      { t: 'table', caption: 'Registers', head, rows, note },
    ],
  };
}

function consoleRows(kind: ChipKind, id: number): string[][] {
  return CONSOLES.filter((c) => (kind === 'sound' ? c.sound : c.video) === id).map((c) => {
    const partner = kind === 'sound' ? chipInfo('video', c.video) : chipInfo('sound', c.sound);
    const boot = bootText({ socket: 0, chip: c.sound, soundA: c.sound, soundB: -1, video: c.video });
    const chime = CHIMES[c.chime];
    return [c.name, partner ? `${partner.name} ${partner.part}` : '', boot.sub ?? '', chime ? chime.notes.map(n).join(' ') : ''];
  });
}

function revisionSection(info: ChipInfo, revision: number): Section {
  return {
    id: 'ordering',
    title: 'Ordering information',
    blocks: [
      {
        t: 'table',
        caption: 'Ordering information',
        head: ['Part no.', 'Revision', 'Status'],
        rows: [[info.part, `R${n(revision)}`, 'Not orderable. Supplied.']],
      },
      {
        t: 'table',
        caption: 'Revision history',
        head: ['Revision', 'Date', 'Change'],
        rows: [[`R${n(revision)}`, 'NOT RECORDED', 'Initial release']],
        note: 'A Cartridge that asks for a revision this unit doesn’t have gets the nearest one fitted, and X-Ray says so.',
      },
    ],
  };
}

function mapBar(marks: MapBar['marks']): MapBar {
  return { total: MEM_SIZE, regions: REGIONS.map((r) => ({ start: r.start, end: r.end, name: r.name })), marks };
}

// ── Sound ──

function soundSheet(d: SoundChipDescriptor, info: ChipInfo): Sheet {
  const revision = soundRevision(d.id);
  const [patchA, progA] = soundChipRanges(0);
  const [patchB, progB] = soundChipRanges(1);
  const regions = HALF_REGIONS[d.id] ?? [];
  const aux = d.aux.map((a) => (a === 'dac' ? 'DAC' : 'Noise'));

  const features = [
    `${n(UNITS)} ${info.units}, conserved: claimed, shared and returned, never created or destroyed`,
    `Tick rate ${n(d.tickRate)} Hz`,
    `${n(d.kits.length)} kits: ${d.kits.join(', ')}`,
    d.singleWire ? 'Single-wire output: every role leaves on one wire' : `${n(ROLE_COUNT)} role buses out`,
    aux.length ? `Auxiliary: ${aux.join(', ')}` : 'No auxiliary units',
    ...(d.ownsDacPages ? [`Holds its own DAC pages: captures map onto them, whichever socket it is in`] : []),
    `Fits Sound A or Sound B`,
  ];

  const ratings = [
    ['Units fitted', n(UNITS), n(UNITS), n(UNITS), info.units],
    ['Units per voice, Thin', n(d.tiers.thin), '', '', d.unitName],
    ['Units per voice, Medium', n(d.tiers.medium), '', '', d.unitName],
    ['Units per voice, Full', n(d.tiers.full), '', '', d.unitName],
    ['Keeper reservation', n(d.keeperUnits), '', '', d.unitName],
    ['Units held permanently', n(d.permanentUnits), '', '', d.unitName],
  ];
  const chars = [
    ['Tick rate', n(d.tickRate), 'Hz'],
    ['Pressure stage 1 below', n(d.pressureFree), `free ${d.unitName}s`],
    ['Contact Tick brightness', hx(d.tickBrightness, 2), 'byte'],
    ['Patch stride', n(d.patchTable?.stride ?? 0), 'bytes'],
  ];

  const regs = d.parameters.map((p) => {
    const reset = factoryByte(d.id, p.addr - PATCH_A);
    return [p.label, hx(p.addr), hx(p.addr - PATCH_A + PATCH_B), decodeText(p), rangeText(p), `${hx(reset, 2)} ${spoken(p, reset)}`];
  });

  const patch = d.patchTable;
  const patchRows = patch ? patch.fields.map((f) => [`+${hx(f.offset, 2)}`, f.group || '', f.label, decodeText(f), rangeText(f)]) : [];

  const mem = [
    [span(patchA[0], patchA[1]), n(patchA[1] - patchA[0]), 'Patch half, socket A'],
    [span(patchB[0], patchB[1]), n(patchB[1] - patchB[0]), 'Patch half, socket B'],
    ...regions.map((r) => [`+${hx(r.off, 3)}–+${hx(r.off + r.len - 1, 3)}`, n(r.len), r.name]),
    [span(progA[0], progA[1]), n(progA[1] - progA[0]), 'Tick Programs, socket A'],
    [span(progB[0], progB[1]), n(progB[1] - progB[0]), 'Tick Programs, socket B'],
    ...(d.aux.includes('dac') ? [[span(DAC_BASE, DAC_BASE + DAC_PAGES * DAC_PAGE), n(DAC_PAGES * DAC_PAGE), `DAC memory, ${n(DAC_PAGES)} pages × ${n(DAC_PAGE)}`]] : []),
  ];

  // Built chips only: an ANY row (Mnemosyne, Dust) would otherwise list the second row's empty sockets (28).
  const bus = VIDEO_CHIPS.filter((v) => !!VIDEO_DESCS[v.id])
    .map((v) => ({ v, link: crossBusFor(d.id, v.id) }))
    .filter((x) => x.link)
    .map(({ v, link }) => [
      `${v.name} ${v.part}`,
      link!.kind === 'read' ? 'Reads its memory' : 'Writes for it to read',
      span(link!.start, link!.end),
      n(link!.amount),
    ]);
  const mirrors = PALETTE_MIRRORS.filter((m) => m.sound === d.id).map((m) => {
    const v = chipInfo('video', m.video);
    return [v ? `${v.name} ${v.part}` : '', 'Its colour RAM mirrors this patch table', span(PATCH_A + m.offset, PATCH_A + m.offset + m.bytes), ''];
  });

  const sections: Section[] = [
    {
      id: 'general',
      title: 'General description',
      blocks: [
        { t: 'p', text: `The ${info.part} (${d.name}) is a sound chip for the LSD-23 sound sockets. ${info.note}.` },
        { t: 'p', text: `Its ${n(UNITS)} are ${info.units}. A voice costs ${n(d.tiers.thin)}, ${n(d.tiers.medium)} or ${n(d.tiers.full)} of them, by tier.` },
        { t: 'list', items: features },
      ],
    },
    { id: 'diagram', title: 'Block diagram', blocks: [{ t: 'diagram' }] },
    pinoutSection(regs, ['Register', 'Addr A', 'Addr B', 'Decode', 'Range', 'Reset'], 'Every register is one byte, read through a safe decoder. Any value is legal.'),
    {
      id: 'ratings',
      title: 'Absolute maximum ratings',
      blocks: [
        { t: 'table', caption: 'Absolute maximum ratings', head: ['Parameter', 'Min', 'Typ', 'Max', 'Unit'], rows: ratings },
        { t: 'table', caption: 'Characteristics', head: ['Parameter', 'Value', 'Unit'], rows: chars },
      ],
    },
    ...(patch
      ? [{ id: 'patch', title: 'Patch format', blocks: [{ t: 'table' as const, caption: `Patch fields, ${n(patch.stride)} bytes from +${hx(patch.base, 3)}`, head: ['Offset', 'Group', 'Field', 'Decode', 'Range'], rows: patchRows }] }]
      : []),
    {
      id: 'memory',
      title: 'Memory map',
      blocks: [{ t: 'map' }, { t: 'table', caption: 'Working Memory', head: ['Range', 'Bytes', 'Contents'], rows: mem, note: 'Offsets marked + are from the start of the patch half.' }],
    },
    {
      id: 'laws',
      title: 'Universal laws',
      blocks: [
        {
          t: 'table',
          caption: 'How this chip answers the laws',
          head: ['Law', 'Method'],
          rows: [
            ['Coupling', d.laws.coupling],
            ['Thinning', d.laws.thinning],
            ['Sharing', d.laws.sharing],
            ['Echo', d.laws.echo],
            ['Crunch, low', d.crunchMap.low],
            ['Crunch, high', d.crunchMap.high],
          ],
        },
      ],
    },
    {
      id: 'pairings',
      title: 'Pairings',
      blocks: [
        { t: 'table', caption: 'Cross-Bus', head: ['Video chip', 'Link', 'Range', 'Amount'], rows: [...bus, ...mirrors], note: bus.length + mirrors.length ? '' : 'No Cross-Bus link listed.' },
        { t: 'table', caption: 'Consoles', head: ['Console', 'Video chip', 'Year', 'Chime ratios'], rows: consoleRows('sound', d.id), note: consoleRows('sound', d.id).length ? '' : 'Not part of a named Console.' },
      ],
    },
    {
      id: 'appnotes',
      title: 'Application notes',
      blocks: [{ t: 'table', caption: 'Hack Library', head: ['Technique', 'Note'], rows: hackLibrary(d.id).map((h) => [h.name, h.note]) }],
    },
    revisionSection(info, revision),
  ];

  const sheet: Sheet = {
    kind: 'sound',
    id: d.id,
    key: SOUND_CHIP_KEYS[d.id] ?? d.key,
    name: d.name,
    part: info.part,
    abbr: chipAbbr(info),
    doc: `${info.part}-DS`,
    revision,
    units: info.units,
    count: UNITS,
    note: info.note,
    dateCode: `${n(UNITS)}${n(UNITS)}`,
    pins: packagePins(d.unitName),
    sections,
    map: mapBar([
      { start: patchA[0], end: patchA[1], label: 'Patches A' },
      { start: patchB[0], end: patchB[1], label: 'Patches B' },
      { start: progA[0], end: progB[1], label: 'Programs' },
      ...(d.aux.includes('dac') ? [{ start: DAC_BASE, end: DAC_BASE + DAC_PAGES * DAC_PAGE, label: 'DAC' }] : []),
    ]),
    diagram: buildDiagram({
      kind: 'sound',
      unitName: d.unitName,
      units: UNITS,
      tickRate: d.tickRate,
      tiers: [d.tiers.thin, d.tiers.medium, d.tiers.full],
      aux,
      singleWire: !!d.singleWire,
      roles: ROLE_COUNT,
      tables: [hx(patchA[0]), hx(patchB[0])],
      crossBus: bus.length + mirrors.length > 0,
    }),
  };
  fillPins(sheet, d.unitName);
  return sheet;
}

// ── Video ──

function resolutionText(d: VideoChipDescriptor): string {
  const r = d.resolutionRule;
  return r.kind === 'adaptive' ? 'Adaptive, up to native' : r.kind === 'short-side' ? `${n(r.pixels)} px on the short side` : `${n(r.cells)} cells across the short side`;
}

function videoSheet(d: VideoChipDescriptor, info: ChipInfo): Sheet {
  const revision = videoRevision(d.id);
  const own = VIDEO_MEMORY[d.id];
  const controls = d.controls ?? [];
  const palette: [number, number] = [PALETTE_BASE, PALETTE_BASE + PALETTE_COLOURS * PALETTE_BYTES];
  /** Its Cross-Bus range, when that isn't simply one of its tables or the palettes. */
  const ownRow = own && !d.tables.some((t) => t.start === own[0] && t.end === own[1]) && !(own[0] === palette[0] && own[1] === palette[1]) ? own : null;

  const features = [
    `${n(d.units)} ${info.units}, conserved: claimed, shared and returned, never created or destroyed`,
    `Resolution: ${resolutionText(d)}`,
    `GPU cost: ${d.gpu.replace('-', ' ')}`,
    d.touchGuides ? 'Draws touch guides' : 'No touch guides',
    `${n(d.tables.length)} table${d.tables.length === 1 ? '' : 's'} in Working Memory`,
    'Output passes through Safe Light. No path around it.',
  ];

  const regs = controls.map((p) => {
    const reset = videoFactoryByte(p.addr);
    return [p.label, hx(p.addr), decodeText(p), rangeText(p), `${hx(reset, 2)} ${spoken(p, reset)}`];
  });

  const mem = [
    ...d.tables.map((t) => [span(t.start, t.end), n(t.end - t.start), t.what]),
    ...(ownRow ? [[span(ownRow[0], ownRow[1]), n(ownRow[1] - ownRow[0]), 'What a sound chip on the Cross-Bus reads']] : []),
    ...controls.map((p) => [hx(p.addr), n(1), `Register: ${p.label}`]),
    [span(palette[0], palette[1]), n(palette[1] - palette[0]), `Palettes, Shared Zone: ${n(PALETTE_COLOURS)} × ${n(PALETTE_BYTES)} (read only)`],
  ];

  const bus = SOUND_CHIPS.filter((s) => !!SOUND_CHIP_DESCS[s.id])
    .map((s) => ({ s, link: crossBusFor(s.id, d.id) }))
    .filter((x) => x.link)
    .map(({ s, link }) => [`${s.name} ${s.part}`, link!.kind === 'read' ? 'Reads this chip’s memory' : 'Writes for this chip to read', span(link!.start, link!.end), n(link!.amount)]);
  const mirrors = PALETTE_MIRRORS.filter((m) => m.video === d.id).map((m) => {
    const s = chipInfo('sound', m.sound);
    return [s ? `${s.name} ${s.part}` : '', 'Colour RAM mirrors its patch table', span(PATCH_A + m.offset, PATCH_A + m.offset + m.bytes), ''];
  });

  const sections: Section[] = [
    {
      id: 'general',
      title: 'General description',
      blocks: [
        { t: 'p', text: `The ${info.part} (${d.name}) is a video chip for the LSD-23 video socket. ${info.note}.` },
        { t: 'p', text: `Its ${n(d.units)} are ${info.units}. It receives the world, the Chip Report, its palette and the Crunch level, and returns one image.` },
        { t: 'list', items: features },
      ],
    },
    { id: 'diagram', title: 'Block diagram', blocks: [{ t: 'diagram' }] },
    pinoutSection(regs, ['Register', 'Address', 'Decode', 'Range', 'Reset'], regs.length ? 'Each register is one byte in the chip’s own table, read through a safe decoder.' : 'No user registers. Everything it reads is in its tables.'),
    {
      id: 'ratings',
      title: 'Absolute maximum ratings',
      blocks: [
        { t: 'table', caption: 'Absolute maximum ratings', head: ['Parameter', 'Min', 'Typ', 'Max', 'Unit'], rows: [['Units fitted', n(d.units), n(d.units), n(d.units), info.units]] },
        {
          t: 'table',
          caption: 'Characteristics',
          head: ['Parameter', 'Value'],
          rows: [
            ['Resolution', resolutionText(d)],
            ['GPU cost', d.gpu.replace('-', ' ')],
            ['Touch guides', d.touchGuides ? 'Yes' : 'No'],
          ],
        },
      ],
    },
    {
      id: 'memory',
      title: 'Memory map',
      blocks: [{ t: 'map' }, { t: 'table', caption: 'Working Memory', head: ['Range', 'Bytes', 'Contents'], rows: mem }],
    },
    {
      id: 'laws',
      title: 'Signal mapping',
      blocks: [
        {
          t: 'table',
          caption: 'Chip Report to picture',
          head: ['Input', 'Drawn as'],
          rows: [
            ['Pitch', d.reportMap.pitch],
            ['Loudness', d.reportMap.loudness],
            ['Harshness', d.reportMap.harshness],
            ['Kick', d.reportMap.kick],
            ['Over budget', d.reportMap.overBudget],
            ['Crunch, low', d.crunchMap.low],
            ['Crunch, high', d.crunchMap.high],
          ],
        },
      ],
    },
    {
      id: 'pairings',
      title: 'Pairings',
      blocks: [
        { t: 'table', caption: 'Cross-Bus', head: ['Sound chip', 'Link', 'Range', 'Amount'], rows: [...bus, ...mirrors], note: bus.length + mirrors.length ? '' : 'No Cross-Bus link listed.' },
        { t: 'table', caption: 'Consoles', head: ['Console', 'Sound chip', 'Year', 'Chime ratios'], rows: consoleRows('video', d.id), note: consoleRows('video', d.id).length ? '' : 'Not part of a named Console.' },
      ],
    },
    revisionSection(info, revision),
  ];

  const marks: MapBar['marks'] = d.tables.map((t) => ({ start: t.start, end: t.end, label: 'Tables' }));
  if (ownRow) marks.push({ start: ownRow[0], end: ownRow[1], label: 'Cross-Bus' });
  marks.push({ start: palette[0], end: palette[1], label: 'Palettes' });

  const sheet: Sheet = {
    kind: 'video',
    id: d.id,
    key: VIDEO_CHIP_KEYS[d.id] ?? d.key,
    name: d.name,
    part: info.part,
    abbr: chipAbbr(info),
    doc: `${info.part}-DS`,
    revision,
    units: info.units,
    count: d.units,
    note: info.note,
    dateCode: `${n(d.units)}${n(d.units)}`,
    pins: packagePins(d.unitName),
    sections,
    map: mapBar(marks),
    diagram: buildDiagram({
      kind: 'video',
      unitName: d.unitName,
      units: d.units,
      resolution: resolutionText(d),
      tables: d.tables.map((t) => span(t.start, t.end)),
      controls: controls.map((c) => c.label),
      palette: hx(PALETTE_BASE),
      crossBus: bus.length + mirrors.length > 0,
    }),
  };
  fillPins(sheet, d.unitName);
  return sheet;
}

/** The package-pin table, from the pins themselves. */
function fillPins(sheet: Sheet, unitName: string): void {
  const t = sheet.sections.find((s) => s.id === 'pinout')?.blocks.find((b) => b.t === 'table' && b.caption === 'Package pins');
  if (!t || t.t !== 'table') return;
  const last = sheet.pins.length;
  t.rows = [
    [`1–${n(last - 1)}`, `${sheet.pins[0]}–${sheet.pins[last - 2]}`, `One per ${unitName}. Held high while claimed.`],
    [n(last), sheet.pins[last - 1], 'No internal connection. Do not connect.'],
  ];
}

/** A chip's datasheet, or null when that chip isn't built. */
export function buildSheet(kind: ChipKind, id: number): Sheet | null {
  const info = chipInfo(kind, id);
  if (!info) return null;
  if (kind === 'sound') {
    const d = SOUND_CHIP_DESCS[id];
    return d ? soundSheet(d, info) : null;
  }
  const d = VIDEO_DESCS[id];
  return d ? videoSheet(d, info) : null;
}

/** Every string on a sheet, for search and for tests. */
export function sheetText(s: Sheet): string[] {
  const out = [s.name, s.part, s.doc, s.units, s.note, s.dateCode, `R${n(s.revision)}`, ...s.pins];
  for (const sec of s.sections) {
    out.push(sec.title);
    for (const b of sec.blocks) {
      if (b.t === 'p') out.push(b.text);
      else if (b.t === 'list') out.push(...b.items);
      else if (b.t === 'table') out.push(b.caption, ...b.head, ...b.rows.flat(), b.note ?? '');
    }
  }
  for (const box of s.diagram.boxes) out.push(box.title, ...box.lines);
  for (const w of s.diagram.wires) if (w.label) out.push(w.label);
  for (const m of s.map.marks) out.push(m.label);
  return out.filter(Boolean);
}
