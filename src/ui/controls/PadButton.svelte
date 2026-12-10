<!--
  A small latching/momentary console button for panels. Reports tap, hold (after holdMs, with a
  charging fill so the hold is visible), and press/release (momentary controls like Stress).
  Sounds a blip on tap (controls that sound), unless `silent`.
-->
<script lang="ts">
  import PixelText from '../font/PixelText.svelte';
  import { hex } from '../physics';
  import { wake, actions } from '../state.svelte';
  import { panAt } from '../blip';
  import { PressHold, holdTouch, scrollableAround } from './press-hold';

  interface Props {
    label: string;
    /** Accessible name (default: label). */
    aria?: string;
    sub?: string;
    hue?: number;
    active?: boolean;
    disabled?: boolean;
    /** Blinking "waiting" state (armed, pending). */
    pending?: boolean;
    holdMs?: number;
    /** Pitch position 0..1 of the tap blip. */
    tone?: number;
    silent?: boolean;
    wide?: boolean;
    ontap?: () => void;
    onhold?: () => void;
    onpress?: () => void;
    onrelease?: () => void;
  }
  let { label, aria, sub = '', hue = 0x9fd8ff, active = false, disabled = false, pending = false, holdMs = 450, tone = 0.5, silent = false, wide = false, ontap, onhold, onpress, onrelease }: Props = $props();

  const blipKey = {};
  let down = $state(false);
  let holding = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pid = -1;
  let el: HTMLButtonElement | undefined = $state();

  function begin(): void {
    if (disabled) return;
    wake();
    down = true;
    holding = false;
    onpress?.();
    if (onhold)
      timer = setTimeout(() => {
        holding = true;
        onhold?.();
        blip(0.86);
      }, holdMs);
  }
  function end(tap: boolean): void {
    if (!down) return;
    down = false;
    if (timer) clearTimeout(timer);
    timer = null;
    onrelease?.();
    if (tap && !holding) {
      ontap?.();
      blip(tone);
    }
    holding = false;
  }
  // Momentary controls (Stress): a swipe starting here scrolls the panel instead of pressing (press-hold.ts).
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
  function blip(pos: number): void {
    if (silent || !el) return;
    const r = el.getBoundingClientRect();
    actions.blip(blipKey, pos, panAt(r.left + r.width / 2, innerWidth), { force: true });
  }
  function start(e: PointerEvent): void {
    if (e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (onpress) {
      if (disabled || down) return;
      if (e.pointerType !== 'touch') (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      press.down(e, scrollableAround(e.currentTarget as Element));
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pid = e.pointerId;
    begin();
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
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'keydown' && !e.repeat && !down) begin();
    if (e.type === 'keyup') end(true);
  }
</script>

<button
  bind:this={el}
  type="button"
  class="pad"
  class:down
  class:active
  class:pending
  class:holding
  class:wide
  class:canhold={!!onhold}
  class:momentary={!!onpress}
  style="--hue:{hex(hue)};--hold:{holdMs}ms"
  aria-label={aria ?? label}
  aria-pressed={active}
  aria-disabled={disabled}
  onpointerdown={start}
  onpointermove={(e) => press.move(e)}
  onpointerup={stop}
  onpointercancel={stop}
  use:holdTouch={press}
  onkeydown={key}
  onkeyup={key}
  oncontextmenu={(e) => e.preventDefault()}
>
  <span class="fill"></span>
  <PixelText text={label.toUpperCase()} size={1} color={disabled ? 'var(--faint)' : active || down ? hex(hue) : 'var(--ink)'} glow={active && !disabled} decorative />
  {#if sub}<PixelText text={sub.toUpperCase()} size={1} color="var(--faint)" decorative />{/if}
</button>

<style>
  /* Press-and-hold controls (Stress): a swipe that starts here still scrolls; press-hold.ts keeps it from pressing. */
  .pad.momentary {
    touch-action: pan-x pan-y;
  }
  .pad {
    all: unset;
    position: relative;
    box-sizing: border-box;
    min-height: 32px;
    min-width: 40px;
    padding: 6px 9px;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: linear-gradient(180deg, #131824, #0a0d14);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.08),
      0 0 0 1px rgba(150, 180, 255, 0.16),
      0 2px 0 #04050a;
    cursor: pointer;
    /* A swipe that starts on a button still scrolls the panel (the browser cancels the press, so no tap). */
    touch-action: manipulation;
    transition:
      transform 0.06s,
      box-shadow 0.15s;
    -webkit-tap-highlight-color: transparent;
  }
  .wide {
    flex: 1;
  }
  .pad > :global(*) {
    position: relative;
  }
  .fill {
    position: absolute !important;
    inset: 0;
    transform-origin: left;
    transform: scaleX(0);
    background: color-mix(in srgb, var(--hue) 22%, transparent);
  }
  .canhold.down .fill {
    transform: scaleX(1);
    transition: transform var(--hold) linear;
  }
  .holding .fill {
    background: color-mix(in srgb, var(--hue) 30%, transparent);
  }
  .down {
    transform: translateY(2px);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.04),
      0 0 0 1px color-mix(in srgb, var(--hue) 60%, transparent),
      0 0 0 #04050a,
      0 0 10px color-mix(in srgb, var(--hue) 30%, transparent);
  }
  .active {
    box-shadow:
      inset 0 0 10px color-mix(in srgb, var(--hue) 22%, transparent),
      0 0 0 1px color-mix(in srgb, var(--hue) 75%, transparent),
      0 2px 0 #04050a;
  }
  .pending {
    animation: blink 0.9s steps(2, jump-none) infinite;
  }
  @keyframes blink {
    50% {
      box-shadow:
        0 0 0 1px var(--hue),
        0 0 12px color-mix(in srgb, var(--hue) 45%, transparent),
        0 2px 0 #04050a;
    }
  }
  :global(.calm) .pending {
    animation: none;
    box-shadow: 0 0 0 1px var(--hue);
  }
  .pad[aria-disabled='true'] {
    cursor: default;
    background: repeating-linear-gradient(45deg, #07090e 0 3px, #0a0d13 3px 6px);
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.08);
  }
  .pad:focus-visible {
    outline: 1px dashed var(--focus);
    outline-offset: 2px;
  }
  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    .pad {
      min-height: 44px;
      min-width: 44px;
    }
  }
</style>
