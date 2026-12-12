<!--
  Chip (06, 15): the Hardware Bay (two sound sockets and a video socket; every catalogued chip is
  shown, built ones can be seated; a swap lands on the next downbeat with a clunk), pins, the
  console name, live readings, kit, Mix, patch per matter kind, Stress, the Hack Library.
-->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { ROLE_NAMES, Kind, HOME_HUES } from '../../core/types';
  import PhysSlider from '../controls/PhysSlider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import Segmented from '../controls/Segmented.svelte';
  import PadButton from '../controls/PadButton.svelte';
  import PixelText from '../font/PixelText.svelte';
  import ChipControls from './ChipControls.svelte';
  import VideoControls from './VideoControls.svelte';
  import { ICON } from '../font/charrom';
  import { hex } from '../physics';
  import SplitControl from './SplitControl.svelte';
  import { verdict } from '../controls/axis-drag';
  import DatasheetButton from '../datasheet/DatasheetButton.svelte';
  import { chipAbbr as abbr, chipInfo, chipRow, consoleName, dropSocket, hackLibrary, kitChip, kitNames, swapIntents, trayRows, type ChipInfo } from '../bay';
  import { chipDesc, chipForObject, patchNamesOf } from '../chip-controls';

  const STAGES = ['', 'Abundant', 'Thin', 'Share', 'Crush'];
  /** One hue per role bus: drums warm, tones cool. */
  const ROLE_HUES = [0xff7a2a, 0xffb22e, 0xffe9a8, 0xff9a5a, 0xb18cff, 0xff3fd2, 0x3ff2ff, 0x8a4dff, 0x9dff3a, 0xa9c8ff];
  const SOCKETS = [
    { socket: 0, label: 'Sound A', kind: 'sound' as const, hue: 0xffe9a8 },
    { socket: 1, label: 'Sound B', kind: 'sound' as const, hue: 0xffb22e },
    { socket: 2, label: 'Video', kind: 'video' as const, hue: 0x3ff2ff },
  ];
  const PATCH_KINDS = [
    { kind: Kind.Mass, label: 'Mass' },
    { kind: Kind.Stream, label: 'Stream' },
    { kind: Kind.String, label: 'String' },
    { kind: Kind.Pulsar, label: 'Pulsar' },
  ];
  const SWAP_GIVE_UP_MS = 9000;

  let sel = $state(0);
  let hackOpen = $state(false);
  let now = $state(performance.now());
  $effect(() => {
    // Only tick while a seat animation might be running.
    if (!ui.seatedAt.some((t) => performance.now() - t < 900) && !ui.swapPending.some((p) => p >= 0)) return;
    let raf = requestAnimationFrame(function f() {
      now = performance.now();
      if (ui.seatedAt.some((t) => now - t < 900) || ui.swapPending.some((p) => p >= 0)) raf = requestAnimationFrame(f);
    });
    return () => cancelAnimationFrame(raf);
  });

  const installed = (socket: number): number => (socket === 0 ? ui.chipA : socket === 1 ? ui.chipB : ui.video);
  const cur = $derived(SOCKETS[sel]);
  /** The tray: two rows of seven (28), the second in the drawer under the first. */
  const rows = $derived(trayRows(cur.kind));
  const ROW_LABEL = ['I', 'II'];
  const curChip = $derived(chipInfo(cur.kind, installed(sel)));
  const pending = $derived(ui.swapPending[sel]);
  let focusChip = $state<number | null>(null);
  const shown = $derived(focusChip !== null ? chipInfo(cur.kind, focusChip) : pending >= 0 ? chipInfo(cur.kind, pending) : curChip);
  const machine = $derived(consoleName(ui.chipA, ui.chipB, ui.video));
  const pinned = (socket: number): boolean => (ui.pinned & (1 << socket)) !== 0;
  const seat = (socket: number): number => {
    const dt = now - ui.seatedAt[socket];
    return dt >= 0 && dt < 420 ? Math.sin((dt / 420) * Math.PI) * (1 - dt / 420) : 0;
  };

  const loadPct = $derived(Math.round(Math.min(1.5, ui.load) * 100));
  const peakPct = $derived(Math.round(Math.min(1.5, ui.peakLoad) * 100));
  const held = $derived(23 - ui.freeUnits);
  /** The selected sound socket's chip names the kits: one choice, which each seated chip plays from its own three. */
  const kitId = $derived(kitChip(sel, ui.chipA, ui.chipB));
  const kits = $derived(chipDesc(kitId)?.kits ?? kitNames(kitId));
  const kitLabel = $derived(ui.chipB >= 0 ? `Kit: ${chipInfo('sound', kitId)?.name ?? ''}` : 'Kit');
  /** The Hack Library is the selected sound socket's chip. */
  const hacks = $derived(hackLibrary(sel === 1 && ui.chipB >= 0 ? ui.chipB : ui.chipA));
  const infoA = $derived(chipInfo('sound', ui.chipA));
  const infoB = $derived(ui.chipB >= 0 ? chipInfo('sound', ui.chipB) : null);
  /** One chip can't be in both sound sockets: it's already in the other one. */
  const inOther = (c: ChipInfo): boolean => c.kind === 'sound' && ((sel === 1 && c.id === ui.chipA) || (sel === 0 && c.id === ui.chipB));
  const canSeat = (c: ChipInfo): boolean => actions.chipAvailable(c.kind, c.id) && !inOther(c);

  function install(c: ChipInfo, el: HTMLElement): void {
    if (!canSeat(c)) return;
    const socket = sel;
    if (installed(socket) === c.id && ui.swapPending[socket] < 0) return;
    ui.swapPending[socket] = c.id;
    now = performance.now();
    // A swap lands on the next downbeat; if nothing confirms it (Sim refused), stop waiting.
    setTimeout(() => ui.swapPending[socket] === c.id && (ui.swapPending[socket] = -1), SWAP_GIVE_UP_MS);
    actions.send(Intent.installChip, socket, c.id);
    const r = el.getBoundingClientRect();
    actions.blip(el, (c.id % 7) / 6, ((r.left + r.width / 2) / innerWidth) * 2 - 1, { steps: 7, force: true });
  }
  function eject(): void {
    if (sel !== 1 || ui.chipB < 0) return;
    ui.swapPending[1] = -2;
    setTimeout(() => ui.swapPending[1] === -2 && (ui.swapPending[1] = -1), SWAP_GIVE_UP_MS);
    actions.send(Intent.installChip, 1, -1);
    if (pinned(1)) actions.send(Intent.pinChip, 1, 0); // A pin holds a chip across Dimensions: nothing left to hold.
  }

  /** SWAP: the two sound chips change sockets on the next downbeat, each with its own pips and pin (one gesture, 15 "Hot-swap"). */
  const canSwap = $derived(swapIntents(ui.chipA, ui.chipB, ui.swapPending).length > 0);
  const socketEl = (socket: number): HTMLElement | null => document.querySelector<HTMLElement>(`[data-socket="${socket}"]`);
  function swapSound(el: HTMLElement | null): void {
    const calls = swapIntents(ui.chipA, ui.chipB, ui.swapPending);
    if (!calls.length) return;
    now = performance.now();
    for (const [socket, chip] of calls) {
      ui.swapPending[socket] = chip;
      setTimeout(() => ui.swapPending[socket] === chip && (ui.swapPending[socket] = -1), SWAP_GIVE_UP_MS);
      actions.send(Intent.installChip, socket, chip);
    }
    if (el) {
      const r = el.getBoundingClientRect();
      actions.blip(el, 0.5, ((r.left + r.width / 2) / innerWidth) * 2 - 1, { steps: 7, force: true });
    }
  }

  /** Drag a seated sound chip onto the other sound socket: the same SWAP. A short press is still a tap (select). */
  const DRAG_PX = 10;
  let drag = $state<{ from: number; pid: number; x0: number; y0: number; dx: number; dy: number; over: number; moved: boolean } | null>(null);
  let dragged = false;
  /** The other sound socket under the finger. The lifted socket follows the finger, so it's looked past. */
  const dropTarget = (e: PointerEvent, from: number): number => {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const s = dropSocket(el);
      if (s >= 0 && s !== from) return s;
    }
    return -1;
  };
  function dragDown(e: PointerEvent, socket: number): void {
    if (socket > 1 || installed(socket) < 0 || e.button > 0) return;
    drag = { from: socket, pid: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, over: -1, moved: false };
  }
  function dragMove(e: PointerEvent): void {
    const d = drag;
    if (!d || e.pointerId !== d.pid) return;
    d.dx = e.clientX - d.x0;
    d.dy = e.clientY - d.y0;
    if (!d.moved) {
      const v = verdict(d.dx, d.dy, 'x', DRAG_PX);
      if (v === 'pending') return;
      if (v === 'scroll' && e.pointerType === 'touch') {
        drag = null; // mostly up or down: the panel is scrolling, not a swap
        return;
      }
      d.moved = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    }
    const over = dropTarget(e, d.from);
    if (over !== d.over) {
      d.over = over;
      // It fits: one blip as the chip comes over the other socket.
      if (over >= 0 && over !== d.from && canSwap) actions.blip(e.currentTarget, 0.64, (e.clientX / innerWidth) * 2 - 1, { force: true });
    }
  }
  function dragUp(e: PointerEvent): void {
    const d = drag;
    if (!d || e.pointerId !== d.pid) return;
    drag = null;
    if (!d.moved) return;
    dragged = true; // the click that follows a drag isn't a tap
    setTimeout(() => (dragged = false), 0);
    const over = dropTarget(e, d.from);
    if (over >= 0 && over !== d.from) swapSound(socketEl(over));
  }
  const lift = (socket: number, v: 'dx' | 'dy'): number => (drag?.moved && drag.from === socket ? drag[v] : 0);
</script>

<!-- ── Hardware Bay ── -->
<div class="board" role="group" aria-label="Hardware Bay">
  {#each SOCKETS as s (s.socket)}
    {@const id = installed(s.socket)}
    {@const info = id >= 0 ? chipInfo(s.kind, id) : null}
    <button
      type="button"
      class="socket"
      class:sel={sel === s.socket}
      class:empty={!info}
      class:waiting={ui.swapPending[s.socket] !== -1}
      class:lifted={drag?.moved && drag.from === s.socket}
      class:target={drag?.moved && s.socket < 2 && drag.from !== s.socket && drag.over === s.socket && canSwap}
      data-socket={s.socket}
      style="--hue:{hex(s.hue)};transform:translate({lift(s.socket, 'dx').toFixed(1)}px, {(lift(s.socket, 'dy') + seat(s.socket) * 3).toFixed(2)}px)"
      aria-pressed={sel === s.socket}
      aria-label="{s.label} socket: {info ? info.name : 'empty'}{pinned(s.socket) ? ', pinned' : ''}"
      onclick={() => {
        if (dragged) return;
        sel = s.socket;
        focusChip = null;
      }}
      onpointerdown={(e) => dragDown(e, s.socket)}
      onpointermove={dragMove}
      onpointerup={dragUp}
      onpointercancel={() => (drag = null)}
    >
      <span class="pkg" class:lit={!!info} style="--glow:{seat(s.socket).toFixed(3)}">
        <PixelText text={info ? abbr(info) : '---'} size={1} color={info ? hex(s.hue) : 'var(--line)'} glow={!!info} decorative />
      </span>
      <PixelText text={s.label.toUpperCase()} size={1} color={sel === s.socket ? 'var(--ink)' : 'var(--faint)'} decorative />
      {#if pinned(s.socket)}<span class="pin" aria-hidden="true"></span>{/if}
    </button>
  {/each}
  <!-- Socket 24 (15): under X-Ray, a third kind of socket, unlabelled. Nothing fits in it. Not a control. -->
  {#if ui.xray}<span class="s24" aria-hidden="true"><span class="s24-trace"></span></span>{/if}
</div>

<div class="tray" role="group" aria-label="{cur.label} chips">
  {#each rows as row, ri (ri)}
    <div class="trow" role="group" aria-label="Row {ri + 1}">
      <span class="rlabel" aria-hidden="true"><PixelText text={ROW_LABEL[ri]} size={1} color="var(--faint)" decorative /></span>
      <div class="rchips">
        {#each row as c (c.id)}
          {@const built = canSeat(c)}
          {@const isIn = installed(sel) === c.id}
          {@const unfit = chipRow(c) === 2 && !actions.chipAvailable(c.kind, c.id)}
          <button
            type="button"
            class="chip"
            class:built
            class:unfit
            class:in={isIn}
            class:pend={pending === c.id}
            style="--hue:{hex(cur.hue)}"
            aria-disabled={!built}
            aria-pressed={isIn}
            aria-label="{c.name}{inOther(c) ? ': in the other socket' : built ? '' : ': not fabricated'}{isIn ? ', seated' : ''}"
            onclick={(e) => install(c, e.currentTarget)}
            onpointerenter={() => (focusChip = c.id)}
            onpointerleave={() => (focusChip = null)}
            onfocus={() => (focusChip = c.id)}
            onblur={() => (focusChip = null)}
          >
            <PixelText text={abbr(c)} size={1} color={!built ? 'var(--line)' : isIn ? hex(cur.hue) : 'var(--ink)'} glow={isIn} decorative />
          </button>
        {/each}
      </div>
    </div>
  {/each}
</div>

<div class="detail" aria-live="polite">
  {#if shown}
    <div class="dl">
      <PixelText text="{shown.name.toUpperCase()}  {shown.part}" size={1} color="var(--ink)" glow />
      <PixelText text="23 {shown.units.toUpperCase()}" size={1} color="var(--dim)" />
      <PixelText
        text={!actions.chipAvailable(shown.kind, shown.id) ? 'NOT FABRICATED' : inOther(shown) ? 'IN THE OTHER SOCKET' : pending === shown.id ? 'SEATING ON THE DOWNBEAT' : shown.note.toUpperCase()}
        size={1}
        color={pending === shown.id ? hex(cur.hue) : 'var(--faint)'}
      />
    </div>
  {:else}
    <div class="dl"><PixelText text="SOCKET EMPTY" size={1} color="var(--dim)" /><PixelText text="SEAT A SECOND CHIP. THEY SHARE THE 23." size={1} color="var(--faint)" /></div>
  {/if}
  <div class="dr">
    {#if sel !== 1 || ui.chipB >= 0}
      <PadButton
        label="Pin"
        aria="Pin {cur.label} across Dimensions"
        hue={cur.hue}
        active={pinned(sel)}
        tone={pinned(sel) ? 0.36 : 0.64}
        ontap={() => actions.send(Intent.pinChip, sel, pinned(sel) ? 0 : 1)}
      />
    {/if}
    {#if sel < 2 && ui.chipB >= 0}
      <PadButton label="Swap" aria="Swap the chips in Sound A and Sound B" hue={cur.hue} disabled={!canSwap} silent ontap={() => swapSound(socketEl(sel === 0 ? 1 : 0))} />
    {/if}
    {#if sel === 1 && ui.chipB >= 0}
      <PadButton label="Eject" aria="Eject Sound B" hue={cur.hue} ontap={eject} />
    {/if}
    {#if shown && actions.chipAvailable(shown.kind, shown.id)}<DatasheetButton kind={shown.kind} id={shown.id} name={shown.name} hue={cur.hue} />{/if}
  </div>
</div>

{#if infoA && infoB}
  <SplitControl a={abbr(infoA)} b={abbr(infoB)} aName={infoA.name} bName={infoB.name} hueA={SOCKETS[0].hue} hueB={SOCKETS[1].hue} />
{/if}

<div class="console" role="note" aria-label={machine ? `Console: ${machine}` : 'No console name for this pairing'}>
  <PixelText text="CONSOLE" size={1} color="var(--faint)" decorative />
  <PixelText text={machine ? machine.toUpperCase() : 'NO NAME ON THE CASE'} size={1} color={machine ? 'var(--gold)' : 'var(--faint)'} glow={!!machine} decorative />
</div>

<div class="meters" aria-live="off">
  <div class="meter" role="img" aria-label="{held} of 23 units held">
    <PixelText text="UNITS" size={1} color="var(--dim)" decorative />
    <span class="units">
      {#each Array.from({ length: 23 }, (_, i) => i) as i (i)}
        <span class="u" class:held={i < held}></span>
      {/each}
    </span>
    <PixelText text="{held}/23" size={1} color="var(--ink)" decorative />
  </div>
  <div class="meter" role="img" aria-label="Load {loadPct} percent, peak {peakPct} percent">
    <PixelText text="LOAD" size={1} color="var(--dim)" decorative />
    <span class="bar">
      <span style="width:{Math.min(100, loadPct)}%" class:hot={ui.load > 0.8}></span>
      <i style="left:{Math.min(100, peakPct)}%"></i>
    </span>
    <PixelText text="{loadPct}%" size={1} color={ui.load > 0.8 ? 'var(--ember)' : 'var(--ink)'} decorative />
  </div>
  <div class="meter" role="img" aria-label="Pressure stage {ui.pressure}: {STAGES[ui.pressure]}, {ui.voiceCount} voices">
    <PixelText text="PRESSURE" size={1} color="var(--dim)" decorative />
    <span class="stages">
      {#each [1, 2, 3, 4] as st (st)}
        <span class="st" class:lit={ui.pressure >= st} class:crush={st === 4 && ui.pressure >= 4}></span>
      {/each}
    </span>
    <PixelText text={STAGES[ui.pressure]?.toUpperCase() ?? ''} size={1} color={ui.pressure >= 4 ? 'var(--ember)' : 'var(--ink)'} glow={ui.pressure >= 4} decorative />
  </div>
</div>

<!-- The VIDEO socket's chip's own controls, when it has any (D55: Cathode's phosphor and scope). -->
{#if sel === 2}
  <VideoControls />
{/if}

<div class="rule" role="presentation"></div>
<Segmented
  label={kitLabel}
  hue={0xffb22e}
  value={ui.kit}
  options={kits.map((k, i) => ({ value: i, label: k }))}
  onchange={(k) => {
    ui.kit = k;
    actions.send(Intent.setKit, k);
  }}
/>

<ChipControls {sel} />

<div class="sec"><PixelText text="MIX" size={1} color="var(--gold)" /></div>
<div class="mixer" role="group" aria-label="Mix">
  {#each ROLE_NAMES as role, i (role)}
    <div class="mix" class:muted={ui.roleMutes[i]} style="--hue:{hex(ROLE_HUES[i])}">
      <span class="role"><PixelText text={role.toUpperCase()} size={1} color={ui.roleMutes[i] ? 'var(--faint)' : 'var(--dim)'} decorative /></span>
      <div class="lvl">
        <PhysSlider
          compact
          label="{role} level"
          hue={ROLE_HUES[i]}
          value={ui.roleLevels[i]}
          onchange={(v) => {
            ui.roleLevels[i] = v;
            actions.send(Intent.setLevel, i, v);
          }}
        />
      </div>
      <button
        type="button"
        class="mute"
        class:on={ui.roleMutes[i]}
        aria-pressed={ui.roleMutes[i]}
        aria-label="Mute {role}"
        onclick={(e) => {
          ui.roleMutes[i] = !ui.roleMutes[i];
          actions.send(Intent.setMute, i, ui.roleMutes[i] ? 1 : 0);
          const r = e.currentTarget.getBoundingClientRect();
          actions.blip(e.currentTarget, ui.roleMutes[i] ? 0.36 : 0.64, ((r.left + r.width / 2) / innerWidth) * 2 - 1, { force: true });
        }}
      >
        <PixelText text="M" size={1} color={ui.roleMutes[i] ? 'var(--ember)' : 'var(--dim)'} decorative />
      </button>
    </div>
  {/each}
</div>

<div class="sec"><PixelText text="PATCH BY KIND" size={1} color="var(--gold)" /></div>
<div class="patches" role="group" aria-label="Patch per matter kind">
  {#each PATCH_KINDS as pk (pk.kind)}
    {@const v = ui.kindPatch[pk.kind]}
    {@const names = patchNamesOf(chipForObject(pk.kind, false, ui.chipA, ui.chipB))}
    <div class="prow">
      <span class="kdot" style="--k:{hex(HOME_HUES[pk.kind])}"></span>
      <PixelText text={pk.label.toUpperCase()} size={1} color="var(--dim)" decorative />
      <span class="pstep">
        <button type="button" aria-label="{pk.label} patch: previous" onclick={(e) => {
          actions.patchKind(pk.kind, v <= -1 ? 7 : v - 1);
          actions.blip(e.currentTarget, (ui.kindPatch[pk.kind] + 1) / 8, 0, { steps: 8, force: true });
        }}><PixelText text={String.fromCharCode(ICON.left)} size={1} color="var(--dim)" decorative /></button>
        <span class="pname" aria-live="polite"><PixelText text={names[v + 1] ?? 'OWN'} size={1} color={v >= 0 ? hex(HOME_HUES[pk.kind]) : 'var(--faint)'} glow={v >= 0} /></span>
        <button type="button" aria-label="{pk.label} patch: next" onclick={(e) => {
          actions.patchKind(pk.kind, v >= 7 ? -1 : v + 1);
          actions.blip(e.currentTarget, (ui.kindPatch[pk.kind] + 1) / 8, 0, { steps: 8, force: true });
        }}><PixelText text={String.fromCharCode(ICON.right)} size={1} color="var(--dim)" decorative /></button>
      </span>
    </div>
  {/each}
</div>

<div class="sec"><PixelText text="MACHINE" size={1} color="var(--gold)" /></div>
<Toggle label="Speaker voicing" note="Small speakers" on={ui.settings.speakerVoicing} onchange={(v) => actions.setSettings({ speakerVoicing: v })} />
<Toggle label="X-Ray" hue={0x7dffcf} on={ui.xray} onchange={(v) => (ui.xray = v)} />
<Toggle label="Bare" hue={0x9fd8ff} note="Hide everything. Tap the top edge to return" on={false} onchange={(v) => actions.setBare(v)} />
<div class="stress" class:on={ui.stress}>
  <PadButton
    wide
    label={ui.stress ? 'Stressing' : 'Stress'}
    sub={ui.stress ? 'Damage at Rot rate' : 'Press and hold'}
    aria="Stress: hold to damage memory at stage 3 rate"
    hue={0xff7a2a}
    active={ui.stress}
    silent
    onpress={() => {
      ui.stress = true;
      actions.send(Intent.stress, 1);
    }}
    onrelease={() => {
      ui.stress = false;
      actions.send(Intent.stress, 0);
    }}
  />
</div>

<button type="button" class="sec fold" aria-label="Hack Library" aria-expanded={hackOpen} onclick={() => (hackOpen = !hackOpen)}>
  <PixelText text="HACK LIBRARY" size={1} color="var(--gold)" decorative />
  <PixelText text="{hacks.length} TRICKS {hackOpen ? '-' : '+'}" size={1} color="var(--faint)" decorative />
</button>
{#if hackOpen}
  <ul class="hacks" aria-label="Hack Library">
    {#each hacks as h (h.name)}
      <li>
        <PixelText text={h.name.toUpperCase()} size={1} color="var(--ink)" />
        <span class="hnote">{h.note}</span>
      </li>
    {/each}
  </ul>
{/if}

<button type="button" class="service" onclick={() => (ui.settingsOpen = true)}>
  <PixelText text={String.fromCharCode(ICON.service)} size={1} color="var(--gold)" decorative />
  <PixelText text="SERVICE MENU" size={1} color="var(--ink)" />
</button>

<style>
  /* ── bay ── */
  .board {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    padding: 10px 8px 8px;
    border-radius: 3px;
    background:
      radial-gradient(circle at 1px 1px, rgba(150, 180, 255, 0.09) 1px, transparent 1.5px) 0 0 / 8px 8px,
      linear-gradient(180deg, #08110d, #050807);
    box-shadow:
      inset 0 0 0 1px rgba(120, 200, 160, 0.12),
      inset 0 2px 8px rgba(0, 0, 0, 0.8);
    position: relative;
  }
  /* Socket 24: a faint empty footprint in the right margin, and one trace that leaves the board. */
  .s24 {
    position: absolute;
    right: 2px;
    top: 50%;
    width: 5px;
    height: 9px;
    margin-top: -5px;
    box-shadow: inset 0 0 0 1px rgba(169, 200, 255, 0.18);
    pointer-events: none;
  }
  .s24-trace {
    position: absolute;
    left: 5px;
    top: 6px;
    width: 12px;
    height: 1px;
    background: linear-gradient(90deg, rgba(169, 200, 255, 0.16), rgba(169, 200, 255, 0));
  }
  .socket {
    all: unset;
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 7px;
    padding: 6px 0 4px;
    border-radius: 2px;
    cursor: pointer;
  }
  /* Sound sockets can be dragged sideways onto each other (SWAP); the panel still scrolls up and down. */
  .socket {
    touch-action: pan-y;
  }
  .socket.lifted {
    z-index: 2;
    opacity: 0.85;
  }
  .socket.target {
    box-shadow:
      0 0 0 1px var(--hue),
      0 0 10px color-mix(in srgb, var(--hue) 45%, transparent);
  }
  .socket.sel {
    background: color-mix(in srgb, var(--hue) 7%, transparent);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--hue) 35%, transparent);
  }
  .pkg {
    position: relative;
    width: 58px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: linear-gradient(180deg, #1a1d24, #0c0e12);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.07),
      0 0 0 1px #000,
      0 0 calc(var(--glow) * 18px) color-mix(in srgb, var(--hue) calc(var(--glow) * 80%), transparent);
  }
  /* DIP legs */
  .pkg::before,
  .pkg::after {
    content: '';
    position: absolute;
    left: 5px;
    right: 5px;
    height: 3px;
    background: repeating-linear-gradient(90deg, #8d96a8 0 3px, transparent 3px 7px);
    opacity: 0.55;
  }
  .pkg::before {
    top: -3px;
  }
  .pkg::after {
    bottom: -3px;
  }
  .empty .pkg {
    background: repeating-linear-gradient(45deg, #07090e 0 3px, #0b0e15 3px 6px);
    box-shadow: inset 0 0 0 1px rgba(150, 180, 255, 0.12);
  }
  .empty .pkg::before,
  .empty .pkg::after {
    opacity: 0.15;
  }
  .waiting .pkg {
    animation: wait 0.6s steps(2, jump-none) infinite;
  }
  @keyframes wait {
    50% {
      box-shadow:
        0 0 0 1px var(--hue),
        0 0 10px color-mix(in srgb, var(--hue) 40%, transparent);
    }
  }
  .pin {
    position: absolute;
    top: 3px;
    right: 6px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--hue);
    box-shadow: 0 0 5px var(--hue);
  }
  /* Two rows of seven (28): the row label (I, II) at the left, then the packages. Where seven won't fit at their
     smallest, a row scrolls sideways and snaps to a package; it never widens the panel. */
  .tray {
    display: grid;
    gap: 4px;
    --pkg-min: 28px;
  }
  .trow {
    display: grid;
    grid-template-columns: 12px minmax(0, 1fr);
    align-items: center;
    gap: 4px;
  }
  .rlabel {
    display: grid;
    place-items: center;
  }
  .rchips {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(var(--pkg-min), 1fr);
    gap: 4px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
    /* Room for the packages' 1 px outlines and the focus ring inside the scroller. */
    padding: 2px 1px;
  }
  .rchips::-webkit-scrollbar {
    display: none;
  }
  .rchips > .chip {
    scroll-snap-align: start;
  }
  .chip {
    all: unset;
    height: 30px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: #07090e;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.07);
    cursor: default;
  }
  .chip.built {
    cursor: pointer;
    background: linear-gradient(180deg, #161a23, #0b0d12);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.07),
      0 0 0 1px rgba(150, 180, 255, 0.2),
      0 2px 0 #04050a;
  }
  .chip.built:active {
    transform: translateY(2px);
  }
  /* A second-row socket nothing has been fitted to yet (28): just its outline, drawn in the line colour, with its
     three letters. Not seatable; it can still be focused to read its part number. */
  .chip.unfit {
    background: transparent;
    box-shadow: none;
    outline: 1px dashed var(--line);
    outline-offset: -1px;
  }
  .chip.in {
    box-shadow:
      inset 0 0 10px color-mix(in srgb, var(--hue) 25%, transparent),
      0 0 0 1px color-mix(in srgb, var(--hue) 80%, transparent);
  }
  .chip.pend {
    animation: wait 0.6s steps(2, jump-none) infinite;
  }
  :global(.calm) .chip.pend,
  :global(.calm) .waiting .pkg {
    animation: none;
  }
  .chip:focus-visible,
  .socket:focus-visible,
  .fold:focus-visible,
  .pstep button:focus-visible {
    outline: 1px dashed var(--focus);
  }
  /* On a narrow phone the four buttons (Pin, Swap, Eject, Datasheet) drop under the chip's name and wrap. */
  .detail {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-height: 46px;
    /* The panel body is a flex column: without this, a wrapped row would be squeezed back to 46 px and overlap. */
    flex: none;
  }
  .dl {
    flex: 1 1 140px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .dr {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px;
    margin-left: auto;
    max-width: 100%;
  }
  .console {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 10px;
    border-radius: 2px;
    border: 1px solid rgba(255, 233, 168, 0.14);
    background: linear-gradient(90deg, rgba(255, 233, 168, 0.04), transparent);
  }

  /* ── meters ── */
  .meters {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .meter {
    display: grid;
    grid-template-columns: 64px 1fr 64px;
    align-items: center;
    gap: 8px;
  }
  .meter > :global(:last-child) {
    justify-self: end;
  }
  .units,
  .stages {
    display: flex;
    gap: 2px;
  }
  .u,
  .st {
    flex: 1;
    height: 6px;
    background: rgba(150, 180, 255, 0.1);
  }
  .u.held {
    background: var(--cyan);
    box-shadow: 0 0 4px rgba(63, 242, 255, 0.6);
  }
  .bar {
    position: relative;
    height: 4px;
    background: rgba(150, 180, 255, 0.1);
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--cyan);
    box-shadow: 0 0 6px var(--cyan);
    transition: width 0.3s;
  }
  .bar span.hot {
    background: var(--ember);
    box-shadow: 0 0 6px var(--ember);
  }
  .bar i {
    position: absolute;
    top: -3px;
    width: 1px;
    height: 10px;
    background: rgba(214, 236, 255, 0.5);
    transition: left 0.3s;
  }
  .st.lit {
    background: rgba(255, 178, 46, 0.75);
  }
  .st.crush {
    background: var(--ember);
    box-shadow: 0 0 6px var(--ember);
  }
  .sec {
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
  }
  .rule {
    height: 1px;
    margin-bottom: -6px;
    background: rgba(150, 180, 255, 0.08);
  }

  /* ── mix ── */
  .mixer {
    display: flex;
    flex-direction: column;
  }
  .mix {
    display: grid;
    grid-template-columns: 46px 1fr 30px;
    align-items: center;
    gap: 6px;
    transition: opacity 0.25s;
  }
  .mix.muted .lvl {
    opacity: 0.4;
  }
  .mute {
    all: unset;
    width: 30px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.16);
    cursor: pointer;
  }
  .mute.on {
    box-shadow:
      0 0 0 1px var(--ember),
      0 0 8px rgba(255, 122, 42, 0.4);
  }
  .mute:focus-visible,
  .service:focus-visible {
    outline: 1px dashed var(--focus);
  }

  /* ── patches ── */
  .patches {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 10px;
  }
  .prow {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .kdot {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--k);
    box-shadow: 0 0 4px var(--k);
  }
  .pstep {
    margin-left: auto;
    display: flex;
    align-items: center;
  }
  .pstep button {
    all: unset;
    width: 22px;
    height: 26px;
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .pname {
    min-width: 42px;
    display: grid;
    place-items: center;
  }

  /* ── stress ── */
  .stress {
    display: flex;
  }
  .stress.on {
    filter: drop-shadow(0 0 6px rgba(255, 122, 42, 0.45));
  }

  /* ── hack library ── */
  .fold {
    all: unset;
    display: flex;
    justify-content: space-between;
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
    cursor: pointer;
  }
  .hacks {
    list-style: none;
    margin: -4px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .hacks li {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .hnote {
    font-size: calc(10px * var(--glyph-scale, 1));
    line-height: 1.35;
    color: var(--faint);
  }
  .service {
    all: unset;
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 10px;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.16);
    cursor: pointer;
  }
  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    .patches {
      grid-template-columns: 1fr;
    }
    .mute,
    .pstep button {
      min-width: 44px;
      height: 44px;
    }
    /* Seven chips across a landscape panel: 44 px each, with whatever gap is left over. */
    .chip {
      height: 44px;
    }
    .tray {
      --pkg-min: 44px;
    }
    .mix {
      grid-template-columns: 46px 1fr 44px;
    }
    .service,
    .fold {
      min-height: 44px;
    }
  }
</style>
