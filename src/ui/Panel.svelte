<!--
  Panel shell (06 "The corner panels"): slides in from its own corner with weight, translucent,
  never pauses the world. In portrait it becomes a bottom sheet no taller than 40%.
  Content is a list of sections, so later phases add sections rather than new shells.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ui, wake } from './state.svelte';
  import { Spring, onFrame } from './physics';
  import PixelText from './font/PixelText.svelte';
  import { ICON } from './font/charrom';

  interface Props {
    corner: 'tl' | 'tr' | 'bl' | 'br';
    title: string;
    icon: number;
    open: boolean;
    onclose: () => void;
    children: Snippet;
  }
  let { corner, title, icon, open, onclose, children }: Props = $props();

  const spring = new Spring(0, 300, 25);
  let p = $state(0);
  let running = false;
  let el: HTMLElement | undefined = $state();
  let opener: HTMLElement | null = null;

  $effect(() => {
    spring.target = open ? 1 : 0;
    spring.k = ui.reducedMotion ? 700 : 300;
    spring.c = ui.reducedMotion ? 55 : 25;
    // Focus the shell (not a control), so Tab enters the panel without a focus ring on touch.
    // On close, hand focus back to whatever opened it (keyboard users land where they were).
    if (open) {
      const prev = document.activeElement as HTMLElement | null;
      if (prev && prev !== document.body && !el?.contains(prev)) opener = prev;
      queueMicrotask(() => el?.focus({ preventScroll: true }));
    } else if (opener) {
      const o = opener;
      opener = null;
      if (el?.contains(document.activeElement) || document.activeElement === document.body) queueMicrotask(() => o.isConnected && o.focus({ preventScroll: true }));
    }
    if (running) return;
    running = true;
    onFrame((dt) => {
      spring.step(dt);
      p = spring.x;
      if (spring.settled(0.002)) {
        spring.snap();
        p = spring.x;
        running = false;
        return false;
      }
    });
  });

  const sheet = $derived(ui.portrait);
  const dx = $derived(corner === 'tl' || corner === 'bl' ? -1 : 1);
  const dy = $derived(corner === 'tl' || corner === 'tr' ? -1 : 1);
  const transform = $derived(
    sheet
      ? `translateY(${((1 - p) * 104).toFixed(2)}%)`
      : `translate(${(dx * (1 - p) * 108).toFixed(2)}%, ${(dy * (1 - p) * 30).toFixed(2)}%) scale(${(0.94 + 0.06 * p).toFixed(4)})`,
  );

  function key(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onclose();
    }
  }
</script>

{#if p > 0.002 || open}
  <div
    bind:this={el}
    class="panel {corner}"
    class:sheet
    class:docked={ui.workbench && !sheet}
    style="transform:{transform};opacity:{Math.min(1, p * 2.2).toFixed(3)}"
    role="dialog"
    aria-modal="false"
    aria-label={title}
    inert={!open}
    tabindex="-1"
    onkeydown={key}
    onpointerdown={(e) => {
      e.stopPropagation();
      wake();
    }}
  >
    <header>
      <PixelText text={String.fromCharCode(icon)} size={1} color="var(--gold)" decorative />
      <PixelText text={title.toUpperCase()} size={1} color="var(--ink)" glow />
      <button type="button" class="x" aria-label="Close {title}" onclick={onclose}>
        <PixelText text={String.fromCharCode(ICON.cross)} size={1} color="var(--dim)" decorative />
      </button>
    </header>
    <div class="body">{@render children()}</div>
  </div>
{/if}

<style>
  .panel {
    position: absolute;
    z-index: 22;
    /* Wider with the player's glyph scale, so enlarged labels still fit a row. */
    width: min(calc(340px + (var(--glyph-scale, 1) - 1) * 150px), calc(100vw - 24px));
    max-height: min(72dvh, 820px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    pointer-events: auto;
    background:
      repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.013) 0 1px, transparent 1px 3px),
      linear-gradient(160deg, rgba(12, 16, 27, 0.86), rgba(5, 7, 12, 0.8));
    border: 1px solid var(--line);
    border-radius: 5px;
    box-shadow:
      0 20px 50px rgba(0, 0, 0, 0.65),
      inset 0 1px 0 rgba(150, 180, 255, 0.06);
    will-change: transform;
    outline: none;
  }
  :global(.contrast) .panel {
    background: linear-gradient(160deg, rgba(10, 13, 22, 0.97), rgba(4, 5, 9, 0.96));
    border-color: rgba(170, 205, 255, 0.5);
  }
  .tl {
    top: calc(env(safe-area-inset-top, 0px) + 58px);
    left: calc(env(safe-area-inset-left, 0px) + 12px);
    transform-origin: top left;
  }
  .tr {
    top: calc(env(safe-area-inset-top, 0px) + 58px);
    right: calc(env(safe-area-inset-right, 0px) + 12px);
    transform-origin: top right;
  }
  .bl {
    bottom: calc(env(safe-area-inset-bottom, 0px) + 62px);
    left: calc(env(safe-area-inset-left, 0px) + 12px);
    transform-origin: bottom left;
  }
  .br {
    bottom: calc(env(safe-area-inset-bottom, 0px) + 62px);
    right: calc(env(safe-area-inset-right, 0px) + 12px);
    transform-origin: bottom right;
  }
  /* Workbench (11): two panels share each side of the void, so each takes half the height. */
  .docked {
    width: calc(360px + (var(--glyph-scale, 1) - 1) * 150px);
    max-height: calc(50dvh - 72px);
  }
  .sheet {
    top: auto;
    left: 0;
    right: 0;
    bottom: 0;
    width: 100%;
    max-height: 40dvh;
    border-radius: 6px 6px 0 0;
    border-bottom: none;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 10px 10px 14px;
    border-bottom: 1px solid rgba(150, 180, 255, 0.08);
  }
  .x {
    all: unset;
    margin-left: auto;
    width: 44px;
    height: 44px;
    margin: -10px -6px -10px auto;
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .x:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 12px 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    touch-action: pan-y;
  }
</style>
