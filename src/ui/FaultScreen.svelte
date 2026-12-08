<!--
  Fault displays in the deadpan voice of the Service Manual (18). Never explains the fiction.
  'video' is the short boot screen after a lost graphics context; it clears itself.
-->
<script lang="ts">
  import { ui, type FaultKind } from './state.svelte';
  import PixelText from './font/PixelText.svelte';

  const TEXT: Record<FaultKind, { title: string; lines: string[]; action?: string }> = {
    audio: {
      title: 'FAULT 0x05: NO AUDIO BUS',
      lines: ['THE SOUND SOCKET DID NOT ANSWER.', 'THIS BROWSER PROVIDES NO AUDIOWORKLET.', '', 'OPEN THE UNIT IN A CURRENT BROWSER.', 'REFER TO SERVICE MANUAL, SECTION 5.'],
    },
    cartridge: {
      title: 'CARTRIDGE READ ERROR',
      lines: ['THE CARTRIDGE COULD NOT BE READ.', 'NO DATA WAS CHANGED.', '', 'CLEAN THE CONTACTS AND REINSERT.'],
      action: 'CONTINUE',
    },
    video: {
      title: 'VIDEO BUS RESET',
      lines: ['RELOADING VIDEO CHIP ......... OK', 'SOUND SOCKET ................. OK'],
    },
  };

  interface Props {
    kind: FaultKind;
    detail?: string;
    ondismiss?: () => void;
  }
  let { kind, detail = '', ondismiss }: Props = $props();
  const t = $derived(TEXT[kind]);
  let shown = $state(0);

  $effect(() => {
    shown = 0;
    const lines = t.lines.length + 1;
    const iv = setInterval(() => {
      shown++;
      if (shown >= lines) clearInterval(iv);
    }, ui.reducedMotion ? 0 : 140);
    let done: ReturnType<typeof setTimeout> | null = null;
    if (kind === 'video') done = setTimeout(() => ondismiss?.(), 1800);
    return () => {
      clearInterval(iv);
      if (done) clearTimeout(done);
    };
  });
</script>

<div class="fault" class:boot={kind === 'video'} role="alert" aria-live="assertive">
  <div class="block">
    <PixelText text="LSD-23  SERVICE MONITOR" size={1} color="var(--faint)" />
    <span class="rule"></span>
    <PixelText text={t.title} size={2} color={kind === 'video' ? 'var(--cyan)' : 'var(--gold)'} glow />
    {#each t.lines as line, i (i)}
      {#if i < shown}
        <PixelText text={line || ' '} size={1} color="var(--ink)" />
      {/if}
    {/each}
    {#if detail}<PixelText text={detail.toUpperCase()} size={1} color="var(--faint)" />{/if}
    {#if t.action && ondismiss}
      <button type="button" onclick={ondismiss}><PixelText text="[ {t.action} ]" size={1} color="var(--gold)" glow /></button>
    {/if}
    <span class="cursor" aria-hidden="true"></span>
  </div>
</div>

<style>
  .fault {
    position: absolute;
    inset: 0;
    z-index: 60;
    background: #000;
    display: grid;
    place-items: center;
    pointer-events: auto;
  }
  .fault.boot {
    background: rgba(0, 0, 0, 0.92);
    pointer-events: none;
  }
  .block {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 9px;
    padding: 24px;
    max-width: calc(100vw - 32px);
  }
  .rule {
    width: 100%;
    min-width: 220px;
    height: 1px;
    background: rgba(150, 180, 255, 0.2);
    margin: 2px 0 6px;
  }
  button {
    all: unset;
    margin-top: 10px;
    padding: 8px 2px;
    cursor: pointer;
    pointer-events: auto;
  }
  button:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .cursor {
    width: 6px;
    height: 8px;
    background: var(--ink);
    animation: blink 1.1s steps(2, start) infinite;
  }
  @keyframes blink {
    to {
      visibility: hidden;
    }
  }
</style>
