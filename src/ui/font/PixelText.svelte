<!--
  Text set in the LSD-23 character ROM. Drawn to a canvas at whole device pixels so it is crisp at
  every DPR; a real text copy sits beside it for screen readers.
-->
<script lang="ts">
  import { drawText, measureBlock } from './charrom';
  import { ui } from '../state.svelte';

  interface Props {
    text: string;
    /** CSS px per font pixel (before the player's glyph scale). */
    size?: number;
    color?: string;
    /** Additive glow in the same colour. */
    glow?: boolean;
    /** Hide the screen-reader copy (when the parent already has an accessible name). */
    decorative?: boolean;
    class?: string;
  }
  let { text, size = 1, color = 'var(--ink)', glow = false, decorative = false, class: cls = '' }: Props = $props();

  let canvas: HTMLCanvasElement | undefined = $state();
  let host: HTMLSpanElement | undefined = $state();
  let dpr = $state(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);

  const scale = $derived(Math.max(1, Math.round(size * ui.settings.glyphScale * dpr)));
  const dims = $derived(measureBlock(text));

  $effect(() => {
    if (typeof matchMedia === 'undefined') return;
    const mq = matchMedia(`(resolution: ${dpr}dppx)`);
    const on = (): void => {
      dpr = devicePixelRatio || 1;
    };
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  });

  $effect(() => {
    const c = canvas;
    if (!c || !host) return;
    const s = scale;
    const w = Math.max(1, (dims.w + 2) * s);
    const h = Math.max(1, (dims.h + 2) * s);
    c.width = w;
    c.height = h;
    c.style.width = `${w / dpr}px`;
    c.style.height = `${h / dpr}px`;
    c.style.margin = `${-s / dpr}px`;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    // Resolve CSS variables / currentColor against the host element.
    const resolved = color.startsWith('var(') || color === 'currentColor' ? getComputedStyle(host).color : color;
    drawText(ctx, text, s, s, s, resolved);
  });
</script>

<span class="pt {cls}" class:glow bind:this={host} style:color>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  {#if !decorative}<span class="sr">{text}</span>{/if}
</span>

<style>
  .pt {
    display: inline-flex;
    line-height: 0;
    pointer-events: none;
  }
  canvas {
    image-rendering: pixelated;
    image-rendering: crisp-edges;
    display: block;
    /* A one-font-pixel border keeps glows from clipping; the negative margin (set inline) pulls it back. */
  }
  .glow canvas {
    filter: drop-shadow(0 0 2px currentColor) drop-shadow(0 0 6px color-mix(in srgb, currentColor 45%, transparent));
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
