<!--
  A small pixel icon from art rows ('#' lit), drawn as crisp SVG squares at whole CSS pixels (for icons the
  character ROM has no room for, e.g. the ENERGY key's four shapes, 27).
-->
<script lang="ts">
  import { ui } from '../state.svelte';

  interface Props {
    art: readonly string[];
    /** CSS px per art pixel (before the player's glyph scale). */
    size?: number;
    color?: string;
    glow?: boolean;
  }
  let { art, size = 2, color = 'var(--ink)', glow = false }: Props = $props();

  const s = $derived(Math.max(1, Math.round(size * ui.settings.glyphScale)));
  const w = $derived(Math.max(1, ...art.map((r) => r.length)));
  const h = $derived(Math.max(1, art.length));
  const cells = $derived.by(() => {
    const out: { x: number; y: number }[] = [];
    art.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === '#') out.push({ x, y });
    });
    return out;
  });
</script>

<svg class:glow width={w * s} height={h * s} viewBox="0 0 {w} {h}" shape-rendering="crispEdges" aria-hidden="true" style:color>
  {#each cells as c (c.y * 64 + c.x)}
    <rect x={c.x} y={c.y} width="1" height="1" fill="currentColor" />
  {/each}
</svg>

<style>
  svg {
    display: block;
    pointer-events: none;
  }
  .glow {
    filter: drop-shadow(0 0 2px currentColor) drop-shadow(0 0 6px color-mix(in srgb, currentColor 45%, transparent));
  }
</style>
