/**
 * Lab E (checkpoint H5: "gorgeous on the phone without getting hot").
 * Drives the real renderer with the scripted FakeScene: no audio or Sim needed.
 *
 * URL params: q=auto|0..4  crunch=0..1  t=<seconds to seek>  pause=1  ui=0  strobe=1  crowd=<n>
 *             prestart=1 (no world: the breathing point)  dim=1..23  worker=0  force2d=1  rm=1  safe=0
 *             bpm=<n>
 */
import { createChannels, toInits } from '../../src/app/channels';
import { createRenderer } from '../../src/render/host';
import { FakeDriver } from '../../src/render/fake-scene';
import { TS, TOUCH_STATE_MAX } from '../../src/core/protocol';
import { pxToSu, worldSize } from '../../src/core/units';
import { STYLE_PALETTES, writePalette } from '../../src/chips/video/palette';
import { MEM_SIZE } from '../../src/memory/map';
import { FlashAnalyser } from '../../src/safety/flash-analyser';

const qs = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('void');
const channels = createChannels();
const inits = toInits(channels);

const qParam = qs.get('q') ?? 'auto';
const renderer = createRenderer(canvas, inits, {
  cssW: innerWidth,
  cssH: innerHeight,
  dpr: devicePixelRatio,
  quality: qParam === 'auto' ? 'auto' : Number(qParam),
  worker: qs.get('worker') === '0' ? false : 'auto',
  force2d: qs.get('force2d') === '1',
  settings: { safeLight: qs.get('safe') !== '0', reducedMotion: qs.get('rm') === '1' },
  onStats: (s) => {
    (window as unknown as { __stats: unknown }).__stats = s;
  },
});
renderer.debugSafeLight(true);
(window as unknown as { __renderer: unknown }).__renderer = renderer;
/** Record `n` frames of Safe Light input/output and replay them through the JS reference analyser. */
(window as unknown as { __flashTest: unknown }).__flashTest = async (n = 180) => {
  const r = await renderer.record(n);
  const judge = (lum: Float32Array[], red: Float32Array[]) => {
    const a = new FlashAnalyser();
    let max = 0;
    let flagged = 0;
    let maxStep = 0;
    for (let i = 0; i < lum.length; i++) {
      const f = a.pushCells(lum[i], red[i], r.dt[i]);
      max = Math.max(max, f);
      if (f > a.areaLimit) flagged++;
      if (i > 0) {
        let mean = 0;
        let prev = 0;
        for (let c = 0; c < lum[i].length; c++) {
          mean += lum[i][c];
          prev += lum[i - 1][c];
        }
        maxStep = Math.max(maxStep, Math.abs(mean - prev) / lum[i].length);
      }
    }
    return { maxFraction: max, flaggedFrames: flagged, maxMeanLumStep: maxStep };
  };
  return { frames: r.dt.length, input: judge(r.inLum, r.inRed), output: judge(r.outLum, r.outRed) };
};

const ws = () => worldSize(innerWidth, innerHeight);
const prestart = qs.get('prestart') === '1';
const driver = new FakeDriver(channels, {
  worldW: ws().w,
  worldH: ws().h,
  crunch: Number(qs.get('crunch') ?? 0.3),
  strobe: qs.get('strobe') === '1',
  crowd: Number(qs.get('crowd') ?? 0),
  bpm: Number(qs.get('bpm') ?? 124),
});
const sr = driver.scene.o.sampleRate;
if (qs.has('t')) driver.seek(Number(qs.get('t')) * sr);
if (qs.get('pause') === '1') driver.setPaused(true);

// Working Memory stand-in with a palette, so the setMemory path is exercised.
const memBuf = channels.shared ? new SharedArrayBuffer(MEM_SIZE) : new ArrayBuffer(MEM_SIZE);
const pokedBuf = channels.shared ? new SharedArrayBuffer(MEM_SIZE / 8) : new ArrayBuffer(MEM_SIZE / 8);
const mem = new Uint8Array(memBuf);
const dimSel = $<HTMLSelectElement>('dim');
const names = ['Chiptune', '16-Bit FM', 'Tracker', 'Synthwave', 'House', 'Techno', 'Acid', 'Trance', 'Electro', 'Jungle', 'UK Garage', 'Dubstep', 'Trap', 'Footwork', 'Boom Bap', 'Gabber', 'Punk', 'Thrash', 'Glitch / IDM', 'Dub', 'Krautrock', 'Minimalism', 'Ambient'];
names.forEach((n, i) => dimSel.add(new Option(`${String(i + 1).padStart(2, '0')} ${n}`, String(i + 1))));
const setDim = (n: number) => {
  const [tint, accent] = STYLE_PALETTES[(n - 1 + 23) % 23];
  writePalette(mem, 0, tint, accent);
  renderer.setMemory({ mem: channels.shared ? memBuf : memBuf.slice(0), poked: pokedBuf, shared: channels.shared });
};
dimSel.value = qs.get('dim') ?? '5';
setDim(Number(dimSel.value));
dimSel.onchange = () => setDim(Number(dimSel.value));

// Touch state (Main's job in the app): instant glow, before anything else is ready.
const pointers = new Map<number, { x: number; y: number; down: number }>();
const tmp = { x: 0, y: 0 };
let touchedOnce = !prestart;
function writeTouches(): void {
  const f = channels.touchState.writeFrame();
  let k = 0;
  for (const [id, p] of pointers) {
    if (k >= TOUCH_STATE_MAX) break;
    const o = TS.base + k * TS.stride;
    f[o + TS.id] = id;
    f[o + TS.x] = p.x;
    f[o + TS.y] = p.y;
    f[o + TS.downMs] = p.down;
    f[o + TS.state] = 1;
    f[o + TS.radius] = 0;
    f[o + TS.targetId] = -1;
    k++;
  }
  f[TS.count] = k;
  f[TS.perfMs] = performance.timeOrigin + performance.now();
  f[TS.seq] = (f[TS.seq] || 0) + 1;
  channels.touchState.publish();
}
canvas.addEventListener('pointerdown', (e) => {
  pxToSu(e.clientX, e.clientY, innerWidth, innerHeight, tmp);
  pointers.set(e.pointerId, { x: tmp.x, y: tmp.y, down: performance.timeOrigin + performance.now() });
  writeTouches();
  if (touchedOnce) driver.scene.tap(driver.audible() + 0.03 * sr, tmp.x, tmp.y);
  touchedOnce = true;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  pxToSu(e.clientX, e.clientY, innerWidth, innerHeight, tmp);
  p.x = tmp.x;
  p.y = tmp.y;
  writeTouches();
});
const up = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  writeTouches();
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);

addEventListener('resize', () => {
  renderer.resize(innerWidth, innerHeight, devicePixelRatio);
  driver.scene.o.worldW = ws().w;
  driver.scene.o.worldH = ws().h;
});

// Controls.
const quality = $<HTMLSelectElement>('quality');
quality.value = qParam;
quality.onchange = () => renderer.setQuality(quality.value === 'auto' ? 'auto' : Number(quality.value));
const crunch = $<HTMLInputElement>('crunch');
crunch.value = String(driver.scene.o.crunch);
const crunchV = $('crunchV');
const syncCrunch = () => {
  driver.scene.o.crunch = Number(crunch.value);
  crunchV.textContent = Number(crunch.value).toFixed(2);
};
crunch.oninput = syncCrunch;
syncCrunch();
$<HTMLInputElement>('elastic').oninput = (e) => (driver.scene.o.elasticity = Number((e.target as HTMLInputElement).value));
$<HTMLInputElement>('visc').oninput = (e) => (driver.scene.o.viscosity = Number((e.target as HTMLInputElement).value));
const safe = $<HTMLInputElement>('safe');
const rm = $<HTMLInputElement>('rm');
safe.checked = qs.get('safe') !== '0';
rm.checked = qs.get('rm') === '1';
const syncSettings = () => renderer.setSettings({ safeLight: safe.checked, reducedMotion: rm.checked });
safe.onchange = syncSettings;
rm.onchange = syncSettings;
$('bang').onclick = () => driver.scene.bangSoon(driver.audible());
const crowdB = $('crowd');
crowdB.onclick = () => {
  const o = driver.scene.o;
  o.crowd = o.crowd === 0 ? 12 : o.crowd === 12 ? 30 : 0;
  crowdB.textContent = `crowd ${o.crowd}`;
};
crowdB.textContent = `crowd ${driver.scene.o.crowd}`;
const strobeB = $('strobe');
strobeB.onclick = () => {
  driver.scene.o.strobe = !driver.scene.o.strobe;
  strobeB.textContent = `strobe ${driver.scene.o.strobe ? 'ON' : 'off'}`;
};
strobeB.textContent = `strobe ${driver.scene.o.strobe ? 'ON' : 'off'}`;
const pauseB = $('pause');
pauseB.onclick = () => {
  driver.setPaused(!driver.paused);
  pauseB.textContent = driver.paused ? 'play' : 'pause';
};
const panel = $('panel');
const toggle = () => panel.classList.toggle('hidden');
$('toggle').onclick = toggle;
addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'h') toggle();
  if (e.key === 'b') driver.scene.bangSoon(driver.audible());
});
if (qs.get('ui') === '0') panel.style.display = 'none';

// Pump the fake world (Sim + audio + Main's clock sync) every frame.
const readout = $('readout');
let lastReadout = 0;
function loop(): void {
  if (touchedOnce) driver.pump();
  if (!channels.shared) {
    // postMessage transport: ship what the producers wrote.
    for (const name of ['snapRender', 'reportRender', 'touchState'] as const) {
      const d = channels[name].drainOutgoing();
      if (d) renderer.ingest(name, d);
    }
    const ev = channels.eventsRender.drainOutgoing();
    if (ev) renderer.ingest('eventsRender', ev);
    renderer.ingest('clock', { i32: channels.clock.i32.slice(), f64: channels.clock.f64.slice() });
  }
  const now = performance.now();
  if (now - lastReadout > 400) {
    lastReadout = now;
    const s = renderer.stats();
    const bar = Math.floor(driver.audible() / driver.scene.spBar) + 1;
    readout.textContent =
      `${s.mode} ${renderer.mode} ${channels.shared ? 'SAB' : 'postMessage'}\n` +
      `fps ${s.fps.toFixed(1)}  frame ${s.frameMs.toFixed(1)} ms\n` +
      `cpu ${s.cpuMs.toFixed(1)}  gpu ${s.gpuMs > 0 ? s.gpuMs.toFixed(1) : 'n/a'}\n` +
      `quality ${s.quality}${s.qualityAuto ? ' auto' : ''}  ${s.width}×${s.height}\n` +
      `injectors ${s.injectors}/23  sharing ${s.sharing}\n` +
      `safe light ${(s.safeLightFraction * 100).toFixed(0)}% cells  engage ${s.safeLightEngage.toFixed(2)}\n` +
      `bar ${bar}  ${s.renderer.slice(0, 40)}`;
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
