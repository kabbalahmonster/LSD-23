<!-- Dimensions (06): the 23 slots. Threshold pair, Visitor cast, Cartridges, share and export join in Phase 3. -->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import PixelText from '../font/PixelText.svelte';
</script>

<PixelText text="23 SLOTS" size={1} color="var(--dim)" />
<div class="slots" role="group" aria-label="Dimension slots">
  {#each Array.from({ length: 23 }, (_, i) => i + 1) as slot (slot)}
    <button
      type="button"
      class:on={ui.dimension === slot}
      aria-pressed={ui.dimension === slot}
      aria-label="Dimension {slot}"
      onclick={() => {
        ui.dimension = slot;
        actions.send(Intent.loadDimension, slot);
      }}
    >
      <PixelText text={String(slot).padStart(2, '0')} size={1} color={ui.dimension === slot ? 'var(--violet)' : 'var(--ink)'} glow={ui.dimension === slot} decorative />
    </button>
  {/each}
</div>

<style>
  .slots {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
  }
  button {
    all: unset;
    aspect-ratio: 1;
    min-height: 34px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: #0a0d14;
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.06),
      0 0 0 1px rgba(150, 180, 255, 0.12);
    cursor: pointer;
  }
  button.on {
    box-shadow:
      inset 0 0 12px rgba(138, 77, 255, 0.3),
      0 0 0 1px rgba(138, 77, 255, 0.8);
  }
  button:focus-visible {
    outline: 1px dashed var(--focus);
  }
</style>
