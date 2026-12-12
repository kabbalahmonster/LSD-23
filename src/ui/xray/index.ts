/**
 * X-Ray view (06-interface.md "Modes of view", 13 "Seeing inside", 18 "New design hooks",
 * 15 "Socket 24"): an overlay that exposes the machine over the live world.
 *
 *   const xray = mountXRay(document.getElementById('ui')!, { channels, memory: () => wm?.mem ?? null });
 *   ui = mountUI(uiRoot, { ..., onXRay: (on) => xray.setOn(on) });
 *
 * One canvas, drawn only while X-Ray is on (rAF stops when off). It reads the main-thread ends of
 * `snapMain` and `reportMain` (re-reading a triple buffer on the reader's own thread is safe: it
 * returns the same latest frame the bridge sees) and *taps* `eventsMain` without consuming it: it
 * follows the ring's write index and reads records the bridge is about to release, so the bridge
 * keeps sole ownership of the ring.
 *
 * Shows: Beat Rings at full visibility, operator ownership lines from pips to objects, Governor
 * decisions on recent flashes (role, quantize offset), patch labels, Visitor process names (never
 * Fnord), transport and chips, Pressure and Corruption stages, the Working Memory map, the 24th
 * pip, the boundary readout and Socket 24. Nothing here explains anything.
 */
import type { Channels } from '../../app/channels';
import {
  SH,
  OF,
  OE,
  EF,
  Evt,
  RH,
  CK,
  CKF,
  CLOCK_F64,
  SNAP_HEADER,
  OBJ_STRIDE,
  SNAP_MAX_OBJECTS,
  REPORT_UNITS_BASE,
  REPORT_UNIT_FLAGS_BASE,
  UnitFlag,
} from '../../core/protocol';
import type { SpscRing } from '../../core/channels';
import { Kind, Flag, HOME_HUES, ROLE_NAMES, SOUND_CHIP_KEYS, VIDEO_CHIP_KEYS } from '../../core/types';
import { REGIONS } from '../../memory/map';
import { LINE_HEIGHT } from '../font/charrom';
import { chipForObject, patchNamesOf } from '../chip-controls';
import { TextCache } from './text';
import { MemMap, MAP_SIDE } from './memmap';
import { Boundary } from './boundary';
import { XRAY_LORE_ROWS } from '../../data/lore';
import { attractOn } from '../visitor-slots';
import { wrap, type CameraState } from '../../core/camera';

const CLEAN_MS = 2000;

export interface XRayDeps {
  /** Ask the Sim for its Clean Image; the answer comes back through `setClean`. */
  requestClean?(): void;
  channels: Channels;
  /** Working Memory bytes on main (live view, or the fallback's periodic copy), or null. */
  memory: () => Uint8Array | null;
  /** Patch slot of an object (−1 = its own timbre), if known. The snapshot doesn't carry it. */
  patchOf?: (id: number) => number;
  /** True while Attract Mode runs (the 24th pip stays dark). Default: the snapshot's Attract slot (SNAP_ATTRACT, 61). */
  attract?: () => boolean;
  /** Reduced motion (default: the OS setting). */
  reducedMotion?: () => boolean;
  /** Chip revision to show next to its name (default 1). */
  chipRevision?: (socket: 'sound' | 'video', id: number) => number;
  /** What the loaded Cartridge asked for and didn't get (21 "Versioning"): one line each. */
  chipNotes?: () => readonly string[];
  /** Where fingers are counted for the 24th pip (default: window). */
  touchTarget?: EventTarget;
  /** The live camera (26, N1): positions in the snapshot are world su, drawn through it. Default: Home. */
  camera?: () => CameraState | null;
}

export interface XRayHandle {
  setOn(on: boolean): void;
  /** The Sim's Clean Image arrived. */
  setClean(clean: Uint8Array): void;
  readonly on: boolean;
  destroy(): void;
}

// ── Look ──
const MINT = '#7dffcf';
const MINT_RGB: [number, number, number] = [125, 255, 207];
const PALE = '#a9c8ff';
const FAINT = 'rgba(169,200,255,0.55)';
const HOT = '#ff6ad5';
const ROLE_HUES = [0xff7a2a, 0xffb22e, 0xffe9a8, 0xff9a5a, 0xb18cff, 0xff3fd2, 0x3ff2ff, 0x8a4dff, 0x9dff3a, 0xa9c8ff];
const RATE_NAMES = ['PAT', '1/1', '1/2', '1/4', '1/8', '1/16', '1/8T', '23'];
const PRESSURE_NAMES = ['', 'ABUNDANT', 'THIN', 'SHARE', 'CRUSH'];
const CORRUPTION_NAMES = ['CLEAN', 'FLICKER', 'SLIP', 'ROT', 'MUTINY', 'CRASH'];
/** Daemon names in 12-visitors.md order. Index 8 (the ninth) is never listed, anywhere. */
const DAEMONS = ['saucer.d', 'surveyor.d', 'swarm.d', 'mimic.d', 'gardener.d', 'hive.d', 'oracle.d', 'parasite.d'];
const KIND_TAG = ['PLS', 'SPK', 'MAS', 'STM', 'PSR', 'STR', 'VOI'];
const REGION_TAG: Record<string, string> = {
  header: 'HDR',
  style: 'STYLE',
  laws: 'LAWS',
  patches: 'PATCH',
  programs: 'TICK',
  shared: 'SHARED',
  video: 'VIDEO',
  dac: 'DAC',
  scratch: 'SCRATCH',
};

const FLASH_MS = 1100;
const FLASH_MAX = 24;
const PIP_POLL_MS = 400;
const hex2 = (n: number): string => (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
const hex4 = (n: number): string => (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');
const css = (h: number, a = 1): string => `rgba(${(h >> 16) & 255},${(h >> 8) & 255},${h & 255},${a})`;
const isFnord = (snap: Float64Array, o: number): boolean => snap[o + OF.kind] === Kind.Visitor && (snap[o + OE.visitor.type] | 0) === 8;

/** Follows an SPSC ring's write index without consuming (the real consumer keeps ownership). */
class RingTap {
  private readonly ctl: Int32Array;
  private last: number;
  constructor(private readonly ring: SpscRing) {
    this.ctl = new Int32Array(ring.buffer, 0, 4);
    this.last = this.write();
  }
  private write(): number {
    return this.ring.shared ? Atomics.load(this.ctl, 1) : this.ctl[1];
  }
  skip(): void {
    this.last = this.write();
  }
  each(fn: (d: Float64Array, off: number) => void): void {
    const w = this.write();
    let n = (w - this.last) | 0;
    if (n <= 0) return;
    const cap = this.ring.capacity;
    if (n > cap) n = cap;
    const mask = cap - 1;
    const start = (w - n) | 0;
    for (let k = 0; k < n; k++) fn(this.ring.data, ((start + k) & mask) * this.ring.slot);
    this.last = w;
  }
}

interface FlashLabel {
  key: number;
  id: number;
  x: number;
  y: number;
  role: number;
  time: number;
  offMs: number;
  shownAt: number;
}

export function mountXRay(target: HTMLElement, deps: XRayDeps): XRayHandle {
  const { channels } = deps;
  const canvas = document.createElement('canvas');
  canvas.className = 'lsd-xray';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:25;display:none;';
  target.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;

  // Memory map collapse control: the only interactive bit.
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.setAttribute('aria-label', 'Working Memory map');
  toggle.style.cssText =
    'position:absolute;z-index:26;display:none;pointer-events:auto;background:transparent;border:0;padding:0;margin:0;cursor:pointer;outline-offset:2px;';
  target.appendChild(toggle);
  let collapsed = false;
  try {
    collapsed = localStorage.getItem('lsd23.xray.mapCollapsed') === '1';
  } catch {
    /* private mode */
  }
  toggle.setAttribute('aria-expanded', String(!collapsed));
  toggle.addEventListener('pointerdown', (e) => e.stopPropagation());
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    collapsed = !collapsed;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    try {
      localStorage.setItem('lsd23.xray.mapCollapsed', collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  });

  const text = new TextCache();
  const map = new MemMap();
  const boundary = new Boundary();
  const tap = new RingTap(channels.eventsMain);
  const mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduced = (): boolean => deps.reducedMotion?.() ?? mq?.matches ?? false;
  const rev = (s: 'sound' | 'video', id: number): number => deps.chipRevision?.(s, id) ?? 1;

  // ── Fingers (the 24th pip) ──
  const fingers = new Set<number>();
  const tt = deps.touchTarget ?? globalThis;
  const onDown = (e: Event): void => {
    fingers.add((e as PointerEvent).pointerId);
  };
  const onUp = (e: Event): void => {
    fingers.delete((e as PointerEvent).pointerId);
  };
  const onBlur = (): void => fingers.clear();
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  tt.addEventListener('pointerdown', onDown, opts);
  tt.addEventListener('pointerup', onUp, opts);
  tt.addEventListener('pointercancel', onUp, opts);
  globalThis.addEventListener?.('blur', onBlur);

  // ── State ──
  let on = false;
  let raf = 0;
  let cssW = 1;
  let cssH = 1;
  let dpr = 1;
  let lastFrame = 0;
  let snapSeq = -1;
  let lastSnap: Float64Array = new Float64Array(SNAP_HEADER);
  const idIndex = new Map<number, number>();
  const lastRole = new Map<number, number>();
  const flashes: FlashLabel[] = [];
  /** When to ask the Sim for its Clean Image again (the map's reference). */
  let cleanAt = 0;
  let ghostGlow = 0;
  let pip24 = 0;
  let corruption = 0;
  let hadMemory = false;
  // Strip geometry (css px, relative to target).
  const pipX = new Float32Array(25).fill(NaN);
  const pipY = new Float32Array(25).fill(NaN);
  let p24x = NaN;
  let p24y = NaN;
  let p24w = 5;
  let p24h = 9;
  let pollAt = 0;
  const clockTmp = new Float64Array(CLOCK_F64);

  const audibleFrame = (): number => {
    if (!channels.clock.readF64(CK.seq, clockTmp) || !(clockTmp[CKF.sampleRate] > 0)) return Infinity;
    const nowAbs = performance.timeOrigin + performance.now();
    return clockTmp[CKF.audibleFrame] + ((nowAbs - clockTmp[CKF.perfMs]) * clockTmp[CKF.sampleRate]) / 1000;
  };

  const resize = (): void => {
    const r = target.getBoundingClientRect();
    cssW = Math.max(1, r.width || innerWidth);
    cssH = Math.max(1, r.height || innerHeight);
    dpr = Math.min(2, devicePixelRatio || 1);
    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    text.setScale(dpr);
    ringKey = NaN;
    boundary.resize(cssW, cssH);
    pollAt = 0;
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => on && resize()) : null;
  ro?.observe(target);

  /** Find the Operator Strip's pips (DOM, Svelte-owned) and place the 24th after the bracket. */
  const pollStrip = (): void => {
    const tr = target.getBoundingClientRect();
    const pips = document.querySelectorAll<HTMLElement>('[data-pip]');
    pipX.fill(NaN);
    let last: DOMRect | null = null;
    let strip: HTMLElement | null = null;
    pips.forEach((n) => {
      const i = Number(n.dataset.pip);
      if (!(i >= 0 && i < 25)) return;
      const el = i >= 23 ? (n.firstElementChild as HTMLElement | null) ?? n : n;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      pipX[i] = r.left + r.width / 2 - tr.left;
      pipY[i] = r.bottom - tr.top;
      if (i === 24) last = r;
      if (i === 0) {
        p24w = r.width;
        p24h = r.height;
      }
      strip ??= n.closest<HTMLElement>('[role="group"]');
    });
    if (!last) {
      p24x = NaN;
      return;
    }
    const lr = last as DOMRect;
    const bracket = (strip as HTMLElement | null)?.querySelector<HTMLElement>('.bracket.r');
    const br = bracket?.getBoundingClientRect();
    const x0 = br && br.width > 0 ? br.right + 5 : lr.right + 9;
    p24x = Math.round(x0 - tr.left);
    p24y = Math.round(lr.top + lr.height / 2 - p24h / 2 - tr.top);
  };

  /** CSS px per world su: the short side at 1×, times the camera's zoom. */
  const pxPerSu = (): number => {
    const cam = deps.camera?.() ?? null;
    return Math.min(cssW, cssH) * (cam && cam.tiles > 1 ? cam.zoom : 1);
  };
  /** World su → CSS px through the camera (the short way round when the field is open). */
  const toScreen = (x: number, y: number, out: { x: number; y: number }): void => {
    const cam = deps.camera?.() ?? null;
    const s = pxPerSu();
    if (cam && cam.tiles > 1) {
      x = wrap(x - cam.x, cam.fieldW);
      y = wrap(y - cam.y, cam.fieldH);
    }
    out.x = x * s + cssW / 2;
    out.y = cssH / 2 - y * s;
  };
  const pt = { x: 0, y: 0 };

  /** Where `blit` draws (the overlay, or the info panel's cache). */
  let g: CanvasRenderingContext2D = ctx;
  const blit = (s: string, color: string, x: number, y: number, alpha = 1, keepOnScreen = false): number => {
    // Sprites are rasterised at device scale; drawn at width/dpr css px they land 1:1 on device pixels.
    const c = text.get(s, color);
    if (keepOnScreen) {
      x = Math.max(4, Math.min(cssW - c.width / dpr - 4, x));
      y = Math.max(4, Math.min(cssH - c.height / dpr - 4, y));
    }
    g.globalAlpha = alpha;
    g.drawImage(c, Math.round(x * dpr) / dpr, Math.round(y * dpr) / dpr, c.width / dpr, c.height / dpr);
    g.globalAlpha = 1;
    return c.width / dpr;
  };

  // ── Events ──
  const onEvent = (d: Float64Array, off: number, snap: Float64Array, now: number): void => {
    const type = d[off + EF.type];
    const id = d[off + EF.id];
    switch (type) {
      case Evt.flash: {
        const role = d[off + EF.role] | 0;
        if (id >= 0) lastRole.set(id, role);
        const key = id >= 0 ? id : -1 - role;
        let f = flashes.find((q) => q.shownAt === -2);
        if (!f) {
          if (flashes.length >= FLASH_MAX) {
            // Recycle the oldest one.
            let oi = 0;
            for (let i = 1; i < flashes.length; i++) if (flashes[i].time < flashes[oi].time) oi = i;
            f = flashes[oi];
          } else {
            f = { key, id, x: 0, y: 0, role, time: 0, offMs: NaN, shownAt: -1 };
            flashes.push(f);
          }
        }
        f.key = key;
        f.id = id;
        f.x = d[off + EF.x];
        f.y = d[off + EF.y];
        f.role = role;
        f.time = d[off + EF.time];
        f.offMs = NaN;
        f.shownAt = -1;
        markGhost(id, snap);
        break;
      }
      case Evt.strike:
      case Evt.collision:
      case Evt.edgeHit:
      case Evt.pulsarFire: {
        // The Governor's Deferred Flash is written just before the raw event it snapped:
        // offset = landed time − physical time.
        const sr = snap[SH.sampleRate] || 48000;
        const t = d[off + EF.time];
        for (const f of flashes) {
          if (f.id === id && Number.isNaN(f.offMs) && Math.abs(f.time - t) < sr) f.offMs = ((f.time - t) / sr) * 1000;
        }
        if (type === Evt.strike) markGhost(id, snap);
        break;
      }
      case Evt.damage:
        map.damage(d[off + EF.a], now);
        break;
      case Evt.corruptionStage:
        corruption = d[off + EF.a] | 0;
        break;
      case Evt.dimensionLoaded:
      case Evt.chipSwapped:
      case Evt.boot:
        map.rebaseSoon(now);
        cleanAt = now + 300; // once the rewrite has landed
        break;
      default:
        break;
    }
  };

  const markGhost = (id: number, snap: Float64Array): void => {
    const i = idIndex.get(id);
    if (i === undefined) return;
    const o = SNAP_HEADER + i * OBJ_STRIDE;
    const owner = snap[o + OF.owner];
    if ((owner >= 1 && owner <= 23) || (snap[o + OF.flags] & Flag.GhostMade) !== 0) ghostGlow = 1;
  };

  // ── Drawing pieces ──
  // Beat Rings change only when a Pulsar moves, so they live in their own cached layer.
  const rings = document.createElement('canvas');
  const rg = rings.getContext('2d')!;
  let ringKey = NaN;
  const drawRings = (snap: Float64Array, n: number): void => {
    const short = pxPerSu();
    const bpb = snap[SH.beatsPerBar] > 0 ? snap[SH.beatsPerBar] : 4;
    const band = snap[SH.captureBand] > 0 ? snap[SH.captureBand] * short : 0;
    let key = cssW * 7 + cssH * 13 + bpb * 101 + Math.round(band) * 17 + dpr * 3 + Math.round(short * 10) * 19;
    for (let i = 0; i < n; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (snap[o + OF.kind] !== Kind.Pulsar) continue;
      toScreen(snap[o + OF.x], snap[o + OF.y], pt);
      key = (key * 31 + Math.round(pt.x) * 7 + Math.round(pt.y) * 131 + (snap[o + OF.flags] & Flag.Anchor)) % 2147483647;
    }
    if (key !== ringKey) {
      ringKey = key;
      if (rings.width !== canvas.width || rings.height !== canvas.height) {
        rings.width = canvas.width;
        rings.height = canvas.height;
      }
      rg.setTransform(1, 0, 0, 1, 0, 0);
      rg.clearRect(0, 0, rings.width, rings.height);
      rg.setTransform(dpr, 0, 0, dpr, 0, 0);
      g = rg;
      paintRings(rg, snap, n, short, bpb, band);
      g = ctx;
    }
    ctx.drawImage(rings, 0, 0, cssW, cssH);
  };
  const paintRings = (c: CanvasRenderingContext2D, snap: Float64Array, n: number, short: number, bpb: number, band: number): void => {
    const beatSu = 0.5 / bpb;
    const maxR = Math.hypot(cssW, cssH);
    let drawn = 0;
    c.lineWidth = 1;
    for (let i = 0; i < n && drawn < 8; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (snap[o + OF.kind] !== Kind.Pulsar) continue;
      drawn++;
      toScreen(snap[o + OF.x], snap[o + OF.y], pt);
      const anchor = (snap[o + OF.flags] & Flag.Anchor) !== 0;
      for (let k = 1; k <= bpb * 2; k++) {
        const r = k * beatSu * short;
        if (r > maxR) break;
        const bar = k % bpb === 0;
        const second = k > bpb;
        const a = (bar ? 0.3 : 0.15) * (second ? 0.45 : 1) * (anchor ? 1 : 0.7);
        if (band > 1 && !second && anchor) {
          // The snap band: where matter softly locks to the beat.
          c.strokeStyle = 'rgba(255,178,46,0.02)';
          c.lineWidth = band;
          c.beginPath();
          c.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          c.stroke();
          c.lineWidth = 1;
        }
        c.strokeStyle = `rgba(255,178,46,${a})`;
        if (!bar) c.setLineDash([2, 4]);
        c.beginPath();
        c.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        c.stroke();
        if (!bar) c.setLineDash([]);
        if (!second) {
          // Beat number on the ring at 45°.
          const lx = pt.x + r * 0.7071 + 2;
          const ly = pt.y - r * 0.7071 - LINE_HEIGHT;
          blit(String((k % bpb) + 1), 'rgba(255,178,46,0.9)', lx, ly, a * 2.2);
        }
      }
    }
  };

  const drawOwnership = (snap: Float64Array, rep: Float64Array | null): void => {
    if (!rep || !(rep[RH.seq] > 0)) return;
    ctx.lineWidth = 1;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 25; i++) {
        const owner = i < 23 ? rep[REPORT_UNITS_BASE + i] : i === 23 ? rep[RH.noiseOwner] : rep[RH.dacOwner];
        if (!(owner >= 0) || Number.isNaN(pipX[i])) continue;
        const idx = idIndex.get(owner);
        if (idx === undefined) continue;
        const o = SNAP_HEADER + idx * OBJ_STRIDE;
        if (isFnord(snap, o)) continue;
        const ghost = (snap[o + OF.owner] >= 1 && snap[o + OF.owner] <= 23) || (snap[o + OF.flags] & Flag.GhostMade) !== 0;
        if ((pass === 1) !== ghost) continue;
        const flags = i < 23 ? rep[REPORT_UNIT_FLAGS_BASE + i] | 0 : UnitFlag.Sounding;
        const kind = snap[o + OF.kind] | 0;
        const hue = flags & UnitFlag.Visitor ? HOME_HUES[Kind.Visitor] : (HOME_HUES[kind] ?? 0xa9c8ff);
        const sounding = (flags & UnitFlag.Sounding) !== 0;
        toScreen(snap[o + OF.x], snap[o + OF.y], pt);
        const sx = pipX[i];
        const sy = pipY[i] + 2;
        ctx.strokeStyle = css(hue, sounding ? 0.34 : 0.16);
        if (ghost) ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(sx, (sy + pt.y) * 0.5, pt.x, pt.y);
        ctx.stroke();
        if (ghost) ctx.setLineDash([]);
        ctx.fillStyle = css(hue, 0.5);
        ctx.fillRect(Math.round(sx) - 1, Math.round(sy), 2, 1);
      }
    }
  };

  const drawObjectLabels = (snap: Float64Array, n: number): void => {
    const short = pxPerSu();
    let labels = 0;
    for (let i = 0; i < n && labels < 40; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      const kind = snap[o + OF.kind] | 0;
      if (kind === Kind.Pulse || kind === Kind.Spark) continue;
      if (isFnord(snap, o)) continue;
      const id = snap[o + OF.id] | 0;
      const flags = snap[o + OF.flags];
      const owner = snap[o + OF.owner] | 0;
      let s: string;
      let color = FAINT;
      toScreen(snap[o + OF.x], snap[o + OF.y], pt);
      if (kind === Kind.Visitor) {
        const vt = snap[o + OE.visitor.type] | 0;
        s = `${DAEMONS[vt] ?? 'proc.d'} ${id}`;
        color = MINT;
      } else {
        const tag = kind === Kind.Pulsar && flags & Flag.Anchor ? 'ANC' : (KIND_TAG[kind] ?? '???');
        const patch = deps.patchOf?.(id) ?? -2;
        let what: string;
        if (kind === Kind.Pulsar) what = RATE_NAMES[snap[o + OE.pulsar.rate] | 0] ?? '';
        else if (patch >= -1) {
          const rep = deps.channels.reportMain.read();
          what = patchNamesOf(chipForObject(kind, false, rep[RH.chipA], rep[RH.chipB]))[patch + 1] ?? 'OWN';
        }
        else {
          const role = lastRole.get(id);
          what = role !== undefined ? (ROLE_NAMES[role] ?? '').toUpperCase() : '';
        }
        s = `${tag}.${hex2(id)}${what ? ' ' + what : ''}`;
        if (owner >= 1 && owner <= 23) s += ` G${owner}`;
        else if (owner >= 100 || flags & Flag.Temporary) s += ' V';
        if (flags & Flag.Corrupted) color = HOT;
        else if (flags & Flag.Muted) color = 'rgba(169,200,255,0.3)';
      }
      const r = Math.max(3, snap[o + OF.radius] * short);
      const lx = pt.x + r * 0.75 + 4;
      const ly = pt.y - r * 0.75 - LINE_HEIGHT;
      // Leader tick from the object to the label.
      ctx.strokeStyle = 'rgba(169,200,255,0.25)';
      ctx.beginPath();
      ctx.moveTo(pt.x + r * 0.72, pt.y - r * 0.72);
      ctx.lineTo(lx - 1, ly + LINE_HEIGHT - 1);
      ctx.stroke();
      blit(s, color, lx, ly, 0.85, true);
      labels++;
    }
  };

  const drawFlashes = (now: number, rm: boolean): void => {
    const af = audibleFrame();
    let shown = 0;
    for (const f of flashes) {
      if (f.shownAt === -2) continue;
      if (f.shownAt === -1) {
        if (af === Infinity || f.time <= af || f.time < 0) {
          f.shownAt = now;
          // A newer decision on the same object replaces the old label.
          for (const q of flashes) if (q !== f && q.key === f.key && q.shownAt >= 0) q.shownAt = -2;
        } else continue;
      }
      const k = (now - f.shownAt) / FLASH_MS;
      if (k >= 1) {
        f.shownAt = -2;
        continue;
      }
      if (shown >= 14) continue;
      shown++;
      toScreen(f.x, f.y, pt);
      const oi = f.id >= 0 ? idIndex.get(f.id) : undefined;
      const rad = oi !== undefined ? Math.max(3, lastSnap[SNAP_HEADER + oi * OBJ_STRIDE + OF.radius] * pxPerSu()) : 6;
      const off = Number.isNaN(f.offMs) ? '' : ` ${f.offMs >= 0 ? '+' : '-'}${Math.round(Math.abs(f.offMs))}MS`;
      const s = `${(ROLE_NAMES[f.role] ?? '?').toUpperCase()}${off}`;
      const rise = rm ? 0 : k * 8;
      const a = 0.9 * Math.pow(1 - k, 1.5);
      blit(s, css(ROLE_HUES[f.role] ?? 0xa9c8ff, 1), pt.x - 10, pt.y + rad + 4 - rise, a, true);
    }
  };

  // The info block changes slowly: it is redrawn into its own canvas at 4 Hz and blitted.
  const INFO_X = 12;
  const INFO_Y = 66;
  const INFO_W = 200;
  const INFO_H = 240;
  const info = document.createElement('canvas');
  const ig = info.getContext('2d')!;
  let infoAt = 0;
  const drawInfo = (snap: Float64Array, rep: Float64Array | null, now: number): void => {
    if (now >= infoAt) {
      infoAt = now + 250;
      const bw = Math.round(INFO_W * dpr);
      const bh = Math.round(INFO_H * dpr);
      if (info.width !== bw || info.height !== bh) {
        info.width = bw;
        info.height = bh;
      }
      ig.setTransform(1, 0, 0, 1, 0, 0);
      ig.clearRect(0, 0, bw, bh);
      ig.setTransform(dpr, 0, 0, dpr, 0, 0);
      g = ig;
      fillInfo(snap, rep);
      g = ctx;
    }
    ctx.drawImage(info, INFO_X, INFO_Y, INFO_W, INFO_H);
  };
  const fillInfo = (snap: Float64Array, rep: Float64Array | null): void => {
    const x = 0;
    let y = 0;
    const lh = LINE_HEIGHT + 3;
    const row = (k: string, v: string, vc = PALE): void => {
      blit(k, FAINT, x, y, 0.8);
      blit(v, vc, x + 48, y, 0.9);
      y += lh;
    };
    row('XPORT', channels.shared ? 'SHARED' : 'POSTMESSAGE', channels.shared ? MINT : PALE);
    const a = rep && rep[RH.seq] > 0 ? rep[RH.chipA] : -1;
    const sa = a >= 0 ? a : 0;
    row('SND A', `${(SOUND_CHIP_KEYS[sa] ?? '?').toUpperCase()} R${rev('sound', sa)}`);
    const b = snap[SH.soundB];
    row('SND B', Number.isFinite(b) && b >= 0 ? `${(SOUND_CHIP_KEYS[b] ?? '?').toUpperCase()} R${rev('sound', b)}` : '----', Number.isFinite(b) && b >= 0 ? PALE : FAINT);
    const v = snap[SH.video] >= 0 ? snap[SH.video] | 0 : 0;
    row('VIDEO', `${(VIDEO_CHIP_KEYS[v] ?? '?').toUpperCase()} R${rev('video', v)}`);
    for (const note of deps.chipNotes?.() ?? []) row('NOTE', note, FAINT);
    const pr = rep && rep[RH.seq] > 0 ? Math.min(4, Math.max(1, rep[RH.pressure] | 0 || 1)) : 1;
    row('PRESS', `${pr} ${PRESSURE_NAMES[pr]}`, pr >= 4 ? HOT : pr >= 3 ? '#ffb22e' : PALE);
    const cs = Math.max(corruption, snap[SH.corruptionStage] | 0);
    row('CORR', `${cs} ${CORRUPTION_NAMES[cs] ?? ''}`, cs >= 3 ? HOT : cs >= 1 ? '#ffb22e' : PALE);
    if (rep && rep[RH.seq] > 0) {
      const held = 23 - Math.max(0, Math.min(23, rep[RH.free] | 0));
      row('UNITS', `${held}/23 V${rep[RH.voiceCount] | 0}`);
    }
    for (const [k, v] of XRAY_LORE_ROWS) row(k, v, FAINT);
    // Process list: Visitors as daemons. One of them is never listed.
    const n = Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS);
    let listed = 0;
    for (let i = 0; i < n && listed < 9; i++) {
      const o = SNAP_HEADER + i * OBJ_STRIDE;
      if (snap[o + OF.kind] !== Kind.Visitor || isFnord(snap, o)) continue;
      if (listed === 0) {
        y += 3;
        blit('PID  PROC', FAINT, x, y, 0.7);
        y += lh;
      }
      const id = snap[o + OF.id] | 0;
      blit(`${String(id).padStart(4, ' ')} ${DAEMONS[snap[o + OE.visitor.type] | 0] ?? 'proc.d'}`, MINT, x, y, 0.85);
      y += lh;
      listed++;
    }
  };

  const mapLayout = (): { x: number; y: number; size: number; w: number; h: number } => {
    const size = Math.min(cssW, cssH) < 520 ? 128 : 256;
    const w = collapsed ? 124 : size + 94;
    const h = (collapsed ? 0 : size + 8) + LINE_HEIGHT + 8;
    return { x: 12, y: cssH - 70 - h, size, w, h };
  };

  const drawMap = (now: number, rm: boolean): void => {
    const L = mapLayout();
    toggle.style.display = 'block';
    toggle.style.left = `${L.x}px`;
    toggle.style.top = `${L.y}px`;
    toggle.style.width = `${L.w}px`;
    toggle.style.height = `${LINE_HEIGHT + 8}px`;
    ctx.fillStyle = 'rgba(3,6,12,0.58)';
    ctx.fillRect(L.x, L.y, L.w, L.h);
    ctx.strokeStyle = 'rgba(125,255,207,0.16)';
    ctx.lineWidth = 1;
    ctx.strokeRect(L.x + 0.5, L.y + 0.5, L.w - 1, L.h - 1);
    const mem = deps.memory();
    blit(collapsed ? '+ WM' : '- WORKING MEMORY', FAINT, L.x + 5, L.y + 4, 0.85);
    if (!mem) {
      blit('NO MAP', 'rgba(169,200,255,0.35)', L.x + L.w - 44, L.y + 4, 0.8);
      return;
    }
    const dmg = map.damaged;
    blit(`DMG ${hex4(dmg)}`, dmg > 0 ? HOT : 'rgba(169,200,255,0.4)', L.x + L.w - 54, L.y + 4, 0.85);
    if (collapsed) return;
    const mx = L.x + 4;
    const my = L.y + LINE_HEIGHT + 8;
    map.draw(ctx, mx, my, L.size, now, rm);
    // Region bands: a hairline at each boundary, address + name on the right, pushed apart.
    const cell = L.size / MAP_SIDE;
    let nextY = -Infinity;
    ctx.fillStyle = 'rgba(125,255,207,0.22)';
    for (const r of REGIONS) {
      const yy = my + (r.start >> 8) * cell;
      if (r.start > 0) ctx.fillRect(mx, Math.round(yy), L.size, 1);
      ctx.fillRect(mx + L.size + 1, Math.round(yy), 3, 1);
      const ly = Math.max(yy - 1, nextY);
      blit(`$${hex4(r.start)} ${REGION_TAG[r.name] ?? r.name}`, r.heals ? FAINT : 'rgba(125,255,207,0.5)', mx + L.size + 6, ly, 0.8);
      nextY = ly + LINE_HEIGHT;
    }
  };

  const drawPip24 = (): void => {
    if (Number.isNaN(p24x)) return;
    // The empty socket outline is always faintly there.
    ctx.strokeStyle = 'rgba(160,190,255,0.11)';
    ctx.lineWidth = 1;
    ctx.strokeRect(p24x + 0.5, p24y + 0.5, p24w - 1, p24h - 1);
    if (pip24 < 0.01) return;
    ctx.globalAlpha = pip24;
    ctx.fillStyle = 'rgba(230,240,255,0.95)';
    ctx.fillRect(p24x, p24y, p24w, p24h);
    ctx.globalAlpha = pip24 * 0.35;
    ctx.fillStyle = 'rgba(200,220,255,0.6)';
    ctx.fillRect(p24x - 2, p24y - 2, p24w + 4, p24h + 4);
    ctx.globalAlpha = 1;
  };

  const drawSocket24 = (now: number, rm: boolean): void => {
    // Bottom-right, above the corner glyph. No text.
    const w = 10;
    const h = 14;
    const x = Math.round(cssW - 52);
    const y = Math.round(cssH - 104);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(169,200,255,0.2)';
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    // Notch and pin stubs.
    ctx.fillStyle = 'rgba(169,200,255,0.2)';
    ctx.fillRect(x + 4, y + 1, 3, 1);
    for (let k = 0; k < 4; k++) {
      ctx.fillRect(x - 2, y + 3 + k * 3, 2, 1);
      ctx.fillRect(x + w + 1, y + 3 + k * 3, 2, 1);
    }
    // One trace, off the board: down, 45°, then straight off the right edge.
    const px0 = x + w + 3;
    const py0 = y + 12;
    const bendX = px0 + 8;
    const bendY = py0 + 8;
    ctx.strokeStyle = 'rgba(169,200,255,0.16)';
    ctx.beginPath();
    ctx.moveTo(px0, py0 + 0.5);
    ctx.lineTo(px0 + 4, py0 + 0.5);
    ctx.lineTo(bendX, bendY + 0.5);
    ctx.lineTo(cssW + 2, bendY + 0.5);
    ctx.stroke();
    // While a finger is on the glass, something travels outward along it.
    if (fingers.size > 0 && !rm) {
      const len = cssW + 2 - bendX;
      const k = ((now / 2300) % 1) * len;
      const g = ctx.createLinearGradient(bendX + k - 10, 0, bendX + k, 0);
      g.addColorStop(0, 'rgba(230,240,255,0)');
      g.addColorStop(1, 'rgba(230,240,255,0.35)');
      ctx.strokeStyle = g;
      ctx.beginPath();
      ctx.moveTo(bendX + k - 10, bendY + 0.5);
      ctx.lineTo(bendX + k, bendY + 0.5);
      ctx.stroke();
    } else if (fingers.size > 0) {
      ctx.strokeStyle = 'rgba(230,240,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(bendX, bendY + 0.5);
      ctx.lineTo(cssW + 2, bendY + 0.5);
      ctx.stroke();
    }
  };

  // ── Frame ──
  /** Frame-interval average: when the page is already struggling, X-Ray paints at half rate. */
  let intervalEma = 16.7;
  let skip = false;
  const frame = (): void => {
    if (!on) return;
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    if (lastFrame > 0) intervalEma += (Math.min(100, now - lastFrame) - intervalEma) * 0.05;
    const dt = lastFrame > 0 ? Math.min(0.1, (now - lastFrame) / 1000) : 0;
    lastFrame = now;
    const rm = reduced();

    const snap = channels.snapMain.read();
    const rep = channels.reportMain.read();
    const hasSnap = snap[SH.seq] > 0;
    lastSnap = snap;
    const n = hasSnap ? Math.min(snap[SH.objectCount] | 0, SNAP_MAX_OBJECTS) : 0;
    if (hasSnap && snap[SH.seq] !== snapSeq) {
      snapSeq = snap[SH.seq];
      idIndex.clear();
      for (let i = 0; i < n; i++) idIndex.set(snap[SNAP_HEADER + i * OBJ_STRIDE + OF.id], i);
      boundary.feed(snap, rep[RH.seq] > 0 ? rep : null);
      if (lastRole.size > 512) lastRole.clear();
    }
    tap.each((d, off) => onEvent(d, off, snap, now));
    ghostGlow = Math.max(0, ghostGlow - dt / 0.6);
    boundary.step(dt, rm ? 2 : 14);
    const attract = deps.attract?.() ?? attractOn(snap);
    const pipTarget = attract ? 0 : fingers.size > 0 ? 1 : ghostGlow > 0.02 ? 0.38 * ghostGlow : 0;
    pip24 += (pipTarget - pip24) * Math.min(1, dt / (pipTarget > pip24 ? 0.05 : 0.25));

    skip = intervalEma > 24 ? !skip : false;
    if (skip) return;

    if (now >= pollAt) {
      pollStrip();
      pollAt = now + PIP_POLL_MS;
    }
    const mem = deps.memory();
    if (now >= cleanAt) {
      cleanAt = now + CLEAN_MS;
      deps.requestClean?.();
    }
    if (mem) {
      hadMemory = true;
      map.scan(mem, now, collapsed ? 4 : 8);
    } else if (hadMemory) {
      hadMemory = false;
      map.reset();
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    boundary.draw(ctx, dpr, MINT_RGB);
    if (hasSnap) {
      drawRings(snap, n);
      drawOwnership(snap, rep);
      drawObjectLabels(snap, n);
    }
    drawFlashes(now, rm);
    if (hasSnap) drawInfo(snap, rep, now);
    drawMap(now, rm);
    drawPip24();
    drawSocket24(now, rm);
  };

  const setOn = (v: boolean): void => {
    if (v === on) return;
    on = v;
    canvas.style.display = v ? 'block' : 'none';
    toggle.style.display = v ? 'block' : 'none';
    if (v) {
      cleanAt = 0;
      resize();
      tap.skip();
      lastFrame = 0;
      raf = requestAnimationFrame(frame);
    } else {
      cancelAnimationFrame(raf);
      flashes.length = 0;
      text.clear();
      infoAt = 0;
    }
  };

  return {
    setOn,
    setClean: (b) => map.setClean(b),
    get on() {
      return on;
    },
    destroy: () => {
      setOn(false);
      ro?.disconnect();
      tt.removeEventListener('pointerdown', onDown, opts);
      tt.removeEventListener('pointerup', onUp, opts);
      tt.removeEventListener('pointercancel', onUp, opts);
      globalThis.removeEventListener?.('blur', onBlur);
      canvas.remove();
      toggle.remove();
    },
  };
}
