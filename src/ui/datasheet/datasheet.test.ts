/**
 * Chip datasheets (D54): every built chip has one, and every number on it comes from the chip's data.
 */
import { describe, expect, it } from 'vitest';
import { SOUND_CHIP_DESCS, soundChipRanges } from '../../chips/sound';
import { hasVideoChip } from '../../chips/video/registry';
import { SoundChipId, VideoChipId, CHIPS_PER_ROW } from '../../core/types';

/** Built chips (both rows, 28): a sheet exists for each, and only for them. */
const builtSound: number[] = Object.values(SoundChipId).filter((id) => !!SOUND_CHIP_DESCS[id]);
const builtVideo: number[] = Object.values(VideoChipId).filter((id) => !!VIDEO_DESCS[id]);
import { UNITS } from '../../core/units';
import { CONSOLES } from '../../data/consoles';
import { PALETTE_MIRRORS, VIDEO_MEMORY, crossBusFor } from '../../data/cross-bus';
import { OP24_NEVER } from '../../data/lore';
import { PATCH_A, PATCH_B, PATCH_HALF } from '../../memory/map';
import { soundRevision, videoRevision, VIDEO_REVISIONS } from '../../storage/chip-versions';
import { SOUND_CHIPS, VIDEO_CHIPS, bootText, hackLibrary } from '../bay';
import { factoryByte, spoken } from '../chip-controls';
import { videoControlsOf, videoFactoryByte } from '../../chips/video/controls';
import { HALF_REGIONS } from './memory';
import { VIDEO_DESCS, buildSheet, builtSheets, hx, sheetText, traceNumbers, type Sheet } from './sheet';

const all = (): Sheet[] => builtSheets().map((r) => buildSheet(r.kind, r.id)!);
const table = (s: Sheet, caption: string) => {
  for (const sec of s.sections) for (const b of sec.blocks) if (b.t === 'table' && b.caption === caption) return b;
  throw new Error(`${s.name}: no table "${caption}"`);
};

/** Every number-looking token in a string: $hex addresses and bytes, then decimals. */
const tokens = (text: string): string[] => text.match(/\$[0-9A-F]+|\d+(?:\.\d+)?/g) ?? [];

/** Numbers that appear in a chip's own data, as text (its descriptor, Bay entry, hacks, Consoles' boot lines). */
function dataTokens(s: Sheet): Set<string> {
  const src: unknown[] = [
    s.kind === 'sound' ? SOUND_CHIP_DESCS[s.id] : VIDEO_DESCS[s.id],
    (s.kind === 'sound' ? SOUND_CHIPS : VIDEO_CHIPS).find((c) => c.id === s.id),
    s.kind === 'sound' ? hackLibrary(s.id) : [],
    s.kind === 'sound' ? HALF_REGIONS[s.id] : [],
    CONSOLES.filter((c) => (s.kind === 'sound' ? c.sound : c.video) === s.id).map((c) => bootText({ socket: 0, chip: c.sound, soundA: c.sound, soundB: -1, video: c.video }).sub),
  ];
  const out = new Set<string>();
  for (const x of src) for (const t of tokens(JSON.stringify(x) ?? '')) out.add(t);
  // Decoded factory values, as the Chip panel speaks them.
  if (s.kind === 'sound') for (const p of SOUND_CHIP_DESCS[s.id]!.parameters) for (const t of tokens(spoken(p, factoryByte(s.id, p.addr - PATCH_A)))) out.add(t);
  else for (const p of VIDEO_DESCS[s.id].controls ?? []) for (const t of tokens(spoken(p, videoFactoryByte(p.addr)))) out.add(t);
  return out;
}

describe('datasheets', () => {
  it('every built chip has a sheet, in the Bay’s order', () => {
    const built = [
      ...SOUND_CHIPS.filter((c) => SOUND_CHIP_DESCS[c.id]).map((c) => `sound:${c.id}`),
      ...VIDEO_CHIPS.filter((c) => hasVideoChip(c.id)).map((c) => `video:${c.id}`),
    ];
    expect(builtSheets().map((r) => `${r.kind}:${r.id}`)).toEqual(built);
    // The whole first row, and no catalogued chip that isn't built (28: the second row's empty sockets have no sheet).
    expect(built.length).toBeGreaterThanOrEqual(2 * CHIPS_PER_ROW);
    expect(built.length).toBe(builtSound.length + builtVideo.length);
    for (const id of Object.values(SoundChipId)) if (!SOUND_CHIP_DESCS[id]) expect(buildSheet('sound', id), `sound ${id}`).toBeNull();
    for (const s of all()) {
      expect(s, `${s.kind} ${s.id}`).toBeTruthy();
      const info = (s.kind === 'sound' ? SOUND_CHIPS : VIDEO_CHIPS).find((c) => c.id === s.id)!;
      expect(s.part).toBe(info.part);
      expect(s.name).toBe(info.name);
      expect(s.units).toBe(info.units);
    }
  });

  it('video descriptors are the ones the chips carry', () => {
    for (const c of VIDEO_CHIPS.filter((v) => hasVideoChip(v.id))) {
      const d = VIDEO_DESCS[c.id];
      expect(d.id).toBe(c.id);
      expect(d.name).toBe(c.name);
      expect(VIDEO_REVISIONS[c.id]).toBe(d.revision);
      expect(d.controls ?? []).toEqual(videoControlsOf(c.id));
    }
  });

  it('every number on a sheet comes from data', () => {
    for (const r of builtSheets()) {
      const { result: s, printed } = traceNumbers(() => buildSheet(r.kind, r.id)!);
      const fromData = dataTokens(s);
      const allowed = new Set([...printed].flatMap(tokens).concat([...fromData]));
      // The package's date code is the rule of 23, printed twice, as a date code is (year, week).
      expect(s.dateCode).toBe(`${UNITS}${UNITS}`);
      for (const text of sheetText(s).filter((x) => x !== s.dateCode)) for (const t of tokens(text)) expect(allowed.has(t), `${s.name}: "${t}" in "${text}"`).toBe(true);
    }
  });

  it('registers are the descriptor’s, at its addresses, with factory resets', () => {
    for (const s of all()) {
      const regs = table(s, 'Registers');
      if (s.kind === 'sound') {
        const d = SOUND_CHIP_DESCS[s.id]!;
        expect(regs.rows.map((row) => row[0])).toEqual(d.parameters.map((p) => p.label));
        expect(regs.rows.map((row) => row[1])).toEqual(d.parameters.map((p) => hx(p.addr)));
        expect(regs.rows.map((row) => row[2])).toEqual(d.parameters.map((p) => hx(p.addr - PATCH_A + PATCH_B)));
        d.parameters.forEach((p, i) => expect(regs.rows[i][5]).toBe(`${hx(factoryByte(s.id, p.addr - PATCH_A), 2)} ${spoken(p, factoryByte(s.id, p.addr - PATCH_A))}`));
        if (d.patchTable) expect(table(s, `Patch fields, ${d.patchTable.stride} bytes from +${hx(d.patchTable.base, 3)}`).rows.length).toBe(d.patchTable.fields.length);
      } else {
        const d = VIDEO_DESCS[s.id];
        expect(regs.rows.map((row) => row[1])).toEqual((d.controls ?? []).map((p) => hx(p.addr)));
      }
    }
  });

  it('its 23 and its revision', () => {
    for (const s of all()) {
      expect(s.count).toBe(UNITS);
      expect(table(s, 'Absolute maximum ratings').rows[0].slice(1, 4)).toEqual([String(UNITS), String(UNITS), String(UNITS)]);
      expect(s.revision).toBe(s.kind === 'sound' ? soundRevision(s.id) : videoRevision(s.id));
      expect(table(s, 'Ordering information').rows[0][1]).toBe(`R${s.revision}`);
      if (s.kind === 'sound') {
        const d = SOUND_CHIP_DESCS[s.id]!;
        const rows = table(s, 'Absolute maximum ratings').rows;
        expect(rows.slice(1, 4).map((row) => Number(row[1]))).toEqual([d.tiers.thin, d.tiers.medium, d.tiers.full]);
        expect(Number(rows[4][1])).toBe(d.keeperUnits);
      }
    }
  });

  it('memory map: the layout’s tables fit their half, in order, and agree with the descriptor’s patch table', () => {
    for (const id of builtSound) {
      const regions = HALF_REGIONS[id]!;
      expect(regions.length, `chip ${id}`).toBeGreaterThan(2);
      let end = 0;
      for (const r of regions) {
        expect(r.off, `chip ${id} ${r.name}`).toBeGreaterThanOrEqual(end);
        expect(r.len).toBeGreaterThan(0);
        end = r.off + r.len;
      }
      expect(end).toBeLessThanOrEqual(PATCH_HALF);
      const pt = SOUND_CHIP_DESCS[id]!.patchTable;
      const patches = regions.find((r) => r.name.startsWith('Patches'))!;
      if (pt) {
        expect(patches.off).toBe(pt.base);
        expect(patches.len % pt.stride).toBe(0);
      }
      const s = buildSheet('sound', id)!;
      const mem = table(s, 'Working Memory').rows.map((row) => row[0]);
      for (const [a, b] of [...soundChipRanges(0), ...soundChipRanges(1)]) expect(mem).toContain(`${hx(a)}–${hx(b - 1)}`);
    }
    for (const id of builtVideo) {
      const s = buildSheet('video', id)!;
      const mem = table(s, 'Working Memory').rows.map((row) => row[0]);
      for (const t of VIDEO_DESCS[id].tables) expect(mem).toContain(`${hx(t.start)}–${hx(t.end - 1)}`);
      const own = VIDEO_MEMORY[id]!;
      expect(mem).toContain(`${hx(own[0])}–${hx(own[1] - 1)}`);
    }
  });

  it('Cross-Bus and Console pairings are the tables’ rows', () => {
    for (const s of all()) {
      const bus = table(s, 'Cross-Bus').rows;
      const links =
        s.kind === 'sound'
          ? VIDEO_CHIPS.filter((v) => builtVideo.includes(v.id) && crossBusFor(s.id, v.id)).length + PALETTE_MIRRORS.filter((m) => m.sound === s.id).length
          : SOUND_CHIPS.filter((c) => builtSound.includes(c.id) && crossBusFor(c.id, s.id)).length + PALETTE_MIRRORS.filter((m) => m.video === s.id).length;
      expect(bus.length, s.name).toBe(links);
      const consoles = CONSOLES.filter((c) => (s.kind === 'sound' ? c.sound : c.video) === s.id).map((c) => c.name);
      expect(table(s, 'Consoles').rows.map((row) => row[0])).toEqual(consoles);
    }
    // Spot checks against the pack: Halcyon's colour RAM mirror on Prism, Psalm writing for Glyph.
    expect(table(buildSheet('video', VideoChipId.Prism)!, 'Cross-Bus').rows.some((r) => r[0].startsWith('Halcyon'))).toBe(true);
    expect(table(buildSheet('sound', SoundChipId.Psalm)!, 'Cross-Bus').rows.find((r) => r[0].startsWith('Glyph'))?.[1]).toMatch(/Writes/);
  });

  it('package, diagram and map are drawn from the sheet', () => {
    for (const s of all()) {
      expect(s.pins.length).toBe(UNITS + 1);
      expect(new Set(s.pins.slice(0, UNITS)).size).toBe(UNITS);
      const core = s.diagram.boxes.find((b) => b.id === 'core')!;
      expect(core.cells).toBe(UNITS);
      const ids = new Set(s.diagram.boxes.map((b) => b.id));
      for (const w of s.diagram.wires) {
        expect(ids.has(w.from) && ids.has(w.to), `${s.name} ${w.from}→${w.to}`).toBe(true);
        for (const [x, y] of w.pts) expect(x >= 0 && x <= s.diagram.w && y >= 0 && y <= s.diagram.h).toBe(true);
      }
      for (const b of s.diagram.boxes) {
        expect(b.x + b.w).toBeLessThanOrEqual(s.diagram.w);
        expect(b.y + b.h).toBeLessThanOrEqual(s.diagram.h);
        for (const line of [b.title, ...b.lines]) expect(line.length * 6.4 + 8, `${s.name} "${line}"`).toBeLessThanOrEqual(b.w);
      }
      expect(s.diagram.summary.length).toBeGreaterThan(20);
      for (const m of s.map.marks) expect(m.end).toBeGreaterThan(m.start);
    }
    const tw = buildSheet('sound', SoundChipId.TinWhisker)!;
    expect(tw.diagram.boxes.find((b) => b.id === 'bus')!.title).toBe('ONE WIRE');
  });

  it('lore stays put: nothing says Operator 24, and the spare pin is plain', () => {
    for (const s of all()) {
      for (const t of sheetText(s)) expect(t).not.toMatch(/OPERATOR\s*24|OP\s*24|SOCKET\s*24/i);
      const pins = table(s, 'Package pins').rows;
      const spare = pins[pins.length - 1];
      expect(spare.join(' ')).not.toMatch(OP24_NEVER);
    }
  });
});
