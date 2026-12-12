/**
 * Lore channels (18, D29, D53): eggs stay eggs. Every Operator 24 line is checked against OP24_NEVER, so nothing
 * connects it to touch, the screen or the reader; the Service Manual is checked against the app it describes.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OP24_NEVER, XRAY_LORE_ROWS, SERVICE_MANUAL } from './lore';
import { FAULT_ASIDES, FAULT_CODES, ASIDE_ONE_IN, faultAside, faultMessage, takesAside, SELF_FAULT_ADDR } from '../memory/corruption-faults';
import { bootText, faultText, SOUND_CHIPS, VIDEO_CHIPS } from '../ui/bay';
import { WARRANTY, WARRANTY_RARE, warrantyLine } from '../ui/label';
import { CONSOLES } from './consoles';
import { builtChips } from './dimensions';
import { validateCartridge } from '../storage/cartridge';
import { Kind, SoundChipId, VideoChipId } from '../core/types';
import { PROGRAM_BASE } from '../memory/map';

const manualPath = fileURLToPath(new URL(`../../public/${SERVICE_MANUAL.path}`, import.meta.url));
const manual = readFileSync(manualPath, 'utf8');
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(tr|td|th|li|p|h\d|div)>/g, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&mdash;/g, '-')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ');
const zAt = manual.indexOf('id="appz"');
const body = text(manual.slice(0, zAt));
const appendixZ = text(manual.slice(zAt));

/** Every line in the app that names Operator 24, or 24 next to the 23. */
const op24Lines = (): string[] => {
  const boot = new Set<string>();
  for (const c of CONSOLES) for (const l of bootText({ socket: 0, chip: c.sound, soundA: c.sound, soundB: -1, video: c.video }).lines) boot.add(l);
  for (const l of bootText({ socket: 0, chip: 0, soundA: 0, soundB: -1, video: 0, crash: true }).lines) boot.add(l);
  return [...Object.values(FAULT_ASIDES), ...WARRANTY_RARE, ...XRAY_LORE_ROWS.map(([k, v]) => `${k} ${v}`), ...[...boot].filter((l) => /24/.test(l))];
};

describe('Operator 24 lines', () => {
  it('never connect it to touch, the screen, the reader or anyone asking', () => {
    const lines = op24Lines();
    expect(lines.length).toBeGreaterThan(8);
    for (const l of lines) expect(l, l).not.toMatch(OP24_NEVER);
  });
  it('keep the boot line exactly (D53)', () => {
    const b = bootText({ socket: 0, chip: SoundChipId.Halcyon, soundA: SoundChipId.Halcyon, soundB: -1, video: VideoChipId.Nebula });
    expect(b.lines[b.lines.length - 1]).toMatch(/^OPERATOR 24 \.+ NO RESPONSE$/);
  });
  it('sentences in the Service Manual that mention 24 pass the same check, outside Appendix Z', () => {
    const sentences = body.split(/(?<=[.:])\s+|\s*\|\s*/).filter((s) => /\b24(th)?\b|\$0018|LSD-24/.test(s));
    expect(sentences.length).toBeGreaterThan(5);
    for (const s of sentences) expect(s, s).not.toMatch(OP24_NEVER);
  });
});

describe('fault asides', () => {
  it('come about one fault in 23, fixed by address', () => {
    let n = 0;
    for (let a = 0; a < 0x10000; a++) if (takesAside(a)) n++;
    expect(n / 0x10000).toBeGreaterThan(0.8 / ASIDE_ONE_IN);
    expect(n / 0x10000).toBeLessThan(1.2 / ASIDE_ONE_IN);
    expect(takesAside(0x2044)).toBe(takesAside(0x2044));
  });
  it('read in the house style and fit the fault strip', () => {
    for (const [code, t] of Object.entries(FAULT_ASIDES)) {
      expect(Number(code)).toBeGreaterThanOrEqual(0x10);
      expect(t).toMatch(/^[A-Z0-9 .:$x]+$/);
      expect(t.replace('$ADDR', '$FFFF').length).toBeLessThanOrEqual(42);
    }
  });
  it('the rare self-report reaches the strip', () => {
    expect(faultAside(0x18, SELF_FAULT_ADDR)).toBe('TABLE FAULT AT $0018');
    expect(faultText(0x18, SELF_FAULT_ADDR)).toBe('TABLE FAULT AT $0018');
    expect(faultText(0x18)).toBe('FAULT 0x18: REFER TO APPENDIX Z');
  });
  it('the strip shows Corruption lines with their address, and old single-code calls are unchanged', () => {
    let plain = 0x2000;
    while (takesAside(plain)) plain++;
    expect(faultText(0x1a, plain)).toBe(`VOICE MAP SLIP AT $${plain.toString(16).toUpperCase()}`);
    let slot = PROGRAM_BASE + 7 * 256 + 3;
    while (takesAside(slot)) slot++;
    expect(faultText(0x1c, slot)).toBe('PROGRAM ROT IN SLOT 07');
    let aside = 0x2000;
    while (!takesAside(aside)) aside++;
    expect(faultText(0x1a, aside)).toContain('ENTRY 24 SKIPPED');
    expect(faultText(0x17, aside)).toBe('FAULT 0x17: OPERATOR 24 NOT IN TABLE');
    expect(faultText(0x17, plain)).toBe('FAULT 0x17: CHECK THE WIRING');
    expect(faultText(0x1a)).toBe('FAULT 0x1A');
    expect(faultText(0x05, aside)).toBe('FAULT 0x05: NO AUDIO BUS'); // real faults never take asides
  });
});

describe('Cartridge small print', () => {
  const cart = (seed: number) => validateCartridge({ format: 1, seed, dimension: { slot: seed % 23 }, matter: [{ kind: Kind.Pulsar, nx: (seed % 7) / 10, ny: 0 }], label: { title: '', catalogue: '' } });
  it('prints a rare Operator 24 line on about one label in 23, the same every time', () => {
    let rare = 0;
    const N = 4600;
    for (let s = 1; s <= N; s++) {
      const l = warrantyLine(cart(s));
      expect(warrantyLine(cart(s))).toBe(l);
      if ((WARRANTY_RARE as readonly string[]).includes(l)) rare++;
      else expect(WARRANTY as readonly string[]).toContain(l);
    }
    expect(rare / N).toBeGreaterThan(0.6 / 23);
    expect(rare / N).toBeLessThan(1.4 / 23);
  });
});

describe('Fake Crash boot', () => {
  it('says nothing happened, in under 31 characters a line', () => {
    const b = bootText({ socket: 0, chip: SoundChipId.Halcyon, soundA: SoundChipId.Halcyon, soundB: -1, video: VideoChipId.Nebula, crash: true });
    expect(b.lines[0]).toMatch(/^WARM START \.+ NOTHING HAPPENED$/);
    for (const l of b.lines) expect(l.length).toBeLessThanOrEqual(31);
  });
});

describe('Service Manual (D29)', () => {
  it('ships as a small static file the Service Menu can offer', () => {
    expect(existsSync(manualPath)).toBe(true);
    expect(manual.length).toBeLessThan(40_000);
    expect(SERVICE_MANUAL.fileName).toMatch(/\.html$/);
  });
  it('is self-contained: no scripts, nothing fetched', () => {
    expect(manual).not.toMatch(/<script|<img|<link|<iframe|@import|url\(/i);
    expect(manual).not.toMatch(/(src|href)\s*=\s*"(https?:)?\/\//i);
  });
  it('hides Appendix Z: not in the contents, after the blank pages, signed FT5', () => {
    const toc = manual.slice(manual.indexOf('class="toc"'), manual.indexOf('</ul>'));
    expect(toc).not.toContain('Appendix Z');
    expect(zAt).toBeGreaterThan(manual.lastIndexOf('INTENTIONALLY LEFT BLANK'));
    expect(appendixZ).toContain('Not included in all printings');
    expect(appendixZ).toContain('FT5');
  });
  it('never says the secret out loud, anywhere in it', () => {
    const all = body + appendixZ;
    expect(all).not.toMatch(/24th operator|twenty-fourth operator|you('| a)re (the|operator)|operator is you|player is/i);
  });
  it('has Section 5, which the real audio fault screen refers to, and it matches the app', () => {
    expect(body).toMatch(/5\. Fault codes/);
    expect(body).toContain('FAULT 0x05: NO AUDIO BUS');
    expect(body).toContain(faultText(0x17));
    expect(body).toContain(faultText(0x18));
    for (const f of FAULT_CODES) {
      if (f.code === 0x17 || f.code === 0x18) continue;
      const shown = faultMessage(f.code, 0).replace(/\$[0-9A-F]{4}/, '$hhhh').replace(/SLOT \d\d/, 'SLOT nn');
      expect(body, shown).toContain(shown);
    }
  });
  it('lists every built chip by its real part number', () => {
    // A second-row chip (28) goes into the manual when it's built (design/SECOND-ROW-CHECKLIST.md).
    for (const c of [...SOUND_CHIPS, ...VIDEO_CHIPS].filter((c) => builtChips(c.kind, c.id))) expect(body, c.name).toContain(`${c.part} | ${c.name}`);
  });
  it('is plainly fiction, and names no real company, console or game', () => {
    expect(text(manual)).toMatch(/is a piece of fiction/);
    expect(text(manual)).toMatch(/Your own world is fine/);
    expect(manual).not.toMatch(/\b(Sega|Nintendo|Atari|Commodore|Amiga|Yamaha|Genesis|Mega ?Drive|Game ?Boy|PlayStation|Sony|Texas Instruments|Speak & Spell)\b/i);
  });
});
