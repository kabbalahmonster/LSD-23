<!--
  The Operator Strip (06): 23 pips plus Noise and DAC. A voice meter, a pressure gauge and the logo.
  Tap a colour group → mute that kind. Pull down → Macro Deck. Long-press → Panic.
-->
<script lang="ts">
  import { ui, actions, wake, type Pip } from './state.svelte';
  import { Intent } from '../core/protocol';
  import { KIND_NAMES } from '../core/types';
  import { hex, onFrame } from './physics';
  import PixelText from './font/PixelText.svelte';

  const PULL_PX = 220;
  const LONG_MS = 800;
  const PANIC_SHOW_MS = 260;

  let el: HTMLDivElement | undefined = $state();
  let press: { id: number; x: number; y: number; t: number; pulling: boolean; lastY: number; lastT: number; vy: number } | null = null;
  let panicK = $state(0);
  let flash = $state(-1);

  const held = $derived(ui.pips.filter((p) => p.hue >= 0).length);
  /** Where socket B starts: its pips carry UnitFlag.ChipB (−1 with one chip). Marked by shape, a gap and a line, not by colour. */
  const firstB = $derived(ui.pips.findIndex((p) => p.chipB));
  const splitNote = $derived(firstB > 0 ? `, split ${firstB} and ${23 - firstB}` : '');
  const heldKinds = $derived([...new Set(ui.pips.filter((p) => p.kind >= 0 && p.kind < 7).map((p) => p.kind))]);

  function pipStyle(p: Pip, muted: boolean): string {
    if (p.hue < 0) return '';
    const a = muted ? 0.28 : p.sounding ? 1 : 0.62;
    return `--h:${hex(p.hue)};--a:${a}`;
  }

  function pipAt(clientX: number): number {
    if (!el) return -1;
    const pips = el.querySelectorAll<HTMLElement>('[data-pip]');
    let best = -1;
    let bd = 14;
    pips.forEach((n) => {
      const r = n.getBoundingClientRect();
      const d = Math.abs(clientX - (r.left + r.width / 2));
      if (d < bd) {
        bd = d;
        best = Number(n.dataset.pip);
      }
    });
    return best;
  }

  function toggleMute(kind: number): void {
    if (kind < 0 || kind > 7) return;
    ui.mutes[kind] = !ui.mutes[kind];
    actions.send(Intent.setMute, 200 + kind, ui.mutes[kind] ? 1 : 0);
  }

  function down(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    wake();
    el?.setPointerCapture(e.pointerId);
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, pulling: false, lastY: e.clientY, lastT: e.timeStamp, vy: 0 };
    const start = performance.now();
    const p = press;
    onFrame(() => {
      if (press !== p || p.pulling) {
        panicK = 0;
        return false;
      }
      const k = (performance.now() - start - PANIC_SHOW_MS) / (LONG_MS - PANIC_SHOW_MS);
      panicK = Math.max(0, Math.min(1, k));
      if (k >= 1) {
        actions.send(Intent.panic);
        press = null;
        panicK = 0;
        return false;
      }
    });
  }

  function move(e: PointerEvent): void {
    if (!press || press.id !== e.pointerId) return;
    const dy = e.clientY - press.y;
    const dt = Math.max(1, e.timeStamp - press.lastT);
    press.vy = 0.7 * press.vy + 0.3 * ((e.clientY - press.lastY) / dt);
    press.lastY = e.clientY;
    press.lastT = e.timeStamp;
    if (!press.pulling && (dy > 8 || (ui.deckOpen && dy < -8))) press.pulling = true;
    if (press.pulling) {
      const base = ui.deckOpen ? 1 : 0;
      ui.deckPull = Math.max(0, Math.min(1.08, base + dy / PULL_PX));
    }
  }

  function up(e: PointerEvent): void {
    if (!press || press.id !== e.pointerId) return;
    const p = press;
    press = null;
    panicK = 0;
    if (p.pulling) {
      const pull = ui.deckPull;
      ui.deckOpen = p.vy > 0.5 ? true : p.vy < -0.5 ? false : pull > 0.35;
      ui.deckPull = -1;
      return;
    }
    if (e.timeStamp - p.t < LONG_MS) {
      const i = pipAt(e.clientX);
      const pip = i === 23 ? ui.noise : i === 24 ? ui.dac : i >= 0 ? ui.pips[i] : null;
      if (pip && pip.kind >= 0) {
        toggleMute(pip.kind);
        flash = pip.kind;
        setTimeout(() => (flash = -1), 240);
      } else ui.deckOpen = !ui.deckOpen;
    }
  }

  function cancel(): void {
    press = null;
    panicK = 0;
    if (ui.deckPull >= 0) ui.deckPull = -1;
  }
</script>

<div
  class="strip p{ui.pressure}"
  class:open={ui.deckOpen}
  class:calm={ui.reducedMotion}
  class:contrast={ui.settings.highContrast}
  bind:this={el}
  style="--kick:{ui.kick.toFixed(3)};--panic:{panicK.toFixed(3)}"
  role="group"
  aria-label="Operator Strip: {held} of 23 operators in use{splitNote}, pressure stage {ui.pressure}"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={cancel}
  oncontextmenu={(e) => e.preventDefault()}
>
  <span class="bracket l" aria-hidden="true"></span>
  <span class="aux" data-pip="23" aria-hidden="true">
    <span class="pip noise" class:held={ui.noise.hue >= 0} style={pipStyle(ui.noise, ui.noise.kind >= 0 && ui.mutes[ui.noise.kind])}></span>
  </span>
  <span class="pips" aria-hidden="true">
    {#each ui.pips as p, i (i)}
      <span
        class="pip"
        data-pip={i}
        class:held={p.hue >= 0}
        class:sharing={p.sharing}
        class:keeper={p.keeper}
        class:visitor={p.visitor}
        class:chipb={p.chipB}
        class:join={i === firstB && i > 0}
        class:flash={flash >= 0 && p.kind === flash}
        class:muted={p.kind >= 0 && ui.mutes[p.kind]}
        style={pipStyle(p, p.kind >= 0 && ui.mutes[p.kind])}
      ></span>
    {/each}
  </span>
  <span class="aux" data-pip="24" aria-hidden="true">
    <span class="pip dac" class:held={ui.dac.hue >= 0} style={pipStyle(ui.dac, ui.dac.kind >= 0 && ui.mutes[ui.dac.kind])}></span>
  </span>
  <span class="bracket r" aria-hidden="true"></span>
  {#if ui.deckOpen}
    <span class="mark" aria-hidden="true"><PixelText text="LSD-23" size={1} color="var(--dim)" decorative /></span>
  {/if}

  <!-- Keyboard / screen-reader equivalents (visible on focus). -->
  <span class="kb">
    <button type="button" aria-expanded={ui.deckOpen} onclick={() => (ui.deckOpen = !ui.deckOpen)}>Macro Deck</button>
    {#each heldKinds as k (k)}
      <button type="button" aria-pressed={ui.mutes[k]} onclick={() => toggleMute(k)}>Mute {KIND_NAMES[k]}</button>
    {/each}
  </span>
</div>

<style>
  .strip {
    --pip-w: 5px;
    --pip-h: 9px;
    --gap: 3px;
    position: absolute;
    top: calc(env(safe-area-inset-top, 0px) + 6px);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 14px 14px 18px;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    cursor: grab;
    z-index: 30;
    pointer-events: auto;
    animation: strip-in 1.4s cubic-bezier(0.2, 0.9, 0.25, 1.1) both;
  }
  @keyframes strip-in {
    from {
      opacity: 0;
      transform: translateX(-50%) translateY(-6px);
    }
  }
  .pips {
    display: flex;
    gap: var(--gap);
    transition: gap 0.5s cubic-bezier(0.3, 1.6, 0.5, 1);
  }
  .pip {
    display: block;
    width: var(--pip-w);
    height: var(--pip-h);
    border-radius: 1px;
    background: rgba(140, 170, 255, 0.07);
    box-shadow: inset 0 0 0 1px rgba(160, 190, 255, 0.11);
    transition:
      background-color 0.18s,
      box-shadow 0.25s,
      opacity 0.3s,
      transform 0.45s cubic-bezier(0.3, 1.7, 0.5, 1);
    position: relative;
  }
  .contrast .pip {
    box-shadow: inset 0 0 0 1px rgba(200, 220, 255, 0.35);
  }
  .pip.held {
    background: var(--h);
    opacity: var(--a);
    box-shadow:
      0 0 calc(3px + 5px * var(--kick)) var(--h),
      0 0 calc(10px + 10px * var(--kick)) color-mix(in srgb, var(--h) 45%, transparent),
      inset 0 1px 0 rgba(255, 255, 255, 0.45);
  }
  .pip.held.muted {
    background: repeating-linear-gradient(180deg, var(--h) 0 1px, transparent 1px 3px);
    box-shadow: inset 0 0 0 1px var(--h);
  }
  .pip.visitor {
    --h: #7dffcf;
  }
  .pip.keeper::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -4px;
    height: 1px;
    background: rgba(255, 233, 168, 0.75);
    box-shadow: 0 0 3px rgba(255, 233, 168, 0.8);
  }
  .pip.chipb::before {
    content: '';
    position: absolute;
    left: 1px;
    right: 1px;
    top: -4px;
    height: 1px;
    background: rgba(160, 190, 255, 0.5);
  }
  /* The rail over socket B runs unbroken across its pips, and a gap sets it apart from socket A. */
  .pip.chipb {
    border-radius: 0 0 1px 1px;
  }
  .pip.chipb::before {
    left: calc(var(--gap) / -2);
    right: calc(var(--gap) / -2);
    background: rgba(214, 236, 255, 0.72);
  }
  .pip.join {
    margin-left: 5px;
  }
  .pip.join::after {
    content: '';
    position: absolute;
    left: -5px;
    top: -4px;
    width: 1px;
    height: 16px;
    background: rgba(214, 236, 255, 0.72);
  }
  /* Time-sharing: slowed and gentle (Safe Light: small objects, no hard on/off). */
  .pip.sharing.held {
    animation: share 1.7s ease-in-out infinite alternate;
  }
  @keyframes share {
    to {
      opacity: calc(var(--a) * 0.5);
    }
  }
  .calm .pip.sharing.held {
    animation: none;
    background: linear-gradient(180deg, var(--h) 0 50%, color-mix(in srgb, var(--h) 35%, transparent) 50%);
  }
  .pip.flash {
    transform: scaleY(1.5);
  }
  .aux .pip {
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }
  .aux .pip.dac {
    border-radius: 1px;
  }

  /* Pressure gauge. Stage 2 Thin: coarser. Stage 3 Share: flicker shows. Stage 4 Crush: strain. */
  .p2 .pip.held {
    background-image: repeating-linear-gradient(180deg, rgba(0, 0, 0, 0.45) 0 1px, transparent 1px 2px);
  }
  .p4 .pips {
    gap: 1px;
  }
  .p4 .pip {
    transform: scaleY(0.82);
  }
  .bracket {
    width: 3px;
    height: 15px;
    border: 1px solid rgba(160, 190, 255, 0.22);
    transition:
      border-color 0.4s,
      box-shadow 0.4s,
      transform 0.5s cubic-bezier(0.3, 1.6, 0.5, 1);
  }
  .bracket.l {
    border-right: none;
  }
  .bracket.r {
    border-left: none;
  }
  .p3 .bracket {
    border-color: rgba(255, 178, 46, 0.45);
  }
  .p4 .bracket {
    border-color: rgba(255, 122, 42, 0.9);
    box-shadow: 0 0 6px rgba(255, 122, 42, 0.7);
  }
  .p4 .bracket.l {
    transform: translateX(4px);
  }
  .p4 .bracket.r {
    transform: translateX(-4px);
  }
  .p4::after {
    content: '';
    position: absolute;
    left: 20%;
    right: 20%;
    bottom: 8px;
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(255, 122, 42, 0.8), transparent);
    filter: blur(0.5px);
  }

  /* Long-press Panic: the pips drain from the centre outward. */
  .strip::before {
    content: '';
    position: absolute;
    top: 50%;
    left: 50%;
    width: calc(var(--panic) * 100%);
    height: 13px;
    transform: translate(-50%, -62%);
    background: linear-gradient(90deg, transparent, rgba(255, 233, 168, 0.55), transparent);
    opacity: var(--panic);
    pointer-events: none;
    border-radius: 2px;
  }
  .mark {
    position: absolute;
    left: 50%;
    bottom: 3px;
    transform: translateX(-50%);
    opacity: 0.8;
  }
  .kb {
    position: absolute;
    left: 50%;
    top: 100%;
    transform: translateX(-50%);
    display: flex;
    gap: 4px;
  }
  .kb button {
    position: absolute;
    opacity: 0;
    pointer-events: none;
    white-space: nowrap;
    font: 11px/1 ui-monospace, monospace;
    color: var(--ink);
    background: var(--panel);
    border: 1px solid var(--line);
    padding: 4px 6px;
  }
  .kb button:focus-visible {
    position: static;
    opacity: 1;
    pointer-events: auto;
    outline: 1px solid var(--focus);
  }
</style>
