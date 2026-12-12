import { describe, it, expect } from 'vitest';
import { Intent, SH, OF, OE, SNAP_HEADER, OBJ_STRIDE, SNAP_SIZE } from '../core/protocol';
import { Kind, Flag } from '../core/types';
import { Visitor } from '../governor/vocab';
import { readTarget, ringItems, toggleIntent, stepIntent, actionIntent, applyLocal, targetName, toggleOn, toggleBlipPos, Field, RATE_NAMES, PATCH_NAMES, TRIM_MAX } from './inspector';
import { createBlipper, blipDegree, panAt, BLIP_MIN_GAP_MS } from './blip';
import { degreeName, degreeSemitones, tideName } from './music';
import { styleVars, DEFAULT_SETTINGS } from './settings';

function snapWith(objs: { id: number; kind: number; x?: number; y?: number; flags?: number; e?: Record<number, number> }[], anchor = -1): Float64Array {
  const s = new Float64Array(SNAP_SIZE);
  s[SH.seq] = 1;
  s[SH.objectCount] = objs.length;
  s[SH.anchorId] = anchor;
  objs.forEach((o, i) => {
    const b = SNAP_HEADER + i * OBJ_STRIDE;
    s[b + OF.id] = o.id;
    s[b + OF.kind] = o.kind;
    s[b + OF.x] = o.x ?? 0;
    s[b + OF.y] = o.y ?? 0;
    s[b + OF.radius] = 0.03;
    s[b + OF.flags] = o.flags ?? 0;
    for (const [k, v] of Object.entries(o.e ?? {})) s[b + Number(k)] = v;
  });
  return s;
}

describe('Inspector model', () => {
  const snap = snapWith(
    [
      { id: 7, kind: Kind.Pulsar, x: 0.1, y: 0.2, e: { [OE.pulsar.rate]: 3, [OE.pulsar.trim]: 0.004 } },
      { id: 9, kind: Kind.String, x: -0.2, y: 0, e: { [OE.string.x2]: 0.2, [OE.string.y2]: 0.1, [OE.string.tension]: 0.5 } },
      { id: 11, kind: Kind.Mass, flags: Flag.Immortal },
      { id: 12, kind: Kind.Visitor, e: { [OE.visitor.type]: Visitor.Oracle } },
      { id: 13, kind: Kind.Visitor, e: { [OE.visitor.type]: Visitor.Saucer } },
      { id: 14, kind: Kind.Void },
    ],
    7,
  );

  it('reads a live target from the snapshot (String centred on its midpoint), null when gone', () => {
    const p = readTarget(snap, 7)!;
    expect(p).toMatchObject({ id: 7, kind: Kind.Pulsar, rate: 3, trim: 0.004, anchor: true, x: 0.1, y: 0.2, patch: -1 });
    const s = readTarget(snap, 9)!;
    expect(s.tension).toBe(0.5);
    expect(s.x).toBeCloseTo(0);
    expect(s.y).toBeCloseTo(0.05);
    expect(readTarget(snap, 999)).toBeNull();
  });

  it('offers the right items per kind', () => {
    const ids = (id: number): string[] => ringItems(readTarget(snap, id)!).map((i) => i.id);
    // The anchor has no PATCH (ticket #0322): it plays the kit's drums, each its own recipe.
    expect(ids(7)).toEqual(['rate', 'trim', 'lock', 'mute', 'delete']);
    expect(ids(9)).toEqual(['tension', 'snap', 'patch', 'lock', 'mute', 'immortal', 'delete']);
    expect(ids(11)).toEqual(['radius', 'snap', 'patch', 'lock', 'mute', 'immortal', 'delete']);
    expect(ids(14)).toEqual(['radius', 'immortal', 'delete']);
    expect(ids(12)).toEqual(['undo', 'pin', 'seed', 'dismiss']); // the Oracle
    expect(ids(13)).toEqual(['pin', 'seed', 'dismiss']);
    const p = ringItems(readTarget(snap, 7)!);
    expect(p.find((i) => i.id === 'rate')!.value).toBe(RATE_NAMES[3]);
    expect(p.find((i) => i.id === 'mute')!.spoken).toMatch(/anchor/);
    expect(ringItems(readTarget(snap, 11)!).find((i) => i.id === 'immortal')!.on).toBe(true);
  });

  it('rule 11: SIZE steps a Mass or Void radius (the touch way to wheel over it); SNAP off is the touch way to hold Shift', () => {
    const m = readTarget(snap, 11)!;
    const size = ringItems(m).find((i) => i.id === 'radius')!;
    expect(size.label).toBe('SIZE');
    expect(size.value).toBe('3');
    expect(stepIntent(m, 'radius', 1)).toEqual([Intent.setObjectValue, 11, Field.radius, 0.04]);
    expect(stepIntent(m, 'radius', -1)).toEqual([Intent.setObjectValue, 11, Field.radius, 0.02]);
    m.radius = 0.02;
    expect(stepIntent(m, 'radius', -1)).toBeNull();
    m.radius = 0.14;
    expect(stepIntent(m, 'radius', 1)).toBeNull();
    const v = readTarget(snap, 14)!;
    v.radius = 0.1;
    expect(stepIntent(v, 'radius', 1)).toBeNull();
    expect(stepIntent(v, 'radius', -1)).toEqual([Intent.setObjectValue, 14, Field.radius, 0.09]);
    const call = stepIntent(v, 'radius', -1)!;
    applyLocal(v, call);
    expect(v.radius).toBe(0.09);
    // SNAP shows on by default; toggling sets Flag.NoSnap, and again clears it.
    const s = readTarget(snap, 9)!;
    expect(ringItems(s).find((i) => i.id === 'snap')!.on).toBe(true);
    const off = toggleIntent(s, 'snap')!;
    expect(off).toEqual([Intent.setObjectValue, 9, Field.flagSet, Flag.NoSnap]);
    applyLocal(s, off);
    expect(ringItems(s).find((i) => i.id === 'snap')!.on).toBe(false);
    expect(toggleIntent(s, 'snap')).toEqual([Intent.setObjectValue, 9, Field.flagClear, Flag.NoSnap]);
    // The SNAP blip follows its state, like every Toggle: up a fifth turning on, back down turning off (degree +4, −3).
    expect(toggleOn(s, 'snap')).toBe(false);
    expect(blipDegree(toggleBlipPos(s, 'snap'))).toBe(4); // NoSnap set: this tap turns SNAP on
    applyLocal(s, toggleIntent(s, 'snap')!);
    expect(toggleOn(s, 'snap')).toBe(true);
    expect(blipDegree(toggleBlipPos(s, 'snap'))).toBe(-3); // this tap turns it off
    // The others read their own flag the same way.
    for (const id of ['lock', 'mute', 'immortal'] as const) {
      const before = toggleBlipPos(s, id);
      expect(toggleOn(s, id)).toBe(ringItems(s).find((i) => i.id === id)!.on);
      applyLocal(s, toggleIntent(s, id)!);
      expect(toggleBlipPos(s, id)).not.toBe(before);
      applyLocal(s, toggleIntent(s, id)!);
    }
    // Pulsars and Voids never ring-capture, so they offer no SNAP.
    expect(ringItems(readTarget(snap, 7)!).some((i) => i.id === 'snap')).toBe(false);
    expect(ringItems(v).some((i) => i.id === 'snap')).toBe(false);
  });

  it('a Pulsar that is not the anchor keeps PATCH; the anchor (by id or by flag) has none', () => {
    const other = readTarget(snap, 7)!;
    other.anchor = false;
    expect(ringItems(other).map((i) => i.id)).toEqual(['rate', 'trim', 'patch', 'lock', 'mute', 'delete']);
    const flagged = readTarget(snapWith([{ id: 3, kind: Kind.Pulsar, flags: Flag.Anchor }]), 3)!;
    expect(flagged.anchor).toBe(true);
    expect(ringItems(flagged).some((i) => i.id === 'patch')).toBe(false);
  });

  it('toggles set/clear flags through setObjectValue fields 4/5', () => {
    const m = readTarget(snap, 11)!;
    expect(toggleIntent(m, 'immortal')).toEqual([Intent.setObjectValue, 11, Field.flagClear, Flag.Immortal]);
    expect(toggleIntent(m, 'lock')).toEqual([Intent.setObjectValue, 11, Field.flagSet, Flag.PitchLocked]);
    expect(toggleIntent(m, 'mute')).toEqual([Intent.setObjectValue, 11, Field.flagSet, Flag.Muted]);
    const call = toggleIntent(m, 'lock')!;
    applyLocal(m, call);
    expect(m.flags & Flag.PitchLocked).toBeTruthy();
    expect(toggleIntent(m, 'lock')).toEqual([Intent.setObjectValue, 11, Field.flagClear, Flag.PitchLocked]);
    expect(toggleIntent(m, 'delete')).toBeNull();
  });

  it('steps rate (wrapping dial), trim (±1% clamp), tension and patch', () => {
    const p = readTarget(snap, 7)!;
    expect(stepIntent(p, 'rate', 1)).toEqual([Intent.setObjectValue, 7, Field.rate, 4]);
    p.rate = 7;
    expect(stepIntent(p, 'rate', 1)).toEqual([Intent.setObjectValue, 7, Field.rate, 0]);
    expect(stepIntent(p, 'trim', 1)).toEqual([Intent.setObjectValue, 7, Field.trim, 0.005]);
    p.trim = TRIM_MAX;
    expect(stepIntent(p, 'trim', 1)).toBeNull();
    expect(stepIntent(p, 'trim', -30)).toEqual([Intent.setObjectValue, 7, Field.trim, -TRIM_MAX]);
    const s = readTarget(snap, 9)!;
    expect(stepIntent(s, 'tension', 1)).toEqual([Intent.setObjectValue, 9, Field.tension, 0.55]);
    s.tension = 1;
    expect(stepIntent(s, 'tension', 1)).toBeNull();
    const m = readTarget(snap, 11)!;
    expect(stepIntent(m, 'patch', 1)).toEqual([Intent.setObjectValue, 11, Field.patch, 0]);
    expect(stepIntent(m, 'patch', -1)).toEqual([Intent.setObjectValue, 11, Field.patch, 7]);
    applyLocal(m, stepIntent(m, 'patch', 2)!);
    expect(m.patch).toBe(1);
    expect(ringItems(m).find((i) => i.id === 'patch')!.value).toBe(PATCH_NAMES[2]);
    expect(ringItems(m, false, ['OWN', 'A', 'B']).find((i) => i.id === 'patch')!.value).toBe('B');
  });

  it('delete and Oracle undo; delete arms before it fires', () => {
    const m = readTarget(snap, 11)!;
    expect(ringItems(m, false).find((i) => i.id === 'delete')!.confirm).toBeFalsy();
    expect(ringItems(m, true).find((i) => i.id === 'delete')!.confirm).toBe(true);
    expect(actionIntent(m, 'delete')).toEqual([Intent.deleteObject, 11, 0, 0]);
    expect(actionIntent(readTarget(snap, 12)!, 'undo')).toEqual([Intent.undoOracle]);
  });

  it('never names a Visitor outside X-Ray', () => {
    const o = readTarget(snap, 12)!;
    expect(targetName(o)).toBe('');
    expect(targetName(o, true)).toBe('ORACLE');
    expect(targetName(readTarget(snap, 7)!)).toBe('ANCHOR');
  });
});

describe('controls that sound (uiBlip)', () => {
  it('quantises position to a signed degree', () => {
    expect(blipDegree(0)).toBe(-7);
    expect(blipDegree(0.5)).toBe(0);
    expect(blipDegree(1)).toBe(7);
    expect(blipDegree(1.7)).toBe(7);
    expect(blipDegree(NaN)).toBe(-7);
    expect(blipDegree(1, 4)).toBe(2);
    expect(panAt(0, 400)).toBe(-1);
    expect(panAt(300, 400)).toBe(0.5);
    expect(panAt(10, 0)).toBe(0);
  });

  it('sends at most one blip per control per 60 ms, only when the degree changes', () => {
    const sent: number[][] = [];
    const b = createBlipper((d, s, p) => void sent.push([d, s, p]));
    const k = {};
    expect(b.blip(k, 0.5, 0, {}, 0)).toBe(true);
    expect(b.blip(k, 0.51, 0, {}, 100)).toBe(false); // same degree
    expect(b.blip(k, 0.6, 0, {}, 110)).toBe(true); // new degree, gap ok
    expect(b.blip(k, 0.8, 0, {}, 110 + BLIP_MIN_GAP_MS - 1)).toBe(false); // too soon
    expect(b.blip(k, 0.8, 0, {}, 110 + BLIP_MIN_GAP_MS)).toBe(true);
    // Another control has its own limiter.
    expect(b.blip('other', 0.8, 0.5, {}, 171)).toBe(true);
    // Buttons force a blip on the same degree, still rate-limited.
    expect(b.blip('btn', 0.5, 0, { force: true }, 0)).toBe(true);
    expect(b.blip('btn', 0.5, 0, { force: true }, 30)).toBe(false);
    expect(b.blip('btn', 0.5, 0, { force: true }, 61)).toBe(true);
    expect(sent[0]).toEqual([0, 0.32, 0]);
    expect(sent[3][2]).toBe(0.5);
    // A fast drag across the whole slider in 1 s can't exceed 1000/60 blips.
    const many: number[][] = [];
    const c = createBlipper((d) => void many.push([d]));
    for (let t = 0; t <= 1000; t += 4) c.blip('s', t / 1000, 0, { steps: 200 }, t);
    expect(many.length).toBeLessThanOrEqual(Math.ceil(1000 / BLIP_MIN_GAP_MS) + 1);
  });
});

describe('music readouts', () => {
  it('names degrees in key and scale, from the Tide root', () => {
    expect(degreeName(0, 0, 0)).toBe('C');
    expect(degreeName(2, 0, 0)).toBe('E');
    expect(degreeName(-1, 0, 0)).toBe('B');
    expect(degreeName(7, 9, 1)).toBe('A'); // an octave up in A minor
    expect(degreeName(1, 9, 7)).toBe('C'); // A minor pentatonic: A C D E G
    expect(degreeSemitones(0, 0, 5)).toBe(5);
    expect(degreeName(0, 0, 0, 7)).toBe('G'); // Tide on V
    expect(tideName(2, 5)).toBe('G');
    expect(tideName(0, -2)).toBe('A#');
  });
});

describe('settings scale the UI', () => {
  it('maps glyph size and high contrast to the root style', () => {
    expect(styleVars({ ...DEFAULT_SETTINGS })).toBe('--glyph-scale:1;--contrast:0');
    expect(styleVars({ ...DEFAULT_SETTINGS, glyphScale: 2, highContrast: true })).toBe('--glyph-scale:2;--contrast:1');
    expect(styleVars({ ...DEFAULT_SETTINGS, glyphScale: 9 })).toBe('--glyph-scale:2;--contrast:0');
  });
});
