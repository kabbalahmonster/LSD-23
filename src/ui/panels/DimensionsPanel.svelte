<!--
  Dimensions (06): the 23 slots (Style name and palette; tap to load), the Threshold pair (the
  Threshold macro morphs A → B), the Visitor cast, Cartridges (save, load, share, open a file;
  each with generated label art, a catalogue number and its warranty) and audio export.
-->
<script lang="ts">
  import { ui, actions } from '../state.svelte';
  import { Intent } from '../../core/protocol';
  import { DIMENSIONS, dimensionBySlot } from '../../data/dimensions';
  import { STYLES } from '../../data/styles';
  import PixelText from '../font/PixelText.svelte';
  import PadButton from '../controls/PadButton.svelte';
  import CartLabel from '../controls/CartLabel.svelte';
  import { ICON } from '../font/charrom';
  import { hex } from '../physics';
  import { pad2, clock } from '../groove';
  import { warrantyLine, catalogueOf } from '../label';
  import { listLibrary, saveToLibrary, shareCartridge, saveFile, browserShareEnv, readCartridgeFile, type LibraryEntry, TITLE_MAX } from '../cartridges';
  import { deleteCartridge } from '../../storage/db';
  import { cartridgeFits, CartridgeError, type Cartridge } from '../../storage/cartridge';

  /** Visitor cast in the order of 12 (Fnord is not listed: the system's own tools can't list it). */
  const CAST = ['Saucer', 'Surveyor', 'Swarm', 'Mimic', 'Gardener', 'Hive', 'Oracle', 'Parasite'];
  const REC_CAP_MS = 23 * 60 * 1000;
  const styleName = (slot: number): string => STYLES[dimensionBySlot(slot).styleId]?.name ?? '';

  let focusSlot = $state<number | null>(null);
  /** Threshold pick mode: tapping a slot assigns that end instead of loading. */
  let picking = $state<'a' | 'b' | null>(null);
  const shown = $derived(dimensionBySlot(focusSlot ?? ui.dimension));
  const pairA = $derived(ui.thresholdA || ui.dimension);
  const pairB = $derived(ui.thresholdB);

  // The Deck's Threshold has no B to go to, and sent the player here to choose one.
  let slotsEl: HTMLElement | undefined = $state();
  $effect(() => {
    if (!ui.pickThresholdB) return;
    ui.pickThresholdB = false;
    picking = 'b';
    const body = slotsEl?.closest('.body');
    if (body) body.scrollTop = 0; // The slots, and the bar saying what to do with them. The panel may still be sliding in.
  });

  function load(slot: number, el: HTMLElement): void {
    const r = el.getBoundingClientRect();
    const pan = ((r.left + r.width / 2) / innerWidth) * 2 - 1;
    if (picking) {
      const a = picking === 'a' ? slot : pairA;
      const b = picking === 'b' ? slot : pairB;
      ui.thresholdA = a;
      ui.thresholdB = b;
      actions.send(Intent.setThresholdPair, a, b);
      picking = null;
      actions.blip(el, (slot - 1) / 22, pan, { steps: 14, force: true });
      return;
    }
    if (ui.dimension === slot) return;
    ui.dimension = slot;
    actions.send(Intent.loadDimension, slot);
    actions.blip(el, (slot - 1) / 22, pan, { steps: 14, force: true });
  }

  // ── Cartridges ──
  let title = $state('');
  let library = $state<LibraryEntry[]>([]);
  let note = $state('');
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  let busy = $state(false);
  let confirmKey = $state('');
  let fileInput: HTMLInputElement | undefined = $state();

  function say(t: string): void {
    note = t;
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => (note = ''), 3200);
  }
  async function refresh(): Promise<void> {
    try {
      library = await listLibrary();
    } catch {
      library = [];
    }
  }
  $effect(() => {
    void refresh();
  });

  const TOO_BIG = 'TOO MUCH UNIVERSE FOR ONE CARTRIDGE. REMOVE A GHOST.';
  async function current(): Promise<Cartridge | null> {
    let c: Cartridge | null;
    try {
      c = await actions.saveCart(title);
    } catch (e) {
      say(e instanceof CartridgeError ? TOO_BIG : 'THE MACHINE DID NOT ANSWER. TRY AGAIN.'); // Validation refused it, or the Sim is busy.
      return null;
    }
    if (!c) say('NO CARTRIDGE IN THE SLOT');
    else if (!cartridgeFits(c)) {
      say(TOO_BIG);
      return null;
    }
    return c;
  }
  async function save(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const c = await current();
      if (!c) return;
      const key = await saveToLibrary(c);
      if (!key) return say('THE SHELF REFUSED. USE TO FILE INSTEAD.');
      title = '';
      say(`SAVED AS ${c.label.catalogue}`);
      await refresh();
    } finally {
      busy = false;
    }
  }
  /** The link, shown when it couldn't be sent for the player: never a dead end, never a silent one. */
  let linkShown = $state<{ url: string; line: string } | null>(null);
  let linkCart: Cartridge | null = null;
  async function share(c?: Cartridge | null): Promise<void> {
    if (busy) return;
    busy = true;
    linkShown = null;
    try {
      const cart = c ?? (await current());
      if (!cart) return;
      const r = await shareCartridge(cart, browserShareEnv());
      const far = r.reach === 'network' ? ' SAME NETWORK ONLY.' : '';
      if (r.result === 'copied') say(`LINK COPIED.${far}`);
      else if (r.result === 'shared') say(`LINK SENT.${far}`);
      else if (r.result === 'file') say('TOO BIG FOR A LINK. FILE SAVED.');
      else if (r.result === 'failed') say('TOO BIG TO SHIP');
      else if (r.result === 'cancelled') say('NOT SENT');
      else if (r.url) {
        linkCart = cart;
        linkShown = { url: r.url, line: r.result === 'local' ? 'THIS ADDRESS ONLY REACHES THIS MACHINE. SEND THE FILE, OR OPEN THE UNIT BY ITS NETWORK ADDRESS.' : 'THE CLIPBOARD REFUSED. COPY THE LINE BY HAND.' };
      }
    } finally {
      busy = false;
    }
  }
  async function toFile(c?: Cartridge | null): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const cart = c ?? (await current());
      if (!cart) return;
      say(saveFile(cart) ? 'FILE SAVED' : 'TOO BIG TO SHIP');
    } finally {
      busy = false;
    }
  }
  function insert(e: LibraryEntry): void {
    actions.loadCart(e.cart);
    say(`INSERTED ${e.cart.label.catalogue || catalogueOf(e.cart)}`);
  }
  async function remove(e: LibraryEntry): Promise<void> {
    if (confirmKey !== e.key) {
      confirmKey = e.key;
      setTimeout(() => confirmKey === e.key && (confirmKey = ''), 2600);
      return;
    }
    confirmKey = '';
    await deleteCartridge(e.key);
    await refresh();
  }
  async function openFile(ev: Event): Promise<void> {
    const input = ev.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    try {
      const c = await readCartridgeFile(f);
      actions.loadCart(c);
      say(`INSERTED ${c.label.catalogue || catalogueOf(c)}`);
    } catch {
      actions.showFault('cartridge');
    }
  }

  // ── Audio export ──
  let now = $state(performance.now());
  $effect(() => {
    if (!ui.recording) return;
    const t = setInterval(() => {
      now = performance.now();
      if (now - ui.recordStart >= REC_CAP_MS) void record(false);
    }, 250);
    return () => clearInterval(t);
  });
  async function record(on: boolean): Promise<void> {
    const ok = await actions.record(on);
    if (!ok) say('NO SOUND BUS YET. TOUCH THE VOID FIRST.');
    else if (!on) say('WAV SAVED');
  }
</script>

<div class="now" aria-live="polite">
  <PixelText text={pad2(shown.slot)} size={2} color={hex(shown.palette.accent)} glow decorative />
  <div class="meta">
    <PixelText text={shown.name.toUpperCase()} size={1} color="var(--ink)" glow />
    <PixelText text={styleName(shown.slot).toUpperCase()} size={1} color="var(--faint)" />
  </div>
</div>

{#if picking}
  <div class="pickbar" role="status">
    <PixelText text="PICK A SLOT FOR {picking.toUpperCase()}" size={1} color="#b18cff" glow />
    <button type="button" class="tx" onclick={() => (picking = null)}><PixelText text="CANCEL" size={1} color="var(--dim)" /></button>
  </div>
{/if}

<div class="slots" class:picking bind:this={slotsEl} role="group" aria-label="Dimension slots">
  {#each DIMENSIONS as d (d.slot)}
    {@const on = ui.dimension === d.slot}
    <button
      type="button"
      class:on
      style="--acc:{hex(d.palette.accent)};--tint:{hex(d.palette.tint)}"
      aria-pressed={on}
      aria-label="Dimension {d.slot}: {d.name}, {styleName(d.slot)}{picking ? `: set as Threshold ${picking.toUpperCase()}` : ''}"
      onclick={(e) => load(d.slot, e.currentTarget)}
      onpointerenter={() => (focusSlot = d.slot)}
      onpointerleave={() => (focusSlot = null)}
      onfocus={() => (focusSlot = d.slot)}
      onblur={() => (focusSlot = null)}
    >
      <span class="top">
        <PixelText text={pad2(d.slot)} size={1} color={on ? hex(d.palette.accent) : 'var(--ink)'} glow={on} decorative />
        {#if pairA === d.slot || pairB === d.slot}
          <span class="ab"><PixelText text={pairA === d.slot && pairB === d.slot ? 'AB' : pairA === d.slot ? 'A' : 'B'} size={1} color="#b18cff" decorative /></span>
        {/if}
      </span>
      <span class="sname"><PixelText text={styleName(d.slot).toUpperCase().replace(' / ', '/')} size={1} color={on ? 'var(--ink)' : 'var(--dim)'} decorative /></span>
      <span class="swatch"><i></i></span>
    </button>
  {/each}
</div>

<div class="sec"><PixelText text="THRESHOLD" size={1} color="var(--gold)" /></div>
<div class="pair">
  <button type="button" class="end" class:pick={picking === 'a'} style="--acc:{hex(dimensionBySlot(pairA).palette.accent)}" aria-label="Threshold A: Dimension {pairA}. Change" onclick={() => (picking = picking === 'a' ? null : 'a')}>
    <PixelText text="A {pad2(pairA)}" size={1} color="var(--ink)" decorative />
  </button>
  <span class="wire" role="img" aria-label="Threshold at {Math.round(ui.macros[3] * 100)} percent" style="--t:{ui.macros[3]}"><i></i></span>
  <button type="button" class="end" class:pick={picking === 'b'} class:unset={!pairB} style="--acc:{pairB ? hex(dimensionBySlot(pairB).palette.accent) : 'transparent'}" aria-label={pairB ? `Threshold B: Dimension ${pairB}. Change` : 'Threshold B: choose a Dimension'} onclick={() => (picking = picking === 'b' ? null : 'b')}>
    <PixelText text={pairB ? `B ${pad2(pairB)}` : 'B --'} size={1} color={pairB ? 'var(--ink)' : 'var(--faint)'} decorative />
  </button>
</div>
<div class="pairnames">
  <PixelText text={dimensionBySlot(pairA).name.toUpperCase()} size={1} color="var(--faint)" decorative />
  <PixelText text={pairB ? dimensionBySlot(pairB).name.toUpperCase() : 'NOTHING TO CROSS TO. CHOOSE A B'} size={1} color={pairB ? 'var(--faint)' : 'var(--dim)'} decorative />
</div>

<div class="sec"><PixelText text="VISITOR CAST" size={1} color="var(--gold)" /></div>
<div class="cast" role="group" aria-label="Visitor cast">
  {#each CAST as name, i (name)}
    {@const seen = (ui.visitorSeen & (1 << i)) !== 0}
    {@const on = seen && (ui.visitorMask & (1 << i)) !== 0}
    <button
      type="button"
      class="vis"
      class:on
      class:unseen={!seen}
      role="switch"
      aria-checked={on}
      aria-disabled={!seen}
      aria-label={seen ? `${name}: ${on ? 'invited' : 'kept out'}` : 'Not yet seen'}
      onclick={(e) => {
        if (!seen) return;
        const next = !on;
        ui.visitorMask = next ? ui.visitorMask | (1 << i) : ui.visitorMask & ~(1 << i);
        actions.send(Intent.setVisitorEnabled, i, next ? 1 : 0);
        actions.blip(e.currentTarget, next ? 0.79 : 0.5, 0, { force: true });
      }}
    >
      <span class="lamp"></span>
      <PixelText text={seen ? name.toUpperCase() : 'NOT YET SEEN'} size={1} color={!seen ? 'var(--line)' : on ? 'var(--ink)' : 'var(--faint)'} decorative />
    </button>
  {/each}
</div>

<div class="sec"><PixelText text="CARTRIDGES" size={1} color="var(--gold)" /></div>
<div class="saverow">
  <input
    class="title"
    type="text"
    maxlength={TITLE_MAX}
    placeholder="TITLE"
    aria-label="Cartridge title"
    autocomplete="off"
    spellcheck="false"
    bind:value={title}
    onkeydown={(e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void save();
    }}
  />
  <PadButton label="Save" aria="Save this universe as a Cartridge" hue={0x9dff3a} pending={busy} ontap={() => void save()} />
</div>
<div class="cartkeys">
  <PadButton wide label="Share" aria="Share this universe as a link" hue={0x3ff2ff} ontap={() => void share()} />
  <PadButton wide label="To file" aria="Save as a .lsd23 file" hue={0xffe9a8} ontap={() => void toFile()} />
  <PadButton wide label="Open file" aria="Open a .lsd23 file" hue={0xffe9a8} ontap={() => fileInput?.click()} />
  <input bind:this={fileInput} class="file" type="file" accept=".lsd23,application/json,application/x-lsd23+json" tabindex="-1" aria-hidden="true" onchange={openFile} />
</div>
{#if note}<div class="note" role="status"><PixelText text={note} size={1} color="var(--cyan)" glow /></div>{/if}
{#if linkShown}
  <div class="linkbox" role="alert">
    <span class="linkline">{linkShown.line}</span>
    <input
      class="title link"
      type="text"
      readonly
      value={linkShown.url}
      aria-label="Share link"
      onfocus={(e) => e.currentTarget.select()}
      onclick={(e) => e.currentTarget.select()}
    />
    <div class="cartkeys">
      <PadButton wide label="To file" aria="Save this share as a .lsd23 file" hue={0xffe9a8} ontap={() => void toFile(linkCart)} />
      <PadButton wide label="Dismiss" aria="Dismiss the link" hue={0x9fd8ff} ontap={() => (linkShown = null)} />
    </div>
  </div>
{/if}

{#if library.length}
  <ul class="lib" aria-label="Saved Cartridges">
    {#each library as e (e.key)}
      <li>
        <button type="button" class="ins" aria-label="Insert {e.cart.label.title || catalogueOf(e.cart)}" onclick={() => insert(e)}>
          <CartLabel cart={e.cart} />
          <span class="ctext">
            <PixelText text={(e.cart.label.title || catalogueOf(e.cart)).toUpperCase()} size={1} color="var(--ink)" />
            <PixelText text="{catalogueOf(e.cart)}  {pad2(e.cart.dimension.slot)}" size={1} color="var(--dim)" decorative />
            <span class="warr">{warrantyLine(e.cart)}</span>
          </span>
        </button>
        <span class="cact">
          <button type="button" class="gb" aria-label="Share {e.cart.label.title || catalogueOf(e.cart)}" onclick={() => void share(e.cart)}>
            <PixelText text={String.fromCharCode(ICON.right)} size={1} color="var(--dim)" decorative />
          </button>
          <button type="button" class="gb" class:arm={confirmKey === e.key} aria-label={confirmKey === e.key ? 'Confirm delete' : `Delete ${e.cart.label.title || catalogueOf(e.cart)}`} onclick={() => void remove(e)}>
            <PixelText text={String.fromCharCode(ICON.cross)} size={1} color={confirmKey === e.key ? 'var(--ember)' : 'var(--dim)'} decorative />
          </button>
        </span>
      </li>
    {/each}
  </ul>
{:else}
  <div class="emptylib"><PixelText text="NO CARTRIDGES ON THE SHELF" size={1} color="var(--faint)" /></div>
{/if}

<div class="sec"><PixelText text="AUDIO EXPORT" size={1} color="var(--gold)" /></div>
<div class="rec" class:on={ui.recording}>
  <span class="reclamp"></span>
  <PixelText text={ui.recording ? clock(now - ui.recordStart) : '00:00'} size={2} color={ui.recording ? '#ff4a4a' : 'var(--faint)'} glow={ui.recording} />
  <span class="recmeta"><PixelText text={ui.recording ? 'AFTER THE LIMITER' : 'WAV  23 MIN MAX'} size={1} color="var(--faint)" /></span>
  <PadButton label={ui.recording ? 'Stop' : 'Record'} aria={ui.recording ? 'Stop recording and save WAV' : 'Start recording audio'} hue={0xff4a4a} active={ui.recording} ontap={() => void record(!ui.recording)} />
</div>

<style>
  .now {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 30px;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .sec {
    padding-top: 6px;
    border-top: 1px solid rgba(150, 180, 255, 0.08);
  }
  .pickbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: -6px;
  }
  .tx {
    all: unset;
    padding: 4px 6px;
    cursor: pointer;
  }

  /* ── slots ── */
  .slots {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
  }
  .slots button {
    all: unset;
    position: relative;
    box-sizing: border-box;
    min-height: 44px;
    padding: 6px 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    border-radius: 2px;
    overflow: hidden;
    background: linear-gradient(180deg, color-mix(in srgb, var(--tint) 75%, #0a0d14), #07090e);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.06),
      0 0 0 1px rgba(150, 180, 255, 0.12),
      0 2px 0 #04050a;
    cursor: pointer;
    transition:
      transform 0.07s,
      box-shadow 0.2s;
  }
  .slots button:active {
    transform: translateY(2px);
  }
  .slots.picking button {
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.06),
      0 0 0 1px rgba(177, 140, 255, 0.35),
      0 2px 0 #04050a;
  }
  .top {
    display: flex;
    align-items: center;
  }
  .ab {
    position: absolute;
    top: 6px;
    right: 6px;
    line-height: 0;
  }
  .sname {
    white-space: nowrap;
    overflow: hidden;
  }
  .swatch {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 3px;
    background: var(--tint);
  }
  .swatch i {
    position: absolute;
    right: 0;
    top: 0;
    bottom: 0;
    width: 45%;
    background: var(--acc);
    opacity: 0.55;
  }
  .slots button.on {
    transform: translateY(1px);
    box-shadow:
      inset 0 0 14px color-mix(in srgb, var(--acc) 28%, transparent),
      0 0 0 1px color-mix(in srgb, var(--acc) 80%, transparent),
      0 1px 0 #04050a;
  }
  .slots button.on .swatch i {
    opacity: 1;
    box-shadow: 0 0 6px var(--acc);
  }
  .slots button:focus-visible,
  .end:focus-visible,
  .vis:focus-visible,
  .gb:focus-visible,
  .ins:focus-visible,
  .tx:focus-visible,
  .title:focus-visible {
    outline: 1px dashed var(--focus);
  }

  /* ── threshold ── */
  .pair {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .end {
    all: unset;
    padding: 7px 8px;
    border-radius: 2px;
    cursor: pointer;
    box-shadow:
      inset 0 -2px 0 var(--acc),
      0 0 0 1px rgba(138, 77, 255, 0.5);
  }
  .end.unset {
    box-shadow: none;
    outline: 1px dashed rgba(177, 140, 255, 0.6);
    outline-offset: -1px;
  }
  @media (pointer: coarse) {
    .end {
      display: grid;
      place-items: center;
      min-height: 30px;
      min-width: 44px;
    }
  }
  .end.pick {
    animation: pick 0.9s steps(2, jump-none) infinite;
  }
  @keyframes pick {
    50% {
      box-shadow:
        0 0 0 1px #b18cff,
        0 0 10px rgba(177, 140, 255, 0.5);
    }
  }
  :global(.calm) .end.pick {
    animation: none;
    box-shadow: 0 0 0 1px #b18cff;
  }
  .wire {
    position: relative;
    flex: 1;
    height: 2px;
    background: linear-gradient(90deg, rgba(138, 77, 255, 0.5), rgba(138, 77, 255, 0.15));
  }
  .wire i {
    position: absolute;
    top: -3px;
    left: calc(var(--t) * 100% - 4px);
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #8a4dff;
    box-shadow: 0 0 6px #8a4dff;
  }
  .pairnames {
    display: flex;
    justify-content: space-between;
    margin-top: -6px;
  }

  /* ── cast ── */
  .cast {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px 10px;
  }
  .vis {
    all: unset;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 28px;
    cursor: pointer;
  }
  .vis.unseen {
    cursor: default;
  }
  .lamp {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: rgba(150, 180, 255, 0.14);
    transition:
      background-color 0.25s,
      box-shadow 0.25s;
  }
  .vis.on .lamp {
    background: #9dff3a;
    box-shadow:
      0 0 4px #9dff3a,
      0 0 10px rgba(157, 255, 58, 0.5);
  }
  .vis.unseen .lamp {
    background: transparent;
    box-shadow: inset 0 0 0 1px rgba(150, 180, 255, 0.12);
  }

  /* ── cartridges ── */
  .saverow,
  .cartkeys {
    display: flex;
    gap: 6px;
  }
  .title {
    all: unset;
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    height: 32px;
    padding: 0 10px;
    border-radius: 2px;
    background: #05070b;
    box-shadow:
      inset 0 1px 3px rgba(0, 0, 0, 0.9),
      0 0 0 1px rgba(150, 180, 255, 0.16);
    color: var(--ink);
    font: calc(11px * var(--glyph-scale, 1)) / 1 ui-monospace, 'SFMono-Regular', Menlo, monospace;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    user-select: text;
    -webkit-user-select: text;
    pointer-events: auto;
  }
  .title::placeholder {
    color: var(--faint);
  }
  .file {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
  .note {
    margin-top: -6px;
  }
  .linkbox {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(255, 233, 168, 0.35);
  }
  .linkline {
    font-size: calc(10px * var(--glyph-scale, 1));
    letter-spacing: 0.08em;
    line-height: 1.45;
    color: var(--gold);
  }
  .link {
    flex: none;
    width: 100%;
    height: 44px;
    text-transform: none;
    letter-spacing: 0;
  }
  .lib {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .lib li {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .ins {
    all: unset;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 4px 4px 4px;
    border-radius: 2px;
    cursor: pointer;
  }
  .ins:hover {
    background: rgba(150, 180, 255, 0.04);
  }
  .ins:active {
    transform: translateY(1px);
  }
  .ctext {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    overflow: hidden;
  }
  .warr {
    font-size: calc(9px * var(--glyph-scale, 1));
    letter-spacing: 0.06em;
    line-height: 1.35;
    color: var(--faint);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .cact {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .gb {
    all: unset;
    width: 28px;
    height: 22px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    box-shadow: 0 0 0 1px rgba(150, 180, 255, 0.14);
    cursor: pointer;
  }
  .gb.arm {
    box-shadow:
      0 0 0 1px var(--ember),
      0 0 8px rgba(255, 122, 42, 0.4);
  }
  .emptylib {
    padding: 10px;
    border: 1px dashed rgba(150, 180, 255, 0.14);
    border-radius: 2px;
    display: grid;
    place-items: center;
  }

  /* A finger needs more room than a cursor (Rule 11). */
  @media (pointer: coarse) {
    .title {
      height: 44px;
    }
    .vis,
    .end,
    .tx {
      min-height: 44px;
      box-sizing: border-box;
    }
    .end,
    .tx {
      display: grid;
      place-items: center;
      min-width: 44px;
    }
    .cact {
      flex-direction: row;
    }
    .gb {
      width: 44px;
      height: 44px;
    }
  }

  /* ── export ── */
  .rec {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .recmeta {
    flex: 1;
  }
  .reclamp {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: rgba(255, 74, 74, 0.18);
  }
  .rec.on .reclamp {
    background: #ff4a4a;
    box-shadow: 0 0 6px #ff4a4a;
    animation: tally 1s steps(2, jump-none) infinite;
  }
  @keyframes tally {
    50% {
      opacity: 0.35;
    }
  }
  :global(.calm) .rec.on .reclamp {
    animation: none;
  }
</style>
