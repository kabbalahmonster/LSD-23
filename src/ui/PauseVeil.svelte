<!--
  Full pause (owner, Session 7): the world, the clock and the sound are stopped. The frozen world stays visible
  under a light veil (D57: no mode may hide the world). Tap anywhere, or press P, Enter or Space, to resume.
-->
<script lang="ts">
  import { ui, actions } from './state.svelte';
  import PixelText from './font/PixelText.svelte';
  import PixelIcon from './font/PixelIcon.svelte';
  import { PLAY_ICON } from './install';

  let el: HTMLButtonElement | undefined = $state();
  $effect(() => {
    if (ui.paused) queueMicrotask(() => el?.focus({ preventScroll: true }));
  });
</script>

{#if ui.started && ui.paused}
  <button
    type="button"
    class="veil"
    bind:this={el}
    aria-label="Paused. Tap to resume"
    onpointerdown={(e) => e.stopPropagation()}
    onclick={() => actions.pause(false)}
  >
    <span class="plate">
      <PixelIcon art={PLAY_ICON} size={3} color="var(--ink)" glow />
      <PixelText text="PAUSED" size={2} color="var(--ink)" glow decorative />
      <PixelText text="TAP TO RESUME" size={1} color="var(--faint)" decorative />
    </span>
  </button>
{/if}

<style>
  .veil {
    all: unset;
    position: fixed;
    inset: 0;
    z-index: 60;
    display: grid;
    place-items: center;
    background: rgba(0, 0, 0, 0.38);
    cursor: pointer;
    pointer-events: auto;
    -webkit-tap-highlight-color: transparent;
  }
  .veil:focus-visible .plate {
    outline: 1px dashed var(--focus);
    outline-offset: 6px;
  }
  .plate {
    display: grid;
    justify-items: center;
    gap: 12px;
    padding: 18px 22px;
  }
</style>
