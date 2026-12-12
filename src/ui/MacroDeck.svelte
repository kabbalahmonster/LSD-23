<!--
  The Macro Deck (06): the Big Five as oversized physical sliders, and the Action Row.
  Hangs from the Operator Strip; follows the pull with a spring. The world keeps running.
-->
<script lang="ts">
  import { ui, actions, wake } from './state.svelte';
  import { Intent } from '../core/protocol';
  import { Macro, Leash, HOME_HUES, Kind } from '../core/types';
  import { ICON } from './font/charrom';
  import { Spring, onFrame } from './physics';
  import PhysSlider from './controls/PhysSlider.svelte';
  import { PAUSE_ICON } from './install';
  import ActionKey from './controls/ActionKey.svelte';
  import PixelText from './font/PixelText.svelte';
  import { UNDO_OFFER_MS } from './groove';
  import { ENERGY_ICONS, ENERGY_HUES, energyLabel, energyName } from './energy';
  import { MAP_ICON } from './navigation';

  const MACROS = [
    { id: Macro.Leash, label: 'Leash', lo: 'Locked', hi: 'Feral', hue: HOME_HUES[Kind.Pulse], stops: [
      { at: Leash.Locked, label: 'Locked' },
      { at: Leash.Groove, label: 'Groove' },
      { at: Leash.Drift, label: 'Drift' },
      { at: Leash.Feral, label: 'Feral' },
    ] },
    { id: Macro.Crunch, label: 'Crunch', lo: 'Studio', hi: 'Blown Cartridge', hue: HOME_HUES[Kind.Stream], stops: [] },
    { id: Macro.Heat, label: 'Heat', lo: 'Cold', hi: 'Molten', hue: HOME_HUES[Kind.Mass], stops: [] },
    { id: Macro.Threshold, label: 'Threshold', lo: 'A', hi: 'B', hue: HOME_HUES[Kind.Void], stops: [] },
    { id: Macro.Strangeness, label: 'Strangeness', lo: 'Alone', hi: 'Invaded', hue: HOME_HUES[Kind.Visitor], stops: [] },
  ];

  const DICE_SCOPES = [
    { scope: 0, label: 'All' },
    { scope: 1, label: 'Scale' },
    { scope: 2, label: 'Kit' },
    { scope: 3, label: 'Laws' },
    { scope: 4, label: 'Chip' },
  ];

  const spring = new Spring(0, 320, 26);
  let p = $state(0);
  let diceOpen = $state(false);
  let lastHoldTap = -1e9;
  let lastWasHold = false;

  $effect(() => {
    const target = ui.deckPull >= 0 ? ui.deckPull : ui.deckOpen ? 1 : 0;
    spring.target = target;
    if (ui.deckPull >= 0) {
      spring.k = 1400;
      spring.c = 70;
    } else {
      spring.k = ui.reducedMotion ? 600 : 320;
      spring.c = ui.reducedMotion ? 50 : 24;
    }
    if (!ui.deckOpen) diceOpen = false;
    if (running) return;
    running = true;
    onFrame((dt) => {
      spring.step(dt);
      p = spring.x;
      if (spring.settled(0.0015)) {
        spring.snap();
        p = spring.x;
        running = false;
        return false;
      }
    });
  });
  let running = false;

  const visible = $derived(p > 0.003);

  /** Threshold needs a pair: straight to the Dimensions panel, choosing B. */
  function chooseB(): void {
    ui.deckOpen = false;
    if (ui.workbench && !ui.docked.includes('dims')) ui.docked = [...ui.docked, 'dims'];
    ui.panel = 'dims';
    ui.pickThresholdB = true;
  }

  function holdTap(): void {
    const now = performance.now();
    if (lastWasHold && now - lastHoldTap <= 400) {
      actions.send(Intent.stopAll);
      lastWasHold = false;
      return;
    }
    lastHoldTap = now;
    if (ui.hold === 0) {
      actions.send(Intent.hold);
      ui.hold = 1;
      lastWasHold = true;
    } else {
      actions.send(Intent.releaseHold);
      ui.hold = 0;
      lastWasHold = false;
    }
  }

  function handleDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    wake();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    const h = deckEl?.getBoundingClientRect().height ?? 300;
    let moved = false;
    const mv = (ev: PointerEvent): void => {
      const dy = ev.clientY - y0;
      if (Math.abs(dy) > 6) moved = true;
      if (moved) ui.deckPull = Math.max(0, Math.min(1.05, 1 + dy / h));
    };
    const end = (): void => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (moved) ui.deckOpen = ui.deckPull > 0.65;
      else ui.deckOpen = false;
      ui.deckPull = -1;
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  let deckEl: HTMLElement | undefined = $state();
</script>

{#if visible || ui.deckOpen}
  <section
    class="deck"
    class:portrait={ui.portrait}
    class:side={ui.short}
    bind:this={deckEl}
    style="transform:translateX(-50%) translateY(calc({(Math.min(1.05, p) - 1).toFixed(4)} * (100% + 60px)));opacity:{Math.min(1, p * 3).toFixed(3)}"
    aria-label="Macro Deck"
    aria-hidden={!ui.deckOpen}
    inert={!ui.deckOpen}
  >
    <div class="macros" class:faders={!ui.portrait}>
      {#each MACROS as m (m.id)}
        {@const noB = m.id === Macro.Threshold && !ui.thresholdB}
        <PhysSlider
          big
          vertical={!ui.portrait}
          label={m.label}
          lo={m.lo}
          hi={noB ? 'Choose B' : m.hi}
          hiTap={noB ? chooseB : undefined}
          idle={noB}
          format={noB ? () => 'Nothing to cross to: no Dimension B chosen' : undefined}
          stops={m.stops}
          hue={m.hue}
          value={ui.macros[m.id]}
          onchange={(v) => {
            ui.macros[m.id] = v;
            actions.send(Intent.setMacro, m.id, v);
          }}
        />
      {/each}
    </div>

    <div class="row" class:eight={ui.portrait} role="toolbar" aria-label="Action Row">
      <ActionKey
        icon={ICON.capture}
        label="Capture"
        hue={0xff3fd2}
        ontap={() => actions.send(Intent.captureBars, ui.captureBars, 0)}
        onhold={() => actions.send(Intent.captureBars, ui.captureBars, 1)}
      />
      <ActionKey icon={ICON.hold} label={ui.hold === 2 ? 'Stopped' : 'Hold'} hue={0x3ff2ff} active={ui.hold > 0} ontap={holdTap} />
      <!-- Full pause (owner, Session 7): world, clock and sound stop together. P on desktop. -->
      <ActionKey icon={0} art={PAUSE_ICON} label="Pause" spoken="Pause: world and sound" hue={0xd8e4ff} active={ui.paused} ontap={() => actions.pause(true)} />
      <ActionKey
        icon={ICON.dice}
        label="Dice"
        hue={0xffe9a8}
        active={diceOpen}
        ontap={() => (diceOpen ? (diceOpen = false) : actions.roll(0))}
        onhold={() => (diceOpen = true)}
      />
      <ActionKey icon={ICON.crunch} label="Big Crunch" hue={0xff7a2a} onpress={() => actions.crunchHeld(true)} onrelease={() => actions.crunchHeld(false)} />
      <ActionKey icon={ICON.reseat} label="Reseat" hue={0x9dff3a} ontap={() => actions.send(Intent.reseat)} />
      <ActionKey icon={ICON.panic} label="Panic" hue={0xffb22e} ontap={() => actions.send(Intent.panic)} />
      <!-- Stream energy for new Streams (27): tap cycles Plasma, Fire, Lightning, Acid. V on desktop. -->
      <ActionKey
        icon={0}
        art={ENERGY_ICONS[ui.energy] ?? ENERGY_ICONS[0]}
        label={energyLabel(ui.energy)}
        spoken={`Energy: ${energyName(ui.energy)}. Tap for the next`}
        hue={ENERGY_HUES[ui.energy] ?? ENERGY_HUES[0]}
        active={ui.energy !== 0}
        ontap={() => actions.cycleEnergy()}
      />
      <!-- Map mode (26, N1): one finger pans, a pinch zooms, a double-tap goes Home; no matter is made. M on desktop. -->
      <ActionKey icon={0} art={MAP_ICON} label="Map" spoken={ui.map ? 'Map mode on. Tap to leave' : 'Map mode: move and zoom the view'} hue={0x9fd8ff} active={ui.map} ontap={() => actions.setMap(!ui.map)} />
      {#if ui.settings.oneFinger}
        <ActionKey icon={ICON.string} label="String" hue={HOME_HUES[Kind.String]} active={ui.oneFingerArm === 1} ontap={() => actions.arm(ui.oneFingerArm === 1 ? 0 : 1)} />
        <ActionKey icon={ICON.void} label="Void" hue={HOME_HUES[Kind.Void]} active={ui.oneFingerArm === 2} ontap={() => actions.arm(ui.oneFingerArm === 2 ? 0 : 2)} />
      {/if}
    </div>

    {#if diceOpen}
      <div class="dice" role="group" aria-label="Dice scope">
        {#each DICE_SCOPES as d (d.scope)}
          <button
            type="button"
            onclick={() => {
              actions.roll(d.scope);
              diceOpen = false;
            }}
          >
            <PixelText text={d.label.toUpperCase()} size={1} color="var(--gold)" decorative />
            <span class="sr">Roll {d.label}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if ui.undoUntil > 0 && !diceOpen}
      <div class="undo" role="status">
        <button type="button" onclick={() => actions.undoRoll()} aria-label="Undo the last roll">
          <PixelText text="UNDO ROLL" size={1} color="var(--gold)" glow decorative />
          <span class="left" style="animation-duration:{UNDO_OFFER_MS}ms"></span>
        </button>
      </div>
    {/if}

    <button type="button" class="handle" aria-label="Close Macro Deck" onpointerdown={handleDown} onclick={() => (ui.deckOpen = false)}>
      <span></span>
    </button>
  </section>
{/if}

<style>
  .deck {
    position: absolute;
    top: calc(env(safe-area-inset-top, 0px) + 44px);
    left: 50%;
    width: min(calc(100vw - 16px), 540px);
    max-height: calc(75dvh - 44px);
    overflow-y: auto;
    overscroll-behavior: contain;
    box-sizing: border-box;
    padding: 18px 20px 6px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    z-index: 25;
    pointer-events: auto;
    touch-action: pan-y;
    background:
      repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.012) 0 1px, transparent 1px 3px),
      linear-gradient(180deg, rgba(10, 13, 22, 0.9), rgba(5, 7, 12, 0.84));
    border: 1px solid var(--line);
    border-top: none;
    border-radius: 0 0 6px 6px;
    box-shadow:
      0 18px 40px rgba(0, 0, 0, 0.7),
      inset 0 -1px 0 rgba(150, 180, 255, 0.08);
    will-change: transform;
  }
  /* A shorter phone in portrait: the Action Row stays on screen, sliders keep their 44 px. */
  @media (orientation: portrait) and (max-height: 820px) {
    .deck.portrait {
      padding: 10px 14px 6px;
      gap: 8px;
    }
    .deck.portrait .macros {
      gap: 10px;
    }
    .deck.portrait .macros :global(.track) {
      height: 44px;
    }
    .deck.portrait .macros :global(.slider) {
      gap: 2px;
    }
  }
  .macros {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .macros.faders {
    flex-direction: row;
    justify-content: space-between;
    gap: 4px;
    height: clamp(170px, calc(75dvh - 220px), 300px);
  }
  .macros.faders > :global(*) {
    flex: 1;
  }
  .row {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 2px;
    padding-top: 8px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
  }
  .row.eight {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    justify-items: center;
  }
  .dice {
    display: flex;
    gap: 4px;
    justify-content: center;
  }
  .dice button {
    all: unset;
    padding: 9px 10px;
    border-radius: 2px;
    background: #0b0e15;
    box-shadow: 0 0 0 1px rgba(255, 233, 168, 0.35);
    cursor: pointer;
  }
  .undo {
    display: flex;
    justify-content: center;
    margin-top: -6px;
  }
  .undo button {
    all: unset;
    position: relative;
    overflow: hidden;
    padding: 9px 14px 11px;
    border-radius: 2px;
    background: #0b0e15;
    box-shadow: 0 0 0 1px rgba(255, 233, 168, 0.45);
    cursor: pointer;
  }
  .undo .left {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: var(--gold);
    transform-origin: left;
    animation: drain linear both;
  }
  @keyframes drain {
    to {
      transform: scaleX(0);
    }
  }
  .undo button:focus-visible,
  .dice button:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  .deck.side {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: stretch;
    width: min(calc(100vw - 16px), 780px);
    padding: 12px 14px 18px;
  }
  .side .macros.faders {
    flex: 1;
    height: calc(75dvh - 90px);
    min-height: 150px;
  }
  .side .row {
    display: grid;
    grid-template-columns: repeat(3, auto);
    align-content: center;
    gap: 4px 2px;
    padding: 0 0 0 12px;
    border-top: none;
    border-left: 1px solid rgba(150, 180, 255, 0.08);
  }
  .side .dice {
    width: 100%;
  }
  .side .handle {
    position: absolute;
    left: 50%;
    bottom: 0;
    transform: translateX(-50%);
    height: 16px;
  }
  .handle {
    all: unset;
    align-self: center;
    width: 90px;
    height: 22px;
    display: grid;
    place-items: center;
    cursor: ns-resize;
    touch-action: none;
  }
  .handle span {
    width: 34px;
    height: 3px;
    border-radius: 2px;
    background: rgba(150, 180, 255, 0.25);
  }
  .handle:focus-visible span {
    outline: 1px dashed var(--focus);
    outline-offset: 4px;
  }
  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    .handle,
    .side .handle,
    .dice button {
      min-height: 44px;
    }
  }
</style>
