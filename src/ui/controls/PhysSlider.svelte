<!--
  A slider with mass (06 "Physical controls"): the cap chases the finger on a slightly underdamped
  spring (small overshoot), keeps its momentum when flung, bounces softly off the ends and settles
  into named detents. The value sent is the cap's physical position, so sound follows what you see.
  Each slider captures its own pointer: one finger can hold it while others play. A touch on a
  horizontal slider only becomes a drag once it moves sideways (axis-drag.ts); a vertical swipe
  scrolls the panel and leaves the value alone.
-->
<script lang="ts">
  import { Spring, onFrame, hex } from '../physics';
  import { ui, wake, actions } from '../state.svelte';
  import { panAt } from '../blip';
  import { AxisDrag, holdScroll, type PointerLike } from './axis-drag';
  import PixelText from '../font/PixelText.svelte';

  interface Stop {
    at: number;
    label: string;
  }
  interface Props {
    label: string;
    value: number;
    onchange: (v: number) => void;
    lo?: string;
    hi?: string;
    stops?: Stop[];
    hue?: number;
    big?: boolean;
    /** Vertical fader (bottom = 0). */
    vertical?: boolean;
    /** Spoken value for screen readers. */
    format?: (v: number) => string;
    /** Blip degree steps across the travel (controls that sound); 0 = silent. */
    blipSteps?: number;
    /** One-line mixer row: no head or end labels (the parent labels it). */
    compact?: boolean;
    /** No head row (the parent shows the label), but keep the end labels. */
    nohead?: boolean;
    /** The far end's label is a button (a slider that needs something chosen first). */
    hiTap?: () => void;
    /** It doesn't do anything yet: drawn dim, still moves. */
    idle?: boolean;
  }
  let { label, value, onchange, lo = '', hi = '', stops = [], hue = 0x9fd8ff, big = false, vertical = false, format, blipSteps = 14, compact = false, nohead = false, hiTap, idle = false }: Props = $props();

  const blipKey = {};
  /** Controls that sound: an in-key blip as the cap crosses each step, panned to where the cap is. */
  function blip(x: number): void {
    if (!blipSteps || !track) return;
    const r = track.getBoundingClientRect();
    const cxPx = vertical ? r.left + r.width / 2 : r.left + capW / 2 + x * usable;
    actions.blip(blipKey, x, panAt(cxPx, innerWidth), { steps: blipSteps });
  }

  let track: HTMLDivElement | undefined = $state();
  let width = $state(240);
  let height = $state(200);
  let pos = $state(0);
  const spring = new Spring(0, 900, 38);
  let mode: 'rest' | 'held' | 'free' | 'settle' = 'rest';
  let lastSent = -1;
  let lastTouch = -1e9;
  let grab: { id: number; off: number; lastX: number; lastT: number; v: number } | null = null;
  let running = false;

  // Initialise from the incoming value once.
  let inited = false;
  $effect.pre(() => {
    if (!inited) {
      spring.snap(value);
      pos = value;
      inited = true;
    }
  });

  // Adopt values the world sets (Dice, Dimension load) once the player has let go for a while.
  $effect(() => {
    const v = value;
    if (mode === 'rest' && performance.now() - lastTouch > 700 && Math.abs(v - spring.x) > 0.01) {
      spring.k = 140;
      spring.c = 20;
      spring.target = v;
      lastSent = v; // don't echo it back
      mode = 'settle';
      run(false);
    }
  });

  /** Cap length along the travel axis. */
  const capW = $derived(big ? 30 : 18);
  const len = $derived(vertical ? height : width);
  const usable = $derived(Math.max(1, len - capW));
  const current = $derived(stops.length ? stops.reduce((a, s) => (Math.abs(s.at - pos) < Math.abs(a.at - pos) ? s : a), stops[0]) : null);

  function valueAt(clientX: number, clientY: number): number {
    if (!track) return 0;
    const r = track.getBoundingClientRect();
    if (vertical) return 1 - (clientY - r.top - capW / 2) / Math.max(1, r.height - capW);
    return (clientX - r.left - capW / 2) / Math.max(1, r.width - capW);
  }

  function run(send = true): void {
    if (running) return;
    running = true;
    onFrame((dt) => {
      if (mode === 'held' || mode === 'settle') {
        spring.step(dt);
        if (mode === 'settle' && spring.settled(0.0008)) {
          spring.snap();
          mode = 'rest';
        }
      } else if (mode === 'free') {
        spring.v *= Math.exp(-5.5 * dt);
        spring.x += spring.v * dt;
        if (Math.abs(spring.v) < 0.12) {
          const near = stops.find((s) => Math.abs(s.at - spring.x) < 0.06);
          spring.target = near ? near.at : Math.min(1, Math.max(0, spring.x));
          spring.k = 500;
          spring.c = 30;
          mode = 'settle';
        }
      }
      // Soft end stops: bounce with loss.
      if (spring.x < 0) {
        spring.x = 0;
        if (spring.v < 0) spring.v = -spring.v * 0.35;
      } else if (spring.x > 1) {
        spring.x = 1;
        if (spring.v > 0) spring.v = -spring.v * 0.35;
      }
      pos = spring.x;
      if (send && Math.abs(spring.x - lastSent) > 0.002) {
        lastSent = spring.x;
        onchange(Math.min(1, Math.max(0, spring.x)));
        blip(Math.min(1, Math.max(0, spring.x)));
      }
      if (mode === 'rest') {
        if (send && lastSent !== spring.x) onchange(Math.min(1, Math.max(0, spring.x)));
        lastSent = spring.x;
        running = false;
        return false;
      }
    });
  }

  /** Where the value stood when a drag began, for a drag the browser takes back (pointercancel). */
  let before = 0;

  function grabAt(p: PointerLike): void {
    const v = valueAt(p.clientX, p.clientY);
    const onCap = Math.abs(v - spring.x) * usable < capW * 0.8;
    before = Math.min(1, Math.max(0, spring.target));
    grab = { id: p.pointerId, off: onCap ? v - spring.x : 0, lastX: v, lastT: performance.now(), v: 0 };
    spring.k = 900;
    spring.c = 38;
    spring.target = Math.min(1.04, Math.max(-0.04, v - grab.off));
    mode = 'held';
    lastTouch = performance.now();
    run();
  }

  function dragTo(p: PointerLike): void {
    if (!grab || grab.id !== p.pointerId) return;
    const v = valueAt(p.clientX, p.clientY);
    const now = performance.now();
    const dt = Math.max(1, now - grab.lastT) / 1000;
    grab.v = 0.6 * grab.v + 0.4 * ((v - grab.lastX) / dt);
    grab.lastX = v;
    grab.lastT = now;
    spring.target = Math.min(1.04, Math.max(-0.04, v - grab.off));
    lastTouch = now;
  }

  function letGo(p: PointerLike): void {
    if (!grab || grab.id !== p.pointerId) return;
    const flung = grab.v;
    grab = null;
    lastTouch = performance.now();
    if (Math.abs(flung) > 0.6 && !ui.reducedMotion) {
      spring.v = flung;
      mode = 'free';
    } else {
      const near = stops.find((s) => Math.abs(s.at - spring.target) < 0.04);
      spring.target = near ? near.at : Math.min(1, Math.max(0, spring.target));
      mode = 'settle';
    }
    run();
  }

  /** The browser took the touch away mid-drag: the value goes back where it was. */
  function putBack(): void {
    if (!grab) return;
    grab = null;
    lastTouch = performance.now();
    spring.target = before;
    spring.k = 500;
    spring.c = 30;
    mode = 'settle';
    run();
  }

  // Panels scroll up and down, so a touch on a horizontal slider waits to see which way it's going
  // (axis-drag.ts). A vertical fader drags along the scroll axis itself, so it grabs at once.
  const gesture = new AxisDrag('x', { capture: (id) => track?.setPointerCapture(id), grab: grabAt, move: dragTo, release: letGo, cancel: putBack });
  $effect.pre(() => {
    gesture.axis = vertical ? 'y' : 'x';
    gesture.touchWaits = !vertical;
  });

  function down(e: PointerEvent): void {
    if (e.button > 0) return;
    e.stopPropagation();
    // Mouse and pen: no text selection or focus jump. Touch is left alone so the panel can still scroll.
    if (e.pointerType !== 'touch') e.preventDefault();
    wake();
    gesture.down(e);
  }

  function key(e: KeyboardEvent): void {
    const step = e.shiftKey ? 0.1 : 0.02;
    let t: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') t = spring.target + step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') t = spring.target - step;
    else if (e.key === 'PageUp') t = spring.target + 0.1;
    else if (e.key === 'PageDown') t = spring.target - 0.1;
    else if (e.key === 'Home') t = 0;
    else if (e.key === 'End') t = 1;
    if (t === null) return;
    e.preventDefault();
    e.stopPropagation();
    spring.target = Math.min(1, Math.max(0, t));
    spring.k = 500;
    spring.c = 30;
    mode = 'settle';
    lastTouch = performance.now();
    run();
  }

  const fill = $derived(Math.min(1, Math.max(0, pos)));
  /** CSS for a point at fraction t along the travel axis. */
  const at = (t: number): string => (vertical ? `bottom:${capW / 2 + t * usable}px` : `left:${capW / 2 + t * usable}px`);
  const spoken = $derived(format ? format(fill) : current ? current.label : `${Math.round(fill * 100)}%`);
</script>

{#snippet hiLabel()}
  {#if hiTap}
    <button type="button" class="hitap" aria-label={hi} onclick={hiTap}><PixelText text={hi.toUpperCase()} size={1} color={hex(hue)} glow /></button>
  {:else}
    <PixelText text={hi.toUpperCase()} size={1} color="var(--faint)" decorative />
  {/if}
{/snippet}

<div class="slider" class:big class:vertical class:compact class:idle style="--hue:{hex(hue)};--fill:{fill}">
  <div class="head" class:hidden={compact || nohead}>
    <PixelText text={label.toUpperCase()} size={1} color="var(--dim)" decorative />
    {#if current}
      <PixelText text={current.label.toUpperCase()} size={1} color={hex(hue)} glow decorative />
    {:else if vertical}
      <span class="blank"></span>
    {/if}
  </div>
  {#if vertical && hi}
    <div class="end">{@render hiLabel()}</div>
  {/if}
  <div
    class="track"
    bind:this={track}
    bind:clientWidth={width}
    bind:clientHeight={height}
    aria-orientation={vertical ? 'vertical' : 'horizontal'}
    role="slider"
    tabindex="0"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(fill * 100)}
    aria-valuetext={spoken}
    use:holdScroll={gesture}
    onpointerdown={down}
    onpointermove={(e) => gesture.move(e)}
    onpointerup={(e) => gesture.up(e)}
    onpointercancel={(e) => gesture.cancel(e)}
    onkeydown={key}
  >
    <span class="rail"></span>
    <span class="lit" style="{vertical ? 'height' : 'width'}:{capW / 2 + fill * usable}px"></span>
    {#each Array.from({ length: 11 }, (_, i) => i / 10) as t (t)}
      <span class="tick" style={at(t)}></span>
    {/each}
    {#each stops as s (s.at)}
      <span class="stop" class:on={current === s} style={at(s.at)}></span>
    {/each}
    <span class="cap" style="transform:{vertical ? `translateY(${-pos * usable}px)` : `translateX(${pos * usable}px)`}">
      <span class="grip"></span>
    </span>
  </div>
  {#if vertical && lo}
    <div class="end"><PixelText text={lo.toUpperCase()} size={1} color="var(--faint)" decorative /></div>
  {:else if !vertical && !compact && (lo || hi)}
    <div class="ends">
      <PixelText text={lo.toUpperCase()} size={1} color="var(--faint)" decorative />
      {@render hiLabel()}
    </div>
  {/if}
</div>

<style>
  .idle .track {
    opacity: 0.4;
  }
  .hitap {
    all: unset;
    position: relative;
    cursor: pointer;
  }
  /* A small label, a finger-sized target. */
  .hitap::after {
    content: '';
    position: absolute;
    inset: -18px -10px;
  }
  .hitap:focus-visible {
    outline: 1px dashed var(--focus);
  }
  /* A swipe up or down on a slider still scrolls the panel: only a sideways drag is the slider's. */
  .slider {
    display: flex;
    flex-direction: column;
    gap: 6px;
    touch-action: pan-y;
  }
  .head,
  .ends {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: 9px;
  }
  .track {
    position: relative;
    height: 30px;
    cursor: grab;
    touch-action: pan-y;
    outline: none;
  }
  .hidden {
    display: none !important;
  }
  .compact .track {
    height: 26px;
  }
  .big .track {
    height: 46px;
  }
  .track:focus-visible {
    outline: 1px dashed var(--focus);
    outline-offset: 3px;
  }
  .rail,
  .lit {
    position: absolute;
    top: 50%;
    left: 0;
    height: 2px;
    transform: translateY(-50%);
  }
  .rail {
    right: 0;
    background: rgba(150, 180, 255, 0.12);
    box-shadow: 0 1px 0 rgba(0, 0, 0, 0.8);
  }
  .lit {
    background: var(--hue);
    box-shadow:
      0 0 6px var(--hue),
      0 0 14px color-mix(in srgb, var(--hue) 40%, transparent);
    opacity: calc(0.35 + 0.65 * var(--fill));
  }
  .tick {
    position: absolute;
    top: calc(50% + 5px);
    width: 1px;
    height: 3px;
    background: rgba(150, 180, 255, 0.18);
  }
  .stop {
    position: absolute;
    top: calc(50% - 11px);
    width: 1px;
    height: 22px;
    margin-left: -0.5px;
    background: rgba(150, 180, 255, 0.28);
    transition: background-color 0.3s, box-shadow 0.3s;
  }
  .stop.on {
    background: var(--hue);
    box-shadow: 0 0 5px var(--hue);
  }
  .cap {
    position: absolute;
    top: 50%;
    left: 0;
    width: 18px;
    height: 24px;
    margin-top: -12px;
    border-radius: 2px;
    background: linear-gradient(180deg, #1b2130 0%, #0c0f17 55%, #07090e 100%);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.16),
      inset 0 -1px 0 rgba(0, 0, 0, 0.9),
      0 0 0 1px rgba(150, 180, 255, 0.22),
      0 3px 6px rgba(0, 0, 0, 0.8),
      0 0 10px color-mix(in srgb, var(--hue) calc(20% + 30% * var(--fill)), transparent);
    will-change: transform;
  }
  .big .cap {
    width: 30px;
    height: 40px;
    margin-top: -20px;
  }
  .grip {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 2px;
    height: 60%;
    transform: translate(-50%, -50%);
    background: var(--hue);
    box-shadow:
      0 0 4px var(--hue),
      -6px 0 0 -0.5px rgba(150, 180, 255, 0.15),
      6px 0 0 -0.5px rgba(150, 180, 255, 0.15);
    border-radius: 1px;
  }

  /* ── vertical fader ── */
  .vertical {
    align-items: center;
    height: 100%;
    gap: 7px;
  }
  .vertical .head {
    flex-direction: column;
    gap: 6px;
    min-height: 22px;
  }
  .blank {
    height: 7px;
  }
  .vertical,
  .vertical .track {
    touch-action: none;
  }
  .vertical .track {
    height: auto;
    flex: 1;
    width: 48px;
    min-height: 120px;
  }
  .vertical .rail,
  .vertical .lit {
    top: auto;
    bottom: 0;
    left: 50%;
    width: 2px;
    height: auto;
    transform: translateX(-50%);
  }
  .vertical .rail {
    top: 0;
  }
  .vertical .tick {
    top: auto;
    left: calc(50% + 6px);
    width: 3px;
    height: 1px;
  }
  .vertical .stop {
    top: auto;
    left: calc(50% - 12px);
    width: 24px;
    height: 1px;
    margin: 0 0 -0.5px;
  }
  .vertical .cap {
    top: auto;
    bottom: 0;
    left: 50%;
    width: 40px;
    height: 30px;
    margin: 0 0 0 -20px;
  }
  .vertical .grip {
    width: 60%;
    height: 2px;
    box-shadow:
      0 0 4px var(--hue),
      0 -6px 0 -0.5px rgba(150, 180, 255, 0.15),
      0 6px 0 -0.5px rgba(150, 180, 255, 0.15);
  }
  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    .track,
    .compact .track {
      height: 44px;
    }
  }
</style>
