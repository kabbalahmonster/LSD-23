<!--
  Four tiny pixel-grid glyphs, one per panel (06). Appear only after ~45 s on a first visit, fade
  away after a few seconds unused, and wake on any touch.
-->
<script lang="ts">
  import { ui, wake, panelOpen, type PanelId } from './state.svelte';
  import { ICON } from './font/charrom';
  import PixelText from './font/PixelText.svelte';

  const IDLE_MS = 5000;
  const CORNERS: { id: PanelId; icon: number; label: string; pos: string }[] = [
    { id: 'time', icon: ICON.time, label: 'Time', pos: 'tl' },
    { id: 'chip', icon: ICON.chip, label: 'Chip', pos: 'tr' },
    { id: 'laws', icon: ICON.laws, label: 'Laws', pos: 'bl' },
    { id: 'dims', icon: ICON.dimensions, label: 'Dimensions', pos: 'br' },
  ];

  let now = $state(performance.now());
  $effect(() => {
    const t = setInterval(() => (now = performance.now()), 400);
    return () => clearInterval(t);
  });
  const awake = $derived(ui.panel !== null || (ui.workbench && ui.docked.length > 0) || now - ui.activityAt < IDLE_MS);

  function open(id: PanelId): void {
    wake();
    if (ui.workbench) {
      // Workbench: panels dock and stay open; each glyph toggles its own.
      const on = panelOpen(id);
      ui.docked = on ? ui.docked.filter((d) => d !== id) : [...ui.docked, id];
      if (on && ui.panel === id) ui.panel = null;
      return;
    }
    ui.panel = ui.panel === id ? null : id;
    ui.deckOpen = false;
  }
</script>

{#if ui.glyphsReady}
  <nav class="glyphs" class:awake class:contrast={ui.settings.highContrast} aria-label="Panels">
    {#each CORNERS as c (c.id)}
      <button
        type="button"
        class="g {c.pos}"
        class:on={panelOpen(c.id)}
        aria-label={c.label}
        aria-expanded={panelOpen(c.id)}
        onpointerdown={(e) => e.stopPropagation()}
        onclick={() => open(c.id)}
        onfocus={wake}
      >
        <PixelText text={String.fromCharCode(c.icon)} size={1.5} color={panelOpen(c.id) ? 'var(--gold)' : 'var(--ink)'} glow={panelOpen(c.id)} decorative />
      </button>
    {/each}
  </nav>
{/if}

<style>
  .glyphs {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 20;
    animation: rise 3s ease-out both;
  }
  @keyframes rise {
    from {
      opacity: 0;
    }
  }
  .g {
    all: unset;
    position: absolute;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    pointer-events: auto;
    cursor: pointer;
    /* Owner, Session 7: never quite gone. They dim to a faint mark when idle, so there's always a corner to find. */
    opacity: 0.2;
    transition: opacity 1.6s ease-in;
    -webkit-tap-highlight-color: transparent;
  }
  .awake .g {
    opacity: 0.62;
    transition: opacity 0.35s ease-out;
  }
  .contrast.awake .g,
  .g.on,
  .g:focus-visible,
  .g:hover {
    opacity: 0.95;
  }
  .g:focus-visible {
    outline: 1px dashed var(--focus);
    outline-offset: -8px;
  }
  .tl {
    top: calc(env(safe-area-inset-top, 0px) + 10px);
    left: calc(env(safe-area-inset-left, 0px) + 10px);
  }
  .tr {
    top: calc(env(safe-area-inset-top, 0px) + 10px);
    right: calc(env(safe-area-inset-right, 0px) + 10px);
  }
  .bl {
    bottom: calc(env(safe-area-inset-bottom, 0px) + 14px);
    left: calc(env(safe-area-inset-left, 0px) + 10px);
  }
  .br {
    bottom: calc(env(safe-area-inset-bottom, 0px) + 14px);
    right: calc(env(safe-area-inset-right, 0px) + 10px);
  }
</style>
