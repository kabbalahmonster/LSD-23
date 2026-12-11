<!--
  Settings (the Service Menu). Safe Light can only be turned off through an explicit, informed
  confirmation; it is never persisted off and no Cartridge, Dimension or Dice can touch it.
-->
<script lang="ts">
  import { ui, actions } from './state.svelte';
  import PhysSlider from './controls/PhysSlider.svelte';
  import Toggle from './controls/Toggle.svelte';
  import Segmented from './controls/Segmented.svelte';
  import PixelText from './font/PixelText.svelte';
  import { ICON } from './font/charrom';
  import { SERVICE_MANUAL } from '../data/lore';
  import { SHAKE } from '../app/shake';
  import { videoReadout } from '../render/readout';
  import { installInfo } from './install';

  /** The Operator's Guide (docs/OPERATORS-GUIDE.md), rendered to HTML at build time (tools/guide-plugin.ts). */
  const GUIDE = { path: 'operators-guide.html', label: "OPERATOR'S GUIDE", part: 'LSD-OG-0023' } as const;

  const shakeNote = $derived(
    !ui.settings.shakeReseat
      ? 'Two firm shakes'
      : ui.shakeStatus === 'live'
        ? `Listening. Shake ${ui.shakePeak} of ${SHAKE.jolt}`
        : ui.shakeStatus === 'absent'
          ? 'Not on this device'
          : ui.shakeStatus === 'denied'
            ? 'Motion refused'
            : 'Waiting for the sensor',
  );

  /** The renderer's quality and resolution, refreshed while the menu is open (Session 6 readout). */
  let videoLine = $state('VIDEO --');
  $effect(() => {
    const read = (): void => {
      try {
        videoLine = videoReadout((globalThis as any).__lsd?.renderer?.stats?.());
      } catch {
        videoLine = 'VIDEO --';
      }
    };
    read();
    const id = setInterval(read, 1000);
    return () => clearInterval(id);
  });

  const install = $derived(
    installInfo({
      installed: ui.installed,
      installable: ui.installable,
      userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
      maxTouchPoints: typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
      dev: import.meta.env.DEV,
    }),
  );

  let confirming = $state(false);
  let keepBtn: HTMLButtonElement | undefined = $state();
  let root: HTMLElement | undefined = $state();

  $effect(() => {
    if (confirming) queueMicrotask(() => keepBtn?.focus());
  });
  $effect(() => {
    if (ui.settingsOpen) queueMicrotask(() => root?.focus({ preventScroll: true }));
  });

  function safeLight(on: boolean): void {
    if (on) actions.setSettings({ safeLight: true });
    else confirming = true;
  }
  function key(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (confirming) confirming = false;
      else ui.settingsOpen = false;
    }
  }
</script>

{#if ui.settingsOpen}
  <div class="scrim" role="presentation" onpointerdown={(e) => e.stopPropagation()}></div>
  <div class="sheet" class:portrait={ui.portrait} bind:this={root} role="dialog" aria-modal="true" aria-label="Service menu" tabindex="-1" onkeydown={key}>
    <header>
      <PixelText text={String.fromCharCode(ICON.service)} size={1} color="var(--gold)" decorative />
      <PixelText text="SERVICE MENU" size={1} color="var(--ink)" glow />
      <button type="button" class="x" aria-label="Close service menu" onclick={() => (ui.settingsOpen = false)}>
        <PixelText text={String.fromCharCode(ICON.cross)} size={1} color="var(--dim)" decorative />
      </button>
    </header>
    <div class="body">
      <PhysSlider label="Master volume" lo="0" hi="Max" value={ui.settings.volume} onchange={(v) => actions.setSettings({ volume: v })} />
      <Toggle
        label="Full screen"
        note={ui.fullscreenAvailable ? 'Esc or Back leaves it' : 'Not in this browser'}
        disabled={!ui.fullscreenAvailable}
        on={ui.fullscreen}
        onchange={(v) => actions.fullscreen(v)}
      />
      <Toggle label="Safe Light" hue={0x9dff3a} note="Limits flashing" on={ui.settings.safeLight} onchange={safeLight} />
      <Segmented
        label="Reduced motion"
        value={ui.settings.reducedMotion === null ? -1 : ui.settings.reducedMotion ? 1 : 0}
        options={[
          { value: -1, label: 'System' },
          { value: 1, label: 'On' },
          { value: 0, label: 'Off' },
        ]}
        onchange={(v) => actions.setSettings({ reducedMotion: v < 0 ? null : v === 1 })}
      />
      <Toggle
        label="Haptics"
        note={ui.hapticsAvailable ? '' : 'Not on this device'}
        disabled={!ui.hapticsAvailable}
        on={ui.settings.haptics && ui.hapticsAvailable}
        onchange={(v) => actions.setSettings({ haptics: v })}
      />
      <Toggle label="Speaker voicing" note="Small speakers" on={ui.settings.speakerVoicing} onchange={(v) => actions.setSettings({ speakerVoicing: v })} />
      <Segmented
        label="Glyph size"
        value={ui.settings.glyphScale}
        options={[
          { value: 1, label: '1x' },
          { value: 1.5, label: '1.5x' },
          { value: 2, label: '2x' },
        ]}
        onchange={(v) => actions.setSettings({ glyphScale: v })}
      />
      <Toggle label="High contrast" on={ui.settings.highContrast} onchange={(v) => actions.setSettings({ highContrast: v })} />
      <Toggle label="One-Finger Mode" note="String and Void keys" on={ui.settings.oneFinger} onchange={(v) => actions.setSettings({ oneFinger: v })} />
      <Toggle label="Workbench" note="Wide screens: panels stay open" on={ui.settings.workbench} onchange={(v) => actions.setSettings({ workbench: v })} />
      <Toggle
        label="MIDI in"
        note={!ui.settings.midi ? 'Notes and knobs' : ui.midiStatus === 'live' ? 'Listening' : ui.midiStatus === 'absent' ? 'Not in this browser' : ui.midiStatus === 'denied' ? 'Access refused' : 'No device yet'}
        on={ui.settings.midi}
        onchange={(v) => actions.setSettings({ midi: v })}
      />
      <Toggle label="Shake" note={shakeNote} on={ui.settings.shakeReseat} onchange={(v) => actions.setSettings({ shakeReseat: v })} />
      {#if ui.settings.shakeReseat}
        <Segmented
          label="A shake does"
          value={ui.settings.shakeAction}
          options={[
            { value: 0, label: 'Reseat' },
            { value: 1, label: 'Panic' },
          ]}
          onchange={(v) => actions.setSettings({ shakeAction: v })}
        />
      {/if}
      {#if ui.rollback}
        <!-- The rollback slot (#0184): the universe a shared link replaced. Swapping keeps the one you leave. -->
        <button type="button" class="install rollback" aria-label="Rollback: swap back the universe the link replaced" onclick={() => actions.rollback()}>
          <PixelText text={String.fromCharCode(ICON.reseat)} size={1} color="var(--gold)" decorative />
          <PixelText text="ROLLBACK" size={1} color="var(--ink)" decorative />
          <PixelText text={ui.rollback.title ? ui.rollback.title.toUpperCase().slice(0, 14) : ui.rollback.catalogue || 'BEFORE THE LINK'} size={1} color="var(--faint)" decorative />
        </button>
      {/if}
      <!-- Always here (owner, Session 7): the browser's own prompt where there is one, directions where there isn't. -->
      <button
        type="button"
        class="install"
        class:idle={!install.canPrompt}
        aria-disabled={!install.canPrompt}
        aria-label={`Install this unit. ${install.note.toLowerCase()}`}
        onclick={() => install.canPrompt && actions.install()}
      >
        <PixelText text={String.fromCharCode(ICON.down)} size={1} color={install.canPrompt ? 'var(--gold)' : 'var(--dim)'} decorative />
        <PixelText text="INSTALL THIS UNIT" size={1} color={install.canPrompt ? 'var(--ink)' : 'var(--dim)'} decorative />
        <PixelText text={install.note} size={1} color="var(--faint)" decorative />
      </button>
      <div class="readout"><PixelText text={videoLine} size={1} color="var(--dim)" /></div>
      <!-- The Service Manual (D29, 18): a real document, quietly at the very bottom. Downloads; never opens over play. -->
      <!-- The Operator's Guide: for after the first minute, never required. Opens in its own tab; works offline. -->
      <a class="manual guide" href="{import.meta.env.BASE_URL}{GUIDE.path}" target="_blank" rel="noopener" aria-label="Operator's Guide (opens in a new tab)">
        <PixelText text={GUIDE.label} size={1} color="var(--faint)" decorative />
        <PixelText text={GUIDE.part} size={1} color="var(--dim)" decorative />
      </a>
      <a class="manual" href="{import.meta.env.BASE_URL}{SERVICE_MANUAL.path}" download={SERVICE_MANUAL.fileName} aria-label="Service Manual (download)">
        <PixelText text={SERVICE_MANUAL.label} size={1} color="var(--faint)" decorative />
        <PixelText text={SERVICE_MANUAL.part} size={1} color="var(--dim)" decorative />
      </a>
    </div>

    {#if confirming}
      <div class="confirm" role="alertdialog" aria-modal="true" aria-labelledby="sl-title" aria-describedby="sl-body">
        <h2 id="sl-title">Turn off Safe Light?</h2>
        <p id="sl-body">
          Without Safe Light, LSD-23 can produce rapid, large-area flashing, including saturated red. Flashing like this can
          trigger seizures in people with photosensitive epilepsy, and can affect people who have never had a seizure.
          Only turn it off if no one who can see this screen is at risk. It turns back on the next time the unit starts.
        </p>
        <div class="choices">
          <button type="button" class="keep" bind:this={keepBtn} onclick={() => (confirming = false)}>Keep Safe Light on</button>
          <button
            type="button"
            class="off"
            onclick={() => {
              actions.setSettings({ safeLight: false });
              confirming = false;
            }}>Turn off</button
          >
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .scrim {
    position: absolute;
    inset: 0;
    z-index: 40;
    background: rgba(0, 0, 0, 0.35);
    pointer-events: auto;
  }
  .sheet {
    position: absolute;
    z-index: 41;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(380px, calc(100vw - 24px));
    max-height: min(80dvh, 640px);
    display: flex;
    flex-direction: column;
    pointer-events: auto;
    background:
      repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.013) 0 1px, transparent 1px 3px),
      linear-gradient(160deg, rgba(12, 16, 27, 0.95), rgba(5, 7, 12, 0.93));
    border: 1px solid var(--line);
    border-radius: 5px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.75);
    animation: in 0.35s cubic-bezier(0.25, 1.4, 0.5, 1) both;
    outline: none;
  }
  .sheet.portrait {
    top: auto;
    bottom: 0;
    transform: translateX(-50%);
    width: 100%;
    max-height: 70dvh;
    border-radius: 6px 6px 0 0;
    animation-name: up;
  }
  @keyframes in {
    from {
      opacity: 0;
      transform: translate(-50%, -46%) scale(0.97);
    }
  }
  @keyframes up {
    from {
      transform: translateX(-50%) translateY(30%);
      opacity: 0;
    }
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 10px 10px 14px;
    border-bottom: 1px solid rgba(150, 180, 255, 0.08);
  }
  .x {
    all: unset;
    margin-left: auto;
    width: 32px;
    height: 24px;
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .body {
    overflow-y: auto;
    padding: 12px 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .install {
    all: unset;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 11px 10px;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(255, 233, 168, 0.22);
    cursor: pointer;
  }
  .install > :global(:last-child) {
    margin-left: auto;
  }
  .install {
    flex-wrap: wrap;
  }
  .install.idle {
    cursor: default;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.12);
  }
  .install:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .manual {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 9px;
    min-height: 44px;
    padding: 0 10px;
    margin-top: 6px;
    text-decoration: none;
    opacity: 0.8;
  }
  .manual:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .confirm {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 12px;
    padding: 22px;
    background: rgba(4, 5, 9, 0.97);
    border-radius: inherit;
    /* Plain readable type here on purpose: this is a safety warning, not a label. */
    font: 14px/1.45 system-ui, sans-serif;
    color: #e8eefc;
  }
  .confirm h2 {
    margin: 0;
    font-size: 16px;
    color: #ffe9a8;
  }
  .confirm p {
    margin: 0;
  }
  .choices {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 6px;
  }
  .choices button {
    all: unset;
    text-align: center;
    padding: 12px;
    border-radius: 3px;
    cursor: pointer;
    font-weight: 600;
  }
  .keep {
    background: #9dff3a;
    color: #061003;
  }
  .off {
    box-shadow: 0 0 0 1px rgba(255, 233, 168, 0.4);
    color: #ffe9a8;
  }
  .choices button:focus-visible,
  .x:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    .x {
      width: 44px;
      height: 44px;
    }
  }
  .readout {
    padding: 6px 0 2px;
  }
</style>
