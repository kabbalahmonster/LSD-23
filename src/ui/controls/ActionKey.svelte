<!--
  A chunky console key with a ROM icon. Reports tap, hold (after holdMs) and press/release, so the
  same key can be "tap to capture, hold to arm" or "press and hold for Crunch".
-->
<script lang="ts">
  import PixelText from '../font/PixelText.svelte';
  import PixelIcon from '../font/PixelIcon.svelte';
  import { wake } from '../state.svelte';
  import { hex } from '../physics';
  import { PressHold, holdTouch, scrollableAround } from './press-hold';
  import { keyGoesToElement } from '../../input/focus';

  interface Props {
    icon: number;
    label: string;
    /** Pixel art instead of a ROM icon (27: the ENERGY key's four shapes). */
    art?: readonly string[];
    /** Screen-reader name when the visible label is an abbreviation (default: the label). */
    spoken?: string;
    hue?: number;
    active?: boolean;
    holdMs?: number;
    ontap?: () => void;
    onhold?: () => void;
    onpress?: () => void;
    onrelease?: () => void;
  }
  let { icon, label, art, spoken, hue = 0x9fd8ff, active = false, holdMs = 500, ontap, onhold, onpress, onrelease }: Props = $props();

  let down = $state(false);
  let holding = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pid = -1;

  // Press-and-hold keys (Big Crunch): a swipe starting here scrolls the Deck instead of pressing (press-hold.ts).
  const press = new PressHold({
    down: () => {
      wake();
      down = true;
    },
    commit: () => onpress?.(),
    release: () => {
      down = false;
      onrelease?.();
    },
    drop: () => (down = false),
  });

  function start(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    if (onpress) {
      if (down) return;
      if (e.pointerType !== 'touch') (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      press.down(e, scrollableAround(e.currentTarget as Element));
      return;
    }
    wake();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pid = e.pointerId;
    begin();
  }
  function begin(): void {
    down = true;
    holding = false;
    onpress?.();
    if (onhold)
      timer = setTimeout(() => {
        holding = true;
        onhold?.();
      }, holdMs);
  }
  function end(tap: boolean): void {
    if (!down) return;
    down = false;
    if (timer) clearTimeout(timer);
    timer = null;
    onrelease?.();
    if (tap && !holding) ontap?.();
    holding = false;
  }
  function stop(e: PointerEvent): void {
    if (onpress && press.active) {
      if (e.type === 'pointerup') press.up(e);
      else press.cancel(e);
      return;
    }
    if (e.pointerId !== pid) return;
    end(e.type === 'pointerup');
  }
  function key(e: KeyboardEvent): void {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    // Space on a key the mouse (not Tab) focused goes to the world: Big Crunch (input/focus.ts).
    if (e.key === ' ' && !down && !keyGoesToElement(e.currentTarget, 'Space')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'keydown' && !e.repeat && !down) begin();
    if (e.type === 'keyup') end(true);
  }
</script>

<button
  type="button"
  class="key"
  class:down
  class:active
  class:holding
  class:momentary={!!onpress}
  style="--hue:{hex(hue)}"
  aria-label={spoken ?? label}
  aria-pressed={active}
  onpointerdown={start}
  onpointermove={(e) => press.move(e)}
  onpointerup={stop}
  onpointercancel={stop}
  use:holdTouch={press}
  onkeydown={key}
  onkeyup={key}
  oncontextmenu={(e) => e.preventDefault()}
>
  <span class="face">
    {#if art}
      <PixelIcon {art} size={2} color={active || down ? hex(hue) : 'var(--ink)'} glow={active || down} />
    {:else}
      <PixelText text={String.fromCharCode(icon)} size={2} color={active || down ? hex(hue) : 'var(--ink)'} glow={active || down} decorative />
    {/if}
  </span>
  <span class="lab"><PixelText text={label.toUpperCase()} size={1} color="var(--dim)" decorative /></span>
</button>

<style>
  /* Press-and-hold keys (Big Crunch): a swipe that starts here still scrolls; press-hold.ts keeps it from pressing. */
  .key.momentary {
    touch-action: pan-x pan-y;
  }
  .key {
    all: unset;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 7px;
    min-width: 48px;
    padding: 4px 2px 2px;
    cursor: pointer;
    /* A swipe that starts on a key still scrolls the Deck (the browser cancels the press, so no tap). */
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }
  .face {
    display: grid;
    place-items: center;
    width: 44px;
    height: 38px;
    border-radius: 3px;
    background: linear-gradient(180deg, #161b27 0%, #0b0e15 60%, #080a10 100%);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.12),
      inset 0 -2px 0 rgba(0, 0, 0, 0.85),
      0 0 0 1px rgba(150, 180, 255, 0.16),
      0 4px 0 #04050a,
      0 5px 8px rgba(0, 0, 0, 0.7);
    transform: translateY(0);
    transition:
      transform 0.07s,
      box-shadow 0.07s;
  }
  .down .face {
    transform: translateY(3px);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.06),
      inset 0 -1px 0 rgba(0, 0, 0, 0.85),
      0 0 0 1px color-mix(in srgb, var(--hue) 60%, transparent),
      0 1px 0 #04050a,
      0 0 14px color-mix(in srgb, var(--hue) 35%, transparent);
  }
  .active .face {
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.12),
      inset 0 -2px 0 rgba(0, 0, 0, 0.85),
      0 0 0 1px color-mix(in srgb, var(--hue) 70%, transparent),
      0 4px 0 #04050a,
      0 0 16px color-mix(in srgb, var(--hue) 40%, transparent);
  }
  .holding .face {
    animation: charge 0.5s ease-out both;
  }
  @keyframes charge {
    to {
      box-shadow:
        inset 0 0 12px color-mix(in srgb, var(--hue) 40%, transparent),
        0 0 0 1px var(--hue),
        0 1px 0 #04050a,
        0 0 18px color-mix(in srgb, var(--hue) 55%, transparent);
    }
  }
  .key:focus-visible .face {
    outline: 1px dashed var(--focus);
    outline-offset: 3px;
  }
</style>
