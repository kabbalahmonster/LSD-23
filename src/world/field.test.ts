/**
 * Navigable space, sim side (26, N1): the field. Opening and closing it, the Edges law at its bounds, Wrap across the
 * seam for every kind, and a SimCore run with matter in an outer tile. Identity at tiles = 1 is every other world
 * and sim test, untouched.
 */
import { describe, it, expect } from 'vitest';
import { Kind, Flag, Edges, Law } from '../core/types';
import { Evt, Intent, IF, INTENT_SLOT, SH, SNAP_SIZE } from '../core/protocol';
import { TripleBuffer } from '../core/channels';
import { ringSpacing } from '../core/units';
import { worldHarness, coreHarness, SR } from './test-harness';
import { farthestCorner } from './reflow';

const W = 16 / 9;
const H1 = 1;

function openField(o: { edges?: Edges } = {}) {
  const H = worldHarness({ w: W, h: H1 });
  H.laws({ edges: o.edges ?? Edges.Wrap });
  H.world.refreshTables();
  expect(H.world.setField(3)).toBe(true);
  return H;
}

const rec = new Float64Array(INTENT_SLOT);
function intent(H: ReturnType<typeof worldHarness>, code: number, time: number, p: number[], handle = 1): void {
  rec.fill(0);
  rec[IF.type] = code;
  rec[IF.time] = time;
  rec[IF.source] = 0;
  rec[IF.handle] = handle;
  for (let i = 0; i < p.length; i++) rec[IF.p0 + i] = p[i];
  H.world.beginStep(H.t, H.t + H.step);
  H.world.applyIntent(code, rec, 0, time);
  H.world.step();
  H.world.flushDead(H.t + H.step);
  H.t += H.step;
}

describe('the field opens and closes', () => {
  it('opening makes the bounds tiles × the home screen, centred on it; nothing moves', () => {
    const H = worldHarness({ w: W, h: H1 });
    const m = H.world.createMass(0.3, 0.2, 0.03, 0, 0, false)!;
    expect(H.world.fieldW).toBe(W);
    expect(H.world.setField(3)).toBe(true);
    expect(H.world.tiles).toBe(3);
    expect(H.world.fieldW).toBeCloseTo(3 * W, 12);
    expect(H.world.fieldH).toBe(3);
    expect(H.world.w).toBe(W); // the home screen is unchanged
    expect(m.x).toBe(0.3);
    expect(m.y).toBe(0.2);
    expect(H.world.setField(3)).toBe(false);
    // Tiles are odd (the home screen is the centre tile), 1 to 5.
    expect(H.world.setField(2)).toBe(true);
    expect(H.world.tiles).toBe(1);
    H.world.setField(99);
    expect(H.world.tiles).toBe(5);
    H.world.setField(NaN);
    expect(H.world.tiles).toBe(1);
  });

  it('closing pushes matter outside the home screen back in (the resize reflow); nothing is destroyed', () => {
    const H = worldHarness({ w: W, h: H1 });
    H.world.setField(3);
    const m = H.world.createMass(2, 1.2, 0.03, 0, 0, false)!;
    m.flags |= Flag.Free;
    const p = H.world.createPulsar(-2.2, 0, -1, 0)!;
    H.world.setField(1);
    expect(m.gone).toBe(false);
    expect(m.x).toBeCloseTo(W / 2 - 0.03, 9);
    expect(m.y).toBeCloseTo(0.5 - 0.03, 9);
    expect(p.x).toBeCloseTo(-W / 2 + p.radius, 9);
  });

  it('a screen change keeps the tiles: the field is tiles × the new home', () => {
    const H = worldHarness({ w: W, h: H1 });
    H.world.setField(3);
    const m = H.world.createMass(2.4, 0, 0.03, 0, 0, false)!;
    H.world.setScreen(1, 2);
    expect(H.world.fieldW).toBe(3);
    expect(H.world.fieldH).toBe(6);
    expect(m.x).toBeCloseTo(1.5 - 0.03, 9); // pushed inside the new field, not the new home
  });

  it('a ring reaches and fades in an outer tile exactly as at Home', () => {
    const H = openField();
    const home = H.world.spawnPulse(0.1, 0.2, 1, 0, 0, -1, 0, true)!;
    const right = H.world.spawnPulse(W + 0.1, 0.2, 1, 0, 0, -1, 0, true)!;
    const up = H.world.spawnPulse(0.1, 1.2, 1, 0, 0, -1, 0, true)!;
    expect(home.rMax).toBeCloseTo(farthestCorner(0.1, 0.2, W, H1), 9);
    expect(right.rMax).toBeCloseTo(home.rMax, 9);
    expect(up.rMax).toBeCloseTo(home.rMax, 9);
  });
});

describe('Edges at the field bounds', () => {
  it('Reflect: a Mass flies through the home edge and bounces off the field wall', () => {
    const H = openField({ edges: Edges.Reflect });
    const m = H.world.createMass(W / 2 - 0.1, 0, 0.03, 0, 0, false)!;
    m.flags |= Flag.Free;
    m.vx = 1.5;
    H.run(SR * 0.5);
    expect(m.x).toBeGreaterThan(W / 2); // past the home edge
    expect(H.events.some((e) => e.type === Evt.edgeHit && e.id === m.id)).toBe(false);
    H.run(SR * 2.2);
    const hit = H.events.find((e) => e.type === Evt.edgeHit && e.id === m.id)!;
    expect(hit).toBeDefined();
    expect(hit.x).toBeGreaterThan(1.5 * W - 0.1);
  });
});

describe('Wrap across the field seam', () => {
  const E = (H: ReturnType<typeof worldHarness>) => H.world.fieldW / 2;

  it('Masses and Sparks cross the seam to the far side', () => {
    const H = openField();
    const m = H.world.createMass(E(H) - 0.02, 0, 0.02, 0, 0, false)!;
    m.flags |= Flag.Free;
    m.vx = 1;
    H.run(SR * 0.2);
    expect(m.x).toBeLessThan(-E(H) + 0.3);
    expect(m.x).toBeGreaterThan(-E(H));
    const n = H.world.createSparks(0, 1.48, 0, 1, 1, H.t);
    expect(n).toBe(1);
  });

  it('Masses either side of the seam pull, collide and steer the short way round', () => {
    const H = openField();
    const a = H.world.createMass(E(H) - 0.03, 0, 0.03, 0, 0, false)!;
    const b = H.world.createMass(-E(H) + 0.04, 0, 0.03, 0, 0, false)!;
    a.flags |= Flag.Free;
    b.flags |= Flag.Free;
    a.vx = 0.4;
    H.run(SR * 0.5);
    expect(H.events.some((e) => (e.type === Evt.collision || e.type === Evt.fuse) && (e.id === a.id || e.id === b.id))).toBe(true);
  });

  it('a String drawn across the seam lies the short way round and is plucked there', () => {
    const H = openField();
    const s = H.world.createString(E(H) - 0.05, 0, -E(H) + 0.05, 0, 0)!;
    expect(Math.abs(s.x2 - s.x)).toBeCloseTo(0.1, 9);
    const mid = (s.x + s.x2) / 2;
    expect(Math.abs(mid)).toBeLessThanOrEqual(E(H) + 1e-9);
    // A vertical one at the seam, crossed by a Mass going round.
    const v = H.world.createString(E(H) - 0.01, -0.2, E(H) - 0.01, 0.2, 0)!;
    const m = H.world.createMass(-E(H) + 0.1, 0, 0.02, 0, 0, false)!;
    m.flags |= Flag.Free;
    m.vx = -1;
    H.run(SR * 0.3);
    expect(H.events.some((e) => e.type === Evt.strike && e.id === v.id && e.other === m.id)).toBe(true);
  });

  it("a Stream's points wrap, and a finger crossing the seam doesn't fling its head across the field", () => {
    const H = openField();
    intent(H, Intent.beginStream, H.t, [E(H) - 0.02, 0, 0]);
    const s = H.world.allBodies().find((b) => b.kind === Kind.Stream && !b.gone)!;
    expect(s).toBeDefined();
    for (let i = 1; i <= 6; i++) intent(H, Intent.extendStream, H.t, [((E(H) - 0.02 + 0.01 * i + E(H)) % (2 * E(H))) - E(H), 0]);
    expect(Math.abs(s.vx)).toBeLessThan(2);
    const pts = s.points!;
    for (let k = 0; k < s.pointCount; k++) {
      const i = (s.head - k + 64) % 64;
      expect(Math.abs(pts[i * 2])).toBeLessThanOrEqual(E(H) + 1e-9);
    }
    // A point pushed past the edge comes back on the other side.
    const i0 = (s.head - 1 + 64) % 64;
    pts[i0 * 2] = E(H) + 0.01;
    H.run(H.t + H.step);
    expect(pts[i0 * 2]).toBeLessThan(0);
  });

  it('a Void pulls and swallows across the seam', () => {
    const H = openField();
    const v = H.world.createVoid(E(H) - 0.02, 0, 0.1, 0)!;
    const m = H.world.createMass(-E(H) + 0.12, 0, 0.02, 0, 0, false)!;
    m.flags |= Flag.Free;
    H.run(SR * 2);
    const sw = H.events.find((e) => e.type === Evt.swallow)!;
    expect(sw).toBeDefined();
    expect(sw.id).toBe(m.id);
    expect(sw.other).toBe(v.id);
  });

  it("a Pulsar's ring strikes across the seam on time (space is time round the torus)", () => {
    const H = openField();
    const sp = ringSpacing(4);
    H.world.createPulsar(E(H) - 0.1, 0, -1, 0);
    const m = H.world.createMass(-E(H) + (2 * sp - 0.1), 0, 0.02, 0, 0, false)!;
    H.world.park(m, true);
    H.run(H.tr.samplesPerBar * 1.6);
    const s = H.events.filter((e) => e.type === Evt.strike && e.id === m.id);
    expect(s.length).toBeGreaterThan(0);
    expect(Math.abs(s[0].time - H.tr.sampleAtBeat(2))).toBeLessThan(1);
  });

  it('with the field closed, Wrap is today\'s: plain distances inside the home screen', () => {
    const H = worldHarness({ w: W, h: H1 });
    H.laws({ edges: Edges.Wrap });
    H.world.refreshTables();
    expect(H.world.seam).toBe(false);
    expect(H.world.sdx(W * 0.9)).toBe(W * 0.9);
  });
});

describe('SimCore and the field', () => {
  it('setField opens the field: SH.worldW/H show it, Edges becomes Wrap (no test Spark); closing keeps the law', () => {
    const snap = new TripleBuffer(SNAP_SIZE, false);
    const { core } = coreHarness({ snapshots: [snap], w: W, h: H1 });
    core.intent(Intent.contact, 0, [0, 0, 1, 0]); // started: a player Edges change would drop a test Spark now
    core.runUntil(SR * 0.5);
    const sparks0 = core.world.count(Kind.Spark);
    core.intent(Intent.setField, -1, [3]);
    core.runUntil(core.simTime + SR * 0.2);
    let f = snap.read();
    expect(f[SH.worldW]).toBeCloseTo(3 * W, 12);
    expect(f[SH.worldH]).toBe(3);
    expect(f[SH.edges]).toBe(Edges.Wrap);
    expect(core.world.laws.edges).toBe(Edges.Wrap);
    expect(core.world.count(Kind.Spark)).toBe(sparks0);
    // The player can change it back, through the normal path.
    core.intent(Intent.setLaw, -1, [Law.Edges, Edges.Reflect]);
    core.runUntil(core.simTime + SR * 0.1);
    expect(snap.read()[SH.edges]).toBe(Edges.Reflect);
    core.intent(Intent.setField, -1, [1]);
    core.runUntil(core.simTime + SR * 0.1);
    f = snap.read();
    expect(f[SH.worldW]).toBe(W);
    expect(f[SH.edges]).toBe(Edges.Reflect);
  });

  it('setField before the first touch opens the field without starting the music', () => {
    const { core } = coreHarness({ w: W, h: H1 });
    core.intent(Intent.setField, -1, [3]);
    core.runUntil(SR * 0.2);
    expect(core.started).toBe(false);
    expect(core.world.tiles).toBe(3);
    expect(core.world.laws.edges).toBe(Edges.Wrap);
  });

  it('a few bars with a Pulsar and Masses in an outer tile: on time, in place, all finite', () => {
    const snap = new TripleBuffer(SNAP_SIZE, false);
    const { core, gov } = coreHarness({ snapshots: [snap], w: W, h: H1 });
    core.intent(Intent.setField, -1, [3]);
    const x0 = W; // the centre of the tile to the right of Home
    const y0 = 1; // … and one up
    core.intent(Intent.contact, 0, [x0, y0, 1, 0]);
    core.intent(Intent.createPulsar, 0, [x0, y0, -1]);
    const sp = ringSpacing(4);
    core.intent(Intent.beginMass, 0, [x0 + 2 * sp, y0, 0.03], 0, 1);
    core.intent(Intent.releaseMass, 10, [x0 + 2 * sp, y0, 0.03, 0, 0, 1], 0, 1);
    core.runUntil(core.transport.samplesPerBar * 4.5);
    const tr = core.transport;
    const pulsar = core.world.allBodies().find((b) => b.kind === Kind.Pulsar && !b.gone && Math.abs(b.x - x0) < 0.01)!;
    expect(pulsar).toBeDefined();
    expect(pulsar.y).toBeCloseTo(y0, 9); // not pushed back to Home
    const mass = core.world.allBodies().find((b) => b.kind === Kind.Mass && !b.gone)!;
    expect(mass.x).toBeGreaterThan(W / 2); // still in the outer tile
    const strikes = gov.events.filter((e) => e.type === Evt.strike && e.id === mass.id && e.other >= 0);
    expect(strikes.length).toBeGreaterThanOrEqual(3);
    for (const s of strikes) {
      const beat = tr.beatAt(s.time);
      expect(Math.abs(beat - Math.round(beat))).toBeLessThan(2 / tr.samplesPerBeat);
    }
    const f = snap.read();
    for (let i = 0; i < SNAP_SIZE; i++) if (!Number.isFinite(f[i]) && i !== SH.bangTime) throw new Error(`slot ${i} = ${f[i]}`);
  });
});

describe('a Cartridge saved with an open field (lead, Session 8)', () => {
  it('comes back with matter in the outer tiles where it was, through the validator', async () => {
    const { validateCartridge } = await import('../storage/cartridge');
    const a = coreHarness({ w: 2, h: 1 }).core;
    a.setField(3);
    a.world.createMass(2.4, -1.2, 0.05, 0, 0, false);
    a.world.createPulsar(-2.6, 1.3, -1, 0);
    const saved = a.toCartridgeMatter();
    const cart = validateCartridge({ format: 3, matter: saved.matter, shape: saved.shape, field: { tiles: 3, camera: { nx: 0, ny: 0, zoom: 1 } } });
    const b = coreHarness({ w: 2, h: 1, tiles: cart.field!.tiles, restore: { matter: cart.matter, shape: cart.shape } }).core;
    expect(b.world.tiles).toBe(3);
    const got: Array<[number, number, number]> = [];
    b.world.forEach((o) => void got.push([o.kind, +o.x.toFixed(3), +o.y.toFixed(3)]));
    got.sort();
    expect(got).toEqual([[Kind.Mass, 2.4, -1.2], [Kind.Pulsar, -2.6, 1.3]].sort());
  });
});
