<!-- Before the first touch: a black void and one faint point of light, breathing slowly (02, 20 §3). -->
<script lang="ts">
  import { ui } from './state.svelte';
</script>

{#if !ui.started}
  <div class="point" class:calm={ui.reducedMotion} aria-hidden="true"></div>
{/if}

<style>
  .point {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 4px;
    height: 4px;
    margin: -2px 0 0 -2px;
    border-radius: 50%;
    background: #dff8ff;
    box-shadow:
      0 0 6px 1px rgba(63, 242, 255, 0.55),
      0 0 26px 6px rgba(63, 242, 255, 0.16);
    pointer-events: none;
    animation: breathe 5.2s ease-in-out infinite;
  }
  .calm {
    animation-duration: 9s;
  }
  @keyframes breathe {
    0%,
    100% {
      opacity: 0.22;
      transform: scale(0.8);
    }
    50% {
      opacity: 0.85;
      transform: scale(1.15);
    }
  }
</style>
