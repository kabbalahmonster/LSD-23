<!--
  Boot screen (18 "Boot screens"): shown after a chip swap or a Reseat, never on first launch
  (bridge gates it). Lines type in like a cold start, then it fades. It never blocks touch: the
  world keeps running and playing underneath.
-->
<script lang="ts">
  import { ui } from './state.svelte';
  import PixelText from './font/PixelText.svelte';
  import { hex } from './physics';

  /** Tuned: line interval and how long the finished screen holds before it fades. */
  const LINE_MS = 85;
  const HOLD_MS = 1100;
  const FADE_MS = 380;

  let shown = $state(0);
  let fading = $state(false);
  let visible = $state(false);

  $effect(() => {
    const b = ui.boot;
    if (!b) return;
    void b.n;
    visible = true;
    fading = false;
    const total = b.lines.length;
    shown = ui.reducedMotion ? total : 0;
    const iv = ui.reducedMotion ? null : setInterval(() => {
      shown++;
      if (shown >= total && iv) clearInterval(iv);
    }, LINE_MS);
    const typed = ui.reducedMotion ? 0 : LINE_MS * total;
    const f = setTimeout(() => (fading = true), typed + HOLD_MS);
    const done = setTimeout(() => {
      visible = false;
      ui.boot = null;
    }, typed + HOLD_MS + FADE_MS);
    return () => {
      if (iv) clearInterval(iv);
      clearTimeout(f);
      clearTimeout(done);
    };
  });
</script>

{#if visible && ui.boot}
  <div class="boot" class:fading role="status" aria-live="polite">
    <PixelText text={ui.boot.title} size={2} color={ui.boot.hue === undefined ? 'var(--cyan)' : hex(ui.boot.hue)} glow />
    {#if ui.boot.sub}<PixelText text={ui.boot.sub} size={1} color="var(--faint)" />{/if}
    <span class="rule"></span>
    {#each ui.boot.lines as line, i (i)}
      <span class="ln" class:on={i < shown}><PixelText text={line} size={1} color={i === ui.boot.lines.length - 1 ? 'var(--faint)' : 'var(--ink)'} /></span>
    {/each}
  </div>
{/if}

<style>
  .boot {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    z-index: 30;
    pointer-events: none;
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 16px 18px;
    background: rgba(0, 0, 0, 0.55);
    box-shadow: 0 0 0 1px rgba(63, 242, 255, 0.12);
    transition: opacity 0.38s ease-in;
  }
  .boot.fading {
    opacity: 0;
  }
  .rule {
    height: 1px;
    background: rgba(63, 242, 255, 0.25);
    margin: 2px 0;
  }
  .ln {
    visibility: hidden;
  }
  .ln.on {
    visibility: visible;
  }
</style>
