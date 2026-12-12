/**
 * Cartridges: the recipe for a universe, never its audio or its damage (design/21-data-model.md §Cartridge).
 *
 * Untrusted input: every Cartridge (share link, file, autosave) goes through `validateCartridge`, which
 * rejects malformed or oversized data and clamps every number to its legal range. Text is plain text only.
 * Never stored: Working Memory damage, Corruption state, audio, Safe Light settings, personal data.
 */
import { Intent } from '../core/protocol';
import { Kind, LIMITS, ENERGY_COUNT, CHIP_ID_COUNT, isSecondRow } from '../core/types';
import { isChipEditable, isChipKey, MAX_CHIP_EDITS, type BenchEdit } from '../memory/chip-edits';
import { MAX_VIDEO_EDITS, videoControlFromCartridge } from '../chips/video/controls';
import { PARK_DEFAULT } from '../memory/tables';
import { BPM_MIN, BPM_MAX } from '../governor/tables';
import { FIELD_TILES, ZOOM_MAX, ZOOM_MIN } from '../core/camera';

/**
 * Format 2 (Session 7, 27-stream-energies.md): adds `energy` (the energy for new Streams) and an optional
 * per-object `energy`. Format 1 Cartridges still open (missing = Plasma); a format 2 one is refused by a
 * format 1 machine ("from a newer machine"), so an energy is never silently dropped.
 */
export const CARTRIDGE_FORMAT = 4;
/**
 * Format 3 (Session 8, 26-navigable-space.md N1): adds an optional `field` (an open field's tiles and where the
 * camera was). Matter's nx/ny stay fractions of the HOME screen, so in an open field they reach ±tiles/2. A Cartridge with a closed field is still written
 * as format 2, so machines without navigation keep opening it; only an open field needs format 3.
 */
export const FORMAT_CLOSED_FIELD = 2;
export const FORMAT_OPEN_FIELD = 3;
/**
 * Format 4 (Session 8, 28-second-row.md): chip ids reach 0..13, the Bay's second row. Only a Cartridge that names a
 * second-row chip (seated in any socket, so pinned or in a Daughterboard too, or holding bench edits for one) is
 * written as format 4, so an older machine refuses it ("from a newer machine") instead of clamping the id onto some
 * first-row chip. Every other Cartridge is written at the format it always was.
 */
export const FORMAT_SECOND_ROW = 4;
export const APP_VERSION = '0.1.0';
export const MAX_CARTRIDGE_BYTES = 64 * 1024;
export const MAX_GHOSTS = 23;
export const MAX_GHOST_INTENTS = 512;
const GHOST_REC_NUMBERS = 15;
/** The older limit. Past it, a Ghost is rejected; between the two, it's fitted, so older Cartridges still open. */
const GHOST_READ_LIMIT = 4096;
/** One-shots and continuous updates: a Ghost survives losing some of these. Begins and ends stay paired. */
const THINNABLE = new Set<number>([
  Intent.createPulse,
  Intent.createSparks,
  Intent.strikeObject,
  Intent.growMass,
  Intent.extendStream,
  Intent.growVoid,
  Intent.moveObject,
]);

/**
 * Fits a Ghost's flat records (15 numbers each: beat, code, ...) to MAX_GHOST_INTENTS, evenly thinning what it can
 * lose, then dropping the latest records if it's somehow still over. Used when a Ghost is built, and on load so that
 * older Cartridges with longer Ghosts still open.
 */
export function capGhostIntents(flat: readonly number[]): number[] {
  const count = Math.floor(flat.length / GHOST_REC_NUMBERS);
  if (count <= MAX_GHOST_INTENTS) return flat.slice(0, count * GHOST_REC_NUMBERS);
  const thinnable: number[] = [];
  for (let i = 0; i < count; i++) if (THINNABLE.has(flat[i * GHOST_REC_NUMBERS + 1] | 0)) thinnable.push(i);
  const excess = count - MAX_GHOST_INTENTS;
  const drop = new Set<number>();
  const n = Math.min(excess, thinnable.length);
  for (let k = 0; k < n; k++) drop.add(thinnable[Math.floor(((k + 0.5) * thinnable.length) / n)]);
  const out: number[] = [];
  let kept = 0;
  for (let i = 0; i < count && kept < MAX_GHOST_INTENTS; i++) {
    if (drop.has(i)) continue;
    for (let j = 0; j < GHOST_REC_NUMBERS; j++) out.push(flat[i * GHOST_REC_NUMBERS + j]);
    kept++;
  }
  return out;
}
/** Share links carry the Cartridge in the URL fragment if its encoded form is under ~8 KB. */
export const MAX_LINK_CHARS = 8 * 1024;

export interface CartridgeChip {
  id: number;
  revision: number;
  pinned: boolean;
}

export interface CartridgeObject {
  kind: number; // Pulsar, Mass, String or Void
  /** Normalised position: x / width, y / height in [−0.5, 0.5]. */
  nx: number;
  ny: number;
  /** For anchored objects: anchor index into `matter` (−1 none), distance in su (Normal time), angle. */
  anchor: number;
  dist: number;
  angle: number;
  radius: number;
  /** Pulsar rate index / trim; String second end (normalised) and tension. */
  rate: number;
  trim: number;
  nx2: number;
  ny2: number;
  tension: number;
  flags: number;
  /** Inspector patch slot (−1 = its role's own). */
  patch?: number;
  /** Stream energy code (27; optional, missing = Plasma). Only Streams use it; other kinds keep 0. */
  energy?: number;
}

export interface CartridgeGhost {
  lengthBars: number;
  muted: boolean;
  level: number;
  colour: number;
  /** Flat Intent records: [beatOffset, code, handle, p0..p11] per Intent (15 numbers). Positions normalised. */
  intents: number[];
}

export interface Cartridge {
  format: number;
  app: string;
  chips: { sound: CartridgeChip[]; video: CartridgeChip; split: number };
  dimension: { slot: number; overrides: Record<string, number> };
  macros: { leash: number; crunch: number; heat: number; threshold: number; strangeness: number };
  laws: { gravity: number; gravityStrength: number; edges: number; reflections: number; viscosity: number; elasticity: number; time: number; interference: number; park?: number };
  levels: number[]; // 10 role levels
  mutes: number[]; // 10 role mutes (0/1)
  key: { root: number; scale: number };
  tempo: { bpm: number; swing: number };
  patchEdits: Array<[number, number]>; // [address, byte] legitimate Chip-panel edits (a sound chip's own tables only: see memory/chip-edits)
  /** Edits on chips that aren't seated, [chip id, half-relative key, byte]. Added within format 1: an older Cartridge has none. */
  benchEdits: BenchEdit[];
  /** Video chip control edits (D55: Cathode's phosphor and scope), [home address, byte] (28: where the byte sits when the chip is in its home bank). Added within format 1: an older Cartridge has none. */
  videoEdits: Array<[number, number]>;
  matter: CartridgeObject[];
  ghosts: CartridgeGhost[];
  flightPlan: { steps: Array<[number, number]>; loop: boolean } | null;
  /** Kit on the sound chip (−1 = whatever its Dimension loads), and the Threshold pair's slots (0 = unset). What stays constant from screen to screen (11). */
  kit: number;
  threshold: { a: number; b: number };
  /** Chip panel: patch per matter kind (−1 = each object's own). */
  kindPatch: number[];
  /** The energy new Streams get (27: ENERGY key, V). Format 2; missing = Plasma (0). */
  energy: number;
  /**
   * An open field (26, N1; format 3): tiles per side, and the camera as fractions of the field (−0.5..0.5) plus
   * zoom. Absent = closed (one screen, as before Session 8). Matter's nx/ny are fractions of the home screen,
   * up to ±tiles/2 when the field is open (src/world/world.ts).
   */
  field?: { tiles: number; camera: { nx: number; ny: number; zoom: number } };
  seed: number;
  shape: number; // aspect ratio it was made on (w / h)
  label: { title: string; catalogue: string };
}

export class CartridgeError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'CartridgeError';
  }
}

const num = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return dflt;
  return n < lo ? lo : n > hi ? hi : n;
};
const int = (v: unknown, lo: number, hi: number, dflt: number): number => Math.round(num(v, lo, hi, dflt));
const bool = (v: unknown): boolean => v === true || v === 1;
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]', 'g');
const text = (v: unknown, max: number): string => {
  if (typeof v !== 'string') return '';
  // Plain text only: strip control characters; never interpreted as markup anywhere.
  // eslint-disable-next-line no-control-regex
  return v.replace(CONTROL_CHARS, '').slice(0, max);
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const PERSISTENT = new Set<number>([Kind.Pulsar, Kind.Mass, Kind.String, Kind.Void]);
const MAX_MATTER = LIMITS.pulsar + LIMITS.mass + LIMITS.string + LIMITS.void;

/** Strict validation + clamping. Throws CartridgeError on anything that isn't a Cartridge. */
export function validateCartridge(raw: unknown): Cartridge {
  const r = obj(raw);
  if (typeof r.format !== 'number' || !Number.isInteger(r.format) || r.format < 1) throw new CartridgeError('not a cartridge');
  if (r.format > CARTRIDGE_FORMAT) throw new CartridgeError('cartridge from a newer machine');

  const chips = obj(r.chips);
  const sound = arr(chips.sound)
    .slice(0, 2)
    .map((c) => {
      const o = obj(c);
      return { id: int(o.id, 0, CHIP_ID_COUNT - 1, 0), revision: int(o.revision, 0, 255, 1), pinned: bool(o.pinned) };
    });
  if (sound.length === 0) sound.push({ id: 0, revision: 1, pinned: false });
  const v = obj(chips.video);
  const video = { id: int(v.id, 0, CHIP_ID_COUNT - 1, 0), revision: int(v.revision, 0, 255, 1), pinned: bool(v.pinned) };

  const dim = obj(r.dimension);
  const overrides: Record<string, number> = {};
  const ov = obj(dim.overrides);
  for (const k of Object.keys(ov).slice(0, 288)) {
    const key = text(k, 32);
    if (/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) overrides[key] = num(ov[k], -1e6, 1e6, 0);
  }

  const m = obj(r.macros);
  const l = obj(r.laws);

  // Matter positions are fractions of the home screen: up to ±tiles/2 in an open field.
  const fieldPart = readField(r.field);
  const lim = (fieldPart.field?.tiles ?? 1) / 2;
  const matter: CartridgeObject[] = [];
  for (const it of arr(r.matter).slice(0, MAX_MATTER)) {
    const o = obj(it);
    const kind = int(o.kind, 0, 7, -1);
    if (!PERSISTENT.has(kind)) continue;
    matter.push({
      kind,
      nx: num(o.nx, -lim, lim, 0),
      ny: num(o.ny, -lim, lim, 0),
      anchor: int(o.anchor, -1, MAX_MATTER - 1, -1),
      dist: num(o.dist, 0, 4, 0),
      angle: num(o.angle, -Math.PI * 4, Math.PI * 4, 0),
      radius: num(o.radius, 0, 0.5, 0.05),
      rate: int(o.rate, 0, 7, 0),
      trim: num(o.trim, -0.01, 0.01, 0),
      nx2: num(o.nx2, -lim, lim, 0),
      ny2: num(o.ny2, -lim, lim, 0),
      tension: num(o.tension, 0, 1, 0.5),
      flags: int(o.flags, 0, 0xffff, 0),
      patch: int(o.patch, -1, 7, -1),
      ...(kind === Kind.Stream ? { energy: int(o.energy, 0, ENERGY_COUNT - 1, 0) } : {}),
    });
  }
  // Anchors must point at a Pulsar inside the list.
  for (const o of matter) if (o.anchor >= 0 && (o.anchor >= matter.length || matter[o.anchor].kind !== Kind.Pulsar)) o.anchor = -1;

  const ghosts: CartridgeGhost[] = [];
  for (const g of arr(r.ghosts).slice(0, MAX_GHOSTS)) {
    const o = obj(g);
    const raw = arr(o.intents);
    if (raw.length > GHOST_READ_LIMIT * GHOST_REC_NUMBERS) throw new CartridgeError('ghost too long');
    const clean: number[] = new Array(raw.length - (raw.length % GHOST_REC_NUMBERS));
    for (let i = 0; i < clean.length; i++) clean[i] = num(raw[i], -1e6, 1e6, 0);
    const intents = capGhostIntents(clean);
    ghosts.push({ lengthBars: int(o.lengthBars, 1, 16, 4), muted: bool(o.muted), level: num(o.level, 0, 1, 1), colour: int(o.colour, 0, 7, 0), intents });
  }

  const fpRaw = r.flightPlan === null || r.flightPlan === undefined ? null : obj(r.flightPlan);
  const flightPlan = fpRaw
    ? {
        steps: arr(fpRaw.steps)
          .slice(0, 64)
          .map((s) => {
            const a = arr(s);
            return [int(a[0], 1, 23, 5), int(a[1], 1, 256, 8)] as [number, number];
          }),
        loop: bool(fpRaw.loop),
      }
    : null;

  const patchEdits: Array<[number, number]> = [];
  for (const e of arr(r.patchEdits).slice(0, 2048)) {
    // A row that isn't [address, number] is dropped: a made-up byte would be a wrong edit. Numbers clamp to legal range (21).
    const a = arr(e);
    if (isChipEditable(a[0] as number) && Number.isFinite(a[1])) patchEdits.push([a[0] as number, Math.max(0, Math.min(255, Math.round(a[1] as number)))]);
  }

  const benchEdits: BenchEdit[] = [];
  for (const e of arr(r.benchEdits).slice(0, MAX_CHIP_EDITS)) {
    const a = arr(e);
    if (Number.isInteger(a[0]) && (a[0] as number) >= 0 && (a[0] as number) < CHIP_ID_COUNT && isChipKey(a[1] as number) && Number.isFinite(a[2])) {
      benchEdits.push([a[0] as number, a[1] as number, Math.max(0, Math.min(255, Math.round(a[2] as number)))]);
    }
  }

  const videoEdits: Array<[number, number]> = [];
  const videoSeen = new Set<number>();
  for (const e of arr(r.videoEdits).slice(0, 64)) {
    // Only a video control's own byte, once each (the first wins); anything else is dropped. The address is the
    // control's home address (28 video banks); an older Cartridge's absolute address translates to it.
    const a = arr(e);
    const addr = videoControlFromCartridge(a[0] as number);
    if (videoEdits.length >= MAX_VIDEO_EDITS || addr < 0 || videoSeen.has(addr) || !Number.isFinite(a[1])) continue;
    videoSeen.add(addr);
    videoEdits.push([addr, Math.max(0, Math.min(255, Math.round(a[1] as number)))]);
  }

  const label = obj(r.label);
  const levels = arr(r.levels);
  const mutes = arr(r.mutes);
  const key = obj(r.key);
  const tempo = obj(r.tempo);
  const threshold = obj(r.threshold);
  const kindPatch = arr(r.kindPatch);

  return {
    format: CARTRIDGE_FORMAT,
    app: text(r.app, 16) || APP_VERSION,
    chips: { sound, video, split: int(chips.split, 1, 22, 16) },
    dimension: { slot: int(dim.slot, 1, 23, 5), overrides },
    macros: {
      leash: num(m.leash, 0, 1, 0.33),
      crunch: num(m.crunch, 0, 1, 0.3),
      heat: num(m.heat, 0, 1, 0.5),
      threshold: num(m.threshold, 0, 1, 0),
      strangeness: num(m.strangeness, 0, 1, 0),
    },
    laws: {
      gravity: int(l.gravity, 0, 4, 0),
      gravityStrength: num(l.gravityStrength, 0, 2, 0),
      edges: int(l.edges, 0, 2, 0),
      reflections: int(l.reflections, 0, 8, 0),
      viscosity: num(l.viscosity, 0, 1, 0),
      elasticity: num(l.elasticity, 0, 1, 0.5),
      time: num(l.time, 0.5, 2, 1),
      interference: int(l.interference, 0, 1, 0),
      park: int(l.park, 0, 1, PARK_DEFAULT ? 1 : 0),
    },
    levels: Array.from({ length: 10 }, (_, i) => num(levels[i], 0, 1, 1)),
    mutes: Array.from({ length: 10 }, (_, i) => (bool(mutes[i]) ? 1 : 0)),
    key: { root: int(key.root, 0, 11, 9), scale: int(key.scale, 0, 8, 2) },
    tempo: { bpm: num(tempo.bpm, BPM_MIN, BPM_MAX, 124), swing: num(tempo.swing, 50, 70, 50) },
    patchEdits,
    benchEdits,
    videoEdits,
    matter,
    ghosts,
    flightPlan,
    kit: int(r.kit, -1, 7, -1),
    threshold: { a: int(threshold.a, 0, 23, 0), b: int(threshold.b, 0, 23, 0) },
    kindPatch: Array.from({ length: 8 }, (_, i) => int(kindPatch[i], -1, 7, -1)),
    energy: int(r.energy, 0, ENERGY_COUNT - 1, 0),
    ...fieldPart,
    seed: int(r.seed, 0, 0x7fffffff, 23),
    shape: num(r.shape, 0.1, 10, 1),
    label: { title: text(label.title, 48), catalogue: text(label.catalogue, 24) },
  };
}

/** An open field, or nothing. Only FIELD_TILES is legal today; any other tile count above 1 becomes it. */
function readField(v: unknown): { field?: Cartridge['field'] } {
  if (v === null || v === undefined) return {};
  const f = obj(v);
  if (int(f.tiles, 1, 9, 1) <= 1) return {};
  const cam = obj(f.camera);
  return { field: { tiles: FIELD_TILES, camera: { nx: num(cam.nx, -0.5, 0.5, 0), ny: num(cam.ny, -0.5, 0.5, 0), zoom: num(cam.zoom, ZOOM_MIN, ZOOM_MAX, 1) } } };
}

/** Parse JSON text into a validated Cartridge. Enforces the 64 KB limit before parsing. */
export function parseCartridge(json: string): Cartridge {
  if (typeof json !== 'string') throw new CartridgeError('not text');
  if (new TextEncoder().encode(json).length > MAX_CARTRIDGE_BYTES) throw new CartridgeError('cartridge too large');
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new CartridgeError('unreadable');
  }
  return validateCartridge(raw);
}

/** Ghost records in full float precision are most of a Cartridge's bytes; a ten-thousandth is more than the groove needs. */
const compact = (c: Cartridge): Cartridge => ({ ...c, ghosts: c.ghosts.map((g) => ({ ...g, intents: g.intents.map((v) => Math.round(v * 1e4) / 1e4) })) });

/** Does this Cartridge name a chip from the Bay's second row (28)? Then only a format 4 machine may open it. */
export function namesSecondRow(c: Pick<Cartridge, 'chips' | 'benchEdits'>): boolean {
  return c.chips.sound.some((s) => isSecondRow(s.id)) || isSecondRow(c.chips.video.id) || c.benchEdits.some((e) => isSecondRow(e[0]));
}

/** The lowest format that holds everything in this Cartridge, so older machines keep opening what they can. */
export function cartridgeFormatFor(c: Pick<Cartridge, 'chips' | 'benchEdits' | 'field'>): number {
  return namesSecondRow(c) ? FORMAT_SECOND_ROW : c.field ? FORMAT_OPEN_FIELD : FORMAT_CLOSED_FIELD;
}

export function serializeCartridge(c: Cartridge): string {
  const s = JSON.stringify({ ...compact(c), format: cartridgeFormatFor(c) });
  if (new TextEncoder().encode(s).length > MAX_CARTRIDGE_BYTES) throw new CartridgeError('cartridge too large');
  return s;
}

/** Does it fit the 64 KB a Cartridge may be (21), which every reader enforces? */
export function cartridgeFits(c: Cartridge): boolean {
  try {
    serializeCartridge(c);
    return true;
  } catch {
    return false;
  }
}

// ── Labels: fake catalogue numbers in the house style ──
export function catalogueNumber(seed: number): string {
  let s = (seed ^ 0x5eed23) >>> 0;
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
  const n = (next() % 9000) + 1000;
  const rev = String.fromCharCode(65 + (next() % 23));
  return `LSD-${String(n).padStart(4, '0')}-${rev}23`;
}

// ── Share links: deflate-raw + base64url in the URL fragment ──
function toB64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64Url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new CartridgeError('bad link');
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(bytes as unknown as BufferSource).then(() => writer.close()).catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      void reader.cancel();
      throw new CartridgeError('cartridge too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Encode for a share link fragment (`#c=...`). Returns null if too big for a link (share as a file instead). */
export async function encodeShareFragment(c: Cartridge): Promise<string | null> {
  const bytes = new TextEncoder().encode(serializeCartridge(c));
  const z = await pipe(bytes, new CompressionStream('deflate-raw'), MAX_CARTRIDGE_BYTES);
  const s = 'c=' + toB64Url(z);
  return s.length <= MAX_LINK_CHARS ? s : null;
}

/** Decode a `#c=...` fragment. Throws CartridgeError (→ CARTRIDGE READ ERROR screen) on anything wrong. */
export async function decodeShareFragment(fragment: string): Promise<Cartridge> {
  const f = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (!f.startsWith('c=')) throw new CartridgeError('no cartridge');
  const body = f.slice(2);
  if (body.length > MAX_LINK_CHARS * 2) throw new CartridgeError('cartridge too large');
  const z = fromB64Url(body);
  let bytes: Uint8Array;
  try {
    bytes = await pipe(z, new DecompressionStream('deflate-raw'), MAX_CARTRIDGE_BYTES);
  } catch (e) {
    throw e instanceof CartridgeError ? e : new CartridgeError('unreadable');
  }
  return parseCartridge(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
}

/** `.lsd23` file: plain JSON (no compression), so it's inspectable. */
export function cartridgeFile(c: Cartridge): Blob {
  return new Blob([serializeCartridge(c)], { type: 'application/x-lsd23+json' });
}
