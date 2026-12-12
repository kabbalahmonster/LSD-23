<!--
  Navigable space (26, N1): what shows while the camera is in play. Never hides the world (rule 1, D57).
   - MAP, lit, while Map mode is on: tap to leave it (the Action Row's MAP key and M do the same).
   - HOME, only while the camera is away from Home: back to the centre at 1× over half a second.
   - A faint frame round the screen while Map mode is on, so the mode is visible state, not a surprise.
  Both keys hide under the open Deck, whose Action Row has MAP.
-->
<script lang="ts">
  import { ui, actions } from './state.svelte';
  import PixelText from './font/PixelText.svelte';
  import PixelIcon from './font/PixelIcon.svelte';
  import { MAP_ICON } from './navigation';

  const show = $derived((ui.map || ui.camAway) && !ui.deckOpen);
</script>

{#if ui.map}
  <div class="frame" aria-hidden="true"></div>
{/if}
{#if show}
  <div class="nav" role="group" aria-label="Navigation">
    {#if ui.map}
      <button type="button" class="key lit" aria-pressed="true" aria-label="Map mode on. Tap to leave" onpointerdown={(e) => e.stopPropagation()} onclick={() => actions.setMap(false)}>
        <PixelIcon art={MAP_ICON} size={2} color="var(--cyan)" glow />
        <PixelText text="MAP" size={1} color="var(--cyan)" glow decorative />
      </button>
    {/if}
    {#if ui.camAway}
      <button type="button" class="key" aria-label="Home: back to the centre" onpointerdown={(e) => e.stopPropagation()} onclick={() => actions.home()}>
        <PixelText text="HOME" size={1} color="var(--ink)" decorative />
      </button>
    {/if}
  </div>
{/if}

<style>
  .frame {
    position: absolute;
    inset: 0;
    pointer-events: none;
    box-shadow: inset 0 0 0 1px rgba(63, 242, 255, 0.22);
    z-index: 5;
  }
  .nav {
    position: absolute;
    left: 50%;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 8px);
    transform: translateX(-50%);
    display: flex;
    gap: 8px;
    pointer-events: none;
    z-index: 23;
  }
  .key {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 64px;
    min-height: 44px;
    padding: 0 14px;
    border-radius: 2px;
    background: rgba(8, 10, 16, 0.78);
    box-shadow: 0 0 0 1px var(--line);
    pointer-events: auto;
    cursor: pointer;
  }
  .key.lit {
    box-shadow: 0 0 0 1px rgba(63, 242, 255, 0.5);
  }
  .key:focus-visible {
    outline: 1px dashed var(--focus);
  }
</style>
