<!--
  The Daughterboard split (15): two chips share the same 23. One row of 23 pips: socket A's stand tall,
  socket B's sit low and hollow, and a gap marks the join, so the split reads without colour. Drag or tap
  the row, or step it. The change lands on the next downbeat, like any other change of hardware.
-->
<script lang="ts">
  import { ui, actions, wake } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { hex } from '../physics';
  import { panAt } from '../blip';
  import PixelText from '../font/PixelText.svelte';
  import { ICON } from '../font/charrom';
  import { clampSplit, splitAt } from '../bay';
  import { AxisDrag, holdScroll, type PointerLike } from '../controls/axis-drag';

  interface Props {
    /** Three-letter names on the two sockets. */
    a: string;
    b: string;
    aName: string;
    bName: string;
    hueA: number;
    hueB: number;
  }
  let { a, b, aName, bName, hueA, hueB }: Props = $props();

  const GIVE_UP_MS = 9000;
  /** Don't ask for a swap per step while someone is still tapping. */
  const SETTLE_MS = 260;

  /** What the player has asked for, until the machine reports it. */
  let wanted = $state<number | null>(null);
  let dragging = false;
  let row: HTMLElement | undefined = $state();
  let settle: ReturnType<typeof setTimeout> | null = null;
  let giveUp: ReturnType<typeof setTimeout> | null = null;

  const shown = $derived(wanted ?? clampSplit(ui.splitA));
  const pending = $derived(wanted !== null && wanted !== ui.splitA);

  $effect(() => {
    if (wanted !== null && wanted === ui.splitA && !dragging && !settle) wanted = null;
  });

  function pick(n: number, el: HTMLElement | undefined): void {
    const v = clampSplit(n);
    if (v === shown && wanted !== null) return;
    wake();
    wanted = v;
    if (el) {
      const r = el.getBoundingClientRect();
      actions.blip(row, (v - 1) / 21, panAt(r.left + (r.width * v) / 23, innerWidth), { steps: 21, force: true });
    }
  }
  function commit(): void {
    if (settle) clearTimeout(settle);
    settle = setTimeout(() => {
      settle = null;
      if (wanted === null || ui.chipB < 0) return;
      if (wanted === ui.splitA) {
        wanted = null;
        return;
      }
      actions.send(Intent.installChip, 1, ui.chipB, wanted);
      if (giveUp) clearTimeout(giveUp);
      giveUp = setTimeout(() => (wanted = null), GIVE_UP_MS);
    }, SETTLE_MS);
  }
  function step(dir: 1 | -1, el: HTMLElement): void {
    pick(shown + dir, row ?? el);
    commit();
  }
  const at = (e: PointerLike): number => {
    const r = row!.getBoundingClientRect();
    return splitAt(e.clientX - r.left, r.width);
  };
  /** What was shown before a drag, for a drag the browser takes back (pointercancel). */
  let before: number | null = null;
  // The Chip panel scrolls up and down: a touch only drags the split once it moves sideways (axis-drag.ts).
  const gesture = new AxisDrag('x', {
    capture: (id) => row?.setPointerCapture(id),
    grab: (p) => {
      before = wanted;
      dragging = true;
      pick(at(p), row);
    },
    move: (p) => {
      if (dragging) pick(at(p), row);
    },
    release: () => {
      if (!dragging) return;
      dragging = false;
      commit();
    },
    cancel: () => {
      dragging = false;
      wanted = before;
    },
  });
  function down(e: PointerEvent): void {
    if (e.button > 0) return;
    e.stopPropagation();
    if (e.pointerType !== 'touch') e.preventDefault();
    gesture.down(e);
  }
  function key(e: KeyboardEvent): void {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    pick(shown + dir, row);
    commit();
  }
</script>

<div class="split" style="--a:{hex(hueA)};--b:{hex(hueB)}">
  <div class="top">
    <PixelText text="SPLIT" size={1} color="var(--gold)" decorative />
    <PixelText text={pending ? 'LANDS ON THE DOWNBEAT' : `${a} ${shown} + ${b} ${23 - shown}`} size={1} color={pending ? hex(hueB) : 'var(--ink)'} decorative />
  </div>
  <div class="ctl">
    <button type="button" class="key" aria-label="One more unit for {bName}" onclick={(e) => step(-1, e.currentTarget)}>
      <PixelText text={String.fromCharCode(ICON.left)} size={1} color="var(--dim)" decorative />
    </button>
    <div
      class="row"
      bind:this={row}
      role="slider"
      tabindex="0"
      aria-label="Split the 23 units between {aName} and {bName}"
      aria-orientation="horizontal"
      aria-valuemin={1}
      aria-valuemax={22}
      aria-valuenow={shown}
      aria-valuetext="{aName} {shown}, {bName} {23 - shown}"
      use:holdScroll={gesture}
      onpointerdown={down}
      onpointermove={(e) => gesture.move(e)}
      onpointerup={(e) => gesture.up(e)}
      onpointercancel={(e) => gesture.cancel(e)}
      onkeydown={key}
    >
      {#each Array.from({ length: 23 }, (_, i) => i) as i (i)}
        <span class="u" class:isb={i >= shown} class:join={i === shown}></span>
      {/each}
    </div>
    <button type="button" class="key" aria-label="One more unit for {aName}" onclick={(e) => step(1, e.currentTarget)}>
      <PixelText text={String.fromCharCode(ICON.right)} size={1} color="var(--dim)" decorative />
    </button>
  </div>
</div>

<style>
  .split {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .ctl {
    display: grid;
    grid-template-columns: 44px 1fr 44px;
    align-items: center;
    gap: 4px;
  }
  .row {
    height: 44px;
    display: flex;
    align-items: center;
    gap: 1px;
    cursor: ew-resize;
    touch-action: pan-y;
    outline: none;
  }
  .row:focus-visible {
    outline: 1px dashed var(--focus);
  }
  .u {
    flex: 1;
    min-width: 0;
    height: 22px;
    background: var(--a);
    box-shadow: 0 0 4px color-mix(in srgb, var(--a) 50%, transparent);
    transition:
      height 0.12s,
      margin 0.12s;
  }
  /* Socket B: low and hollow, not just another colour. */
  .u.isb {
    height: 11px;
    background: none;
    box-shadow: inset 0 0 0 1px var(--b);
  }
  .u.join {
    margin-left: 5px;
  }
  .key {
    all: unset;
    box-sizing: border-box;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: #0b0e15;
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.07),
      0 0 0 1px rgba(150, 180, 255, 0.14),
      0 2px 0 #04050a;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .key:active {
    transform: translateY(2px);
  }
  .key:focus-visible {
    outline: 1px dashed var(--focus);
  }
</style>
