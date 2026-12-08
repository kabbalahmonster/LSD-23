<!--
  Fault display during Corruption (18 "Fault codes", 13): short service-monitor lines at the
  bottom centre, in the fiction's voice. They never block play and never explain; each fades on
  its own (bridge.ts drops lines after 2.3 s).
-->
<script lang="ts">
  import { ui } from './state.svelte';
  import PixelText from './font/PixelText.svelte';
  import { CORRUPTION_STAGES } from './bay';
</script>

{#if ui.faults.length}
  <div class="faults" role="log" aria-live="polite" aria-label="Fault display">
    {#if ui.corruption > 0}
      <PixelText text="STAGE {ui.corruption}  {CORRUPTION_STAGES[ui.corruption] ?? ''}" size={1} color="var(--faint)" />
    {/if}
    {#each ui.faults as f (f.n)}
      <span class="f"><PixelText text={f.text} size={1} color="var(--gold)" glow /></span>
    {/each}
  </div>
{/if}

<style>
  .faults {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(env(safe-area-inset-bottom, 0px) + 64px);
    align-items: center;
    z-index: 16;
    pointer-events: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .f {
    animation: fault 2.3s linear both;
  }
  @keyframes fault {
    0% {
      opacity: 0;
    }
    3% {
      opacity: 1;
    }
    6% {
      opacity: 0.4;
    }
    9%,
    75% {
      opacity: 0.9;
    }
    100% {
      opacity: 0;
    }
  }
  :global(.calm) .f {
    animation: none;
    opacity: 0.85;
  }
</style>
