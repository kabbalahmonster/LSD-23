<!--
  Dimensions (06): the 23 slots (tap to load: the Governor reseats laws, kit and palette), the
  Threshold pair, and the Cartridge bays (save, share, export) that open in Phase 3.
-->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { DIMENSIONS } from '../../data/dimensions';
  import { STYLES } from '../../data/styles';
  import PixelText from '../font/PixelText.svelte';
  import { hex } from '../physics';

  let focusSlot = $state<number | null>(null);
  const shown = $derived(DIMENSIONS[(focusSlot ?? ui.dimension) - 1] ?? DIMENSIONS[0]);
  const styleName = $derived((STYLES[shown.styleId]?.name ?? '').toUpperCase());
  const pad = (n: number): string => String(n).padStart(2, '0');

  function load(slot: number, el: HTMLElement): void {
    if (ui.dimension === slot) return;
    ui.dimension = slot;
    actions.send(Intent.loadDimension, slot);
    const r = el.getBoundingClientRect();
    actions.blip(el, (slot - 1) / 22, ((r.left + r.width / 2) / innerWidth) * 2 - 1, { steps: 14, force: true });
  }
</script>

<div class="now" aria-live="polite">
  <PixelText text={pad(shown.slot)} size={2} color={hex(shown.palette.accent)} glow decorative />
  <div class="meta">
    <PixelText text={shown.name.toUpperCase()} size={1} color="var(--ink)" glow />
    <PixelText text={styleName} size={1} color="var(--faint)" />
  </div>
</div>

<div class="slots" role="group" aria-label="Dimension slots">
  {#each DIMENSIONS as d (d.slot)}
    <button
      type="button"
      class:on={ui.dimension === d.slot}
      style="--acc:{hex(d.palette.accent)};--tint:{hex(d.palette.tint)}"
      aria-pressed={ui.dimension === d.slot}
      aria-label="Dimension {d.slot}: {d.name}"
      onclick={(e) => load(d.slot, e.currentTarget)}
      onpointerenter={() => (focusSlot = d.slot)}
      onpointerleave={() => (focusSlot = null)}
      onfocus={() => (focusSlot = d.slot)}
      onblur={() => (focusSlot = null)}
    >
      <PixelText text={pad(d.slot)} size={1} color={ui.dimension === d.slot ? hex(d.palette.accent) : 'var(--ink)'} glow={ui.dimension === d.slot} decorative />
      <span class="dot"></span>
    </button>
  {/each}
</div>

<div class="sec"><PixelText text="THRESHOLD" size={1} color="var(--gold)" /></div>
<div class="pair" role="img" aria-label="Threshold pair: A is dimension {ui.dimension}, B is empty">
  <span class="end a"><PixelText text="A {pad(ui.dimension)}" size={1} color="var(--ink)" decorative /></span>
  <span class="wire" style="--t:{ui.macros[3]}"><i></i></span>
  <span class="end"><PixelText text="B --" size={1} color="var(--faint)" decorative /></span>
</div>

<div class="sec"><PixelText text="CARTRIDGE" size={1} color="var(--gold)" /></div>
<div class="carts" role="group" aria-label="Cartridge bays not yet fitted">
  {#each ['SAVE', 'SHARE', 'EXPORT'] as c (c)}
    <button type="button" disabled aria-label="{c.toLowerCase()}: not fitted">
      <PixelText text={c} size={1} color="var(--faint)" decorative />
    </button>
  {/each}
</div>

<style>
  .now {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 30px;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .slots {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
  }
  .slots button {
    all: unset;
    position: relative;
    aspect-ratio: 1.25;
    min-height: 34px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: linear-gradient(180deg, color-mix(in srgb, var(--tint) 70%, #0a0d14), #07090e);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.06),
      0 0 0 1px rgba(150, 180, 255, 0.12),
      0 2px 0 #04050a;
    cursor: pointer;
    transition: transform 0.07s, box-shadow 0.2s;
  }
  .slots button:active {
    transform: translateY(2px);
  }
  .dot {
    position: absolute;
    right: 4px;
    bottom: 4px;
    width: 3px;
    height: 3px;
    background: var(--acc);
    opacity: 0.5;
  }
  .slots button.on {
    transform: translateY(1px);
    box-shadow:
      inset 0 0 12px color-mix(in srgb, var(--acc) 30%, transparent),
      0 0 0 1px color-mix(in srgb, var(--acc) 80%, transparent),
      0 1px 0 #04050a;
  }
  .slots button.on .dot {
    opacity: 1;
    box-shadow: 0 0 4px var(--acc);
  }
  .slots button:focus-visible,
  .carts button:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .sec {
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
  }
  .pair {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .end {
    padding: 7px 8px;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.14);
  }
  .end.a {
    box-shadow: 0 0 0 1px rgba(138, 77, 255, 0.6);
  }
  .wire {
    position: relative;
    flex: 1;
    height: 2px;
    background: rgba(138, 77, 255, 0.2);
  }
  .wire i {
    position: absolute;
    top: -3px;
    left: calc(var(--t) * 100% - 4px);
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #8a4dff;
    box-shadow: 0 0 6px #8a4dff;
  }
  .carts {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
  }
  .carts button {
    all: unset;
    display: grid;
    place-items: center;
    padding: 10px 0;
    border: 1px dashed rgba(150, 180, 255, 0.12);
    border-radius: 2px;
  }
</style>
