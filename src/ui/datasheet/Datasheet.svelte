<!--
  The datasheet browser (D54): every built chip's sheet, generated from its data (sheet.ts), on paper, over the world.
  Not modal: the world keeps running and the music never stops. Escape or CLOSE removes it at once.
  Lazy-loaded by open.ts. Keyboard: Tab through, Escape closes, the index's buttons pick a chip; [ and ] step.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import PixelText from '../font/PixelText.svelte';
  import { ui } from '../state.svelte';
  import type { ChipKind } from '../bay';
  import { SOUND_CHIPS, VIDEO_CHIPS, chipAbbr } from '../bay';
  import { buildSheet, builtSheets, hx, n, type Sheet } from './sheet';

  interface Props {
    kind: ChipKind;
    id: number;
    onclose: () => void;
  }
  let { kind, id, onclose }: Props = $props();

  const refs = builtSheets();
  const SHELVES: readonly ChipKind[] = ['sound', 'video'];
  // svelte-ignore state_referenced_locally
  let at = $state(Math.max(0, refs.findIndex((r) => r.kind === kind && r.id === id)));
  const cache = new Map<number, Sheet | null>();
  const sheet = $derived.by(() => {
    if (!cache.has(at)) cache.set(at, buildSheet(refs[at].kind, refs[at].id));
    return cache.get(at)!;
  });

  let paper: HTMLElement | undefined = $state();
  let title: HTMLElement | undefined = $state();

  $effect(() => {
    queueMicrotask(() => title?.focus({ preventScroll: true }));
  });

  async function go(i: number): Promise<void> {
    at = (i + refs.length) % refs.length;
    await tick();
    paper?.scrollTo({ top: 0 });
    title?.focus({ preventScroll: true });
  }

  function key(e: KeyboardEvent): void {
    // The sheet has the keyboard while it's focused: nothing reaches the world's keys or the panels' Escape.
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      onclose();
    } else if (e.key === '[' || e.key === ']') {
      e.preventDefault();
      void go(at + (e.key === ']' ? 1 : -1));
    }
  }

  const seated = (k: ChipKind, chip: number): boolean => (k === 'sound' ? ui.chipA === chip || ui.chipB === chip : ui.video === chip);
  const infoOf = (k: ChipKind, chip: number) => (k === 'sound' ? SOUND_CHIPS : VIDEO_CHIPS).find((c) => c.id === chip)!;

  // ── Package drawing (DIP, pins down both sides, pin 1 by the notch) ──
  const PIN_W = 26;
  const pkg = $derived.by(() => {
    const pins = sheet?.pins ?? [];
    const side = Math.ceil(pins.length / 2);
    const h = side * PIN_W + 24;
    return { side, h, left: pins.slice(0, side), right: pins.slice(side).reverse() };
  });

  // ── Memory map bar ──
  const MAP_W = 600;
  const mapX = (a: number): number => (sheet ? (a / sheet.map.total) * MAP_W : 0);
  /** Region start digits along the bar, skipping any too close to the last one drawn. */
  const mapTicks = $derived.by(() => {
    const out: { x: number; text: string }[] = [];
    for (const r of sheet?.map.regions ?? []) {
      const x = mapX(r.start);
      if (out.length && x - out[out.length - 1].x < 18) continue;
      out.push({ x, text: hx(r.start).slice(1, 2) });
    }
    return out;
  });

  const pinsLabel = $derived(sheet ? `${n(sheet.pins.length)}-pin package marked ${sheet.part}. Pins 1 to ${n(sheet.pins.length - 1)}: ${sheet.pins[0]} to ${sheet.pins[sheet.pins.length - 2]}. Pin ${n(sheet.pins.length)}: ${sheet.pins[sheet.pins.length - 1]}.` : '');
  const mapLabel = $derived(sheet ? `Working Memory, ${hx(0)} to ${hx(sheet.map.total - 1)}. This chip: ${sheet.map.marks.map((m) => `${m.label} ${hx(m.start)} to ${hx(m.end - 1)}`).join('; ')}.` : '');
</script>

<div
  class="ds"
  class:portrait={ui.portrait}
  class:calm={ui.reducedMotion}
  class:contrast={ui.settings.highContrast}
  role="dialog"
  aria-modal="false"
  aria-labelledby="ds-title"
  tabindex="-1"
  onkeydown={key}
>
  <header class="bar">
    <PixelText text="DATASHEETS" size={1} color="var(--ink)" glow />
    <span class="count" aria-hidden="true"><PixelText text="{n(at + 1)}/{n(refs.length)}" size={1} color="var(--dim)" decorative /></span>
    <span class="grow"></span>
    <button type="button" class="key" aria-label="Previous chip" onclick={() => go(at - 1)}><PixelText text="<" size={1} color="var(--ink)" decorative /></button>
    <button type="button" class="key" aria-label="Next chip" onclick={() => go(at + 1)}><PixelText text=">" size={1} color="var(--ink)" decorative /></button>
    <button type="button" class="key close" aria-label="Close datasheets" onclick={onclose}><PixelText text="CLOSE" size={1} color="var(--ink)" decorative /></button>
  </header>

  <nav class="index" aria-label="Chips">
    {#each SHELVES as k (k)}
      <div class="shelf" role="group" aria-label="{k === 'sound' ? 'Sound' : 'Video'} chips">
        <span class="shelf-name" aria-hidden="true"><PixelText text={k.toUpperCase()} size={1} color="var(--faint)" decorative /></span>
        {#each refs.map((r, i) => ({ r, i })).filter((x) => x.r.kind === k) as { r, i } (i)}
          {@const info = infoOf(r.kind, r.id)}
          <button
            type="button"
            class="tab"
            class:on={i === at}
            aria-current={i === at ? 'page' : undefined}
            aria-label="{info.name}, {info.part}{seated(r.kind, r.id) ? ', seated' : ''}"
            onclick={() => go(i)}
          >
            <PixelText text={chipAbbr(info)} size={1} color={i === at ? 'var(--gold)' : 'var(--ink)'} glow={i === at} decorative />
            {#if seated(r.kind, r.id)}<span class="dot" aria-hidden="true"></span>{/if}
          </button>
        {/each}
      </div>
    {/each}
  </nav>

  <div class="paper-wrap" bind:this={paper}>
    {#if sheet}
      <article class="paper" class:video={sheet.kind === 'video'} aria-labelledby="ds-title">
        <header class="titleblock">
          <div class="tb-left">
            <p class="maker">LIMINAL SONIC DEVICES</p>
            <h2 id="ds-title" tabindex="-1" bind:this={title}>
              <span class="part">{sheet.part}</span>
              <span class="name">{sheet.name}</span>
            </h2>
            <p class="tagline">{sheet.kind === 'sound' ? 'Sound chip' : 'Video chip'}. {sheet.note}.</p>
          </div>
          <dl class="tb-right">
            <div><dt>Document</dt><dd>{sheet.doc}</dd></div>
            <div><dt>Revision</dt><dd>R{n(sheet.revision)}</dd></div>
            <div><dt>Its {n(sheet.count)}</dt><dd>{sheet.units}</dd></div>
          </dl>
        </header>

        {#each sheet.sections as sec, si (sec.id)}
          <section aria-labelledby="ds-{sec.id}">
            <h3 id="ds-{sec.id}"><span class="num">{si + 1}</span> {sec.title}</h3>
            {#each sec.blocks as b, bi (bi)}
              {#if b.t === 'p'}
                <p>{b.text}</p>
              {:else if b.t === 'list'}
                <ul>
                  {#each b.items as it (it)}<li>{it}</li>{/each}
                </ul>
              {:else if b.t === 'table'}
                <div class="tablewrap">
                  <table>
                    <caption>{b.caption}</caption>
                    <thead>
                      <tr>{#each b.head as h (h)}<th scope="col">{h}</th>{/each}</tr>
                    </thead>
                    <tbody>
                      {#each b.rows as row, ri (ri)}
                        <tr>
                          {#each row as cell, ci (ci)}
                            {#if ci === 0}<th scope="row">{cell}</th>{:else}<td>{cell}</td>{/if}
                          {/each}
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
                {#if b.note}<p class="note">{b.note}</p>{/if}
              {:else if b.t === 'package'}
                <figure class="fig">
                  <svg viewBox="0 0 360 {pkg.h}" width="360" role="img" aria-label={pinsLabel}>
                    <title>{pinsLabel}</title>
                    <rect class="body" x="110" y="6" width="140" height={pkg.h - 12} rx="3" />
                    <path class="notch" d="M 166 6 a 14 14 0 0 0 28 0" />
                    <circle class="dimple" cx="124" cy="24" r="4" />
                    <text class="mark big" x="180" y={pkg.h / 2 - 14} text-anchor="middle">{sheet.abbr}</text>
                    <text class="mark" x="180" y={pkg.h / 2 + 6} text-anchor="middle">{sheet.part}</text>
                    <text class="mark small" x="180" y={pkg.h / 2 + 24} text-anchor="middle">{sheet.dateCode}</text>
                    {#each pkg.left as p, i (i)}
                      {@const y = 18 + i * PIN_W}
                      <rect class="pin" x="96" y={y - 4} width="14" height="8" />
                      <text class="pnum" x="116" y={y + 3}>{i + 1}</text>
                      <text class="pname" x="90" y={y + 3} text-anchor="end">{p}</text>
                    {/each}
                    {#each pkg.right as p, i (i)}
                      {@const y = 18 + i * PIN_W}
                      <rect class="pin" x="250" y={y - 4} width="14" height="8" />
                      <text class="pnum" x="244" y={y + 3} text-anchor="end">{sheet.pins.length - i}</text>
                      <text class="pname" x="270" y={y + 3}>{p}</text>
                    {/each}
                  </svg>
                  <figcaption>Package, top view.</figcaption>
                </figure>
              {:else if b.t === 'map'}
                <figure class="fig wide">
                  <svg viewBox="-4 0 {MAP_W + 8} 74" role="img" aria-label={mapLabel}>
                    <title>{mapLabel}</title>
                    {#each sheet.map.regions as r (r.start)}
                      <rect class="region" x={mapX(r.start)} y="22" width={Math.max(1, mapX(r.end) - mapX(r.start))} height="20" />
                    {/each}
                    {#each sheet.map.marks as m (m.start)}
                      <rect class="markr" x={mapX(m.start)} y="18" width={Math.max(2, mapX(m.end) - mapX(m.start))} height="28" />
                    {/each}
                    {#each mapTicks as t (t.x)}
                      <text class="tick" x={t.x} y="58">{t.text}</text>
                    {/each}
                    <text class="tick" x="0" y="12">{hx(0)}</text>
                    <text class="tick" x={MAP_W} y="12" text-anchor="end">{hx(sheet.map.total - 1)}</text>
                    {#each sheet.map.marks as m, i (m.start)}
                      <text class="mlabel" x={mapX(m.start)} y={70}>{i === 0 || mapX(m.start) - mapX(sheet.map.marks[i - 1].start) > 60 ? m.label : ''}</text>
                    {/each}
                  </svg>
                  <figcaption>Location in Working Memory. Shaded: this chip.</figcaption>
                </figure>
              {:else if b.t === 'diagram'}
                <figure class="fig wide">
                  <svg viewBox="0 0 {sheet.diagram.w} {sheet.diagram.h}" role="img" aria-label="Block diagram. {sheet.diagram.summary}">
                    <title>Block diagram. {sheet.diagram.summary}</title>
                    <defs>
                      <marker id="ds-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                        <path d="M0,0 L8,4 L0,8 z" class="arrowhead" />
                      </marker>
                    </defs>
                    {#each sheet.diagram.wires as w, wi (wi)}
                      <polyline class="wire" class:dashed={w.dashed} points={w.pts.map((p) => p.join(',')).join(' ')} marker-end="url(#ds-arrow)" />
                    {/each}
                    {#each sheet.diagram.boxes as box (box.id)}
                      <g class="box {box.tone}">
                        <rect x={box.x} y={box.y} width={box.w} height={box.h} />
                        <text class="btitle" x={box.x + 8} y={box.y + 15}>{box.title}</text>
                        {#each box.lines as line, li (li)}
                          <text class="bline" x={box.x + 8} y={box.y + 30 + li * 13}>{line}</text>
                        {/each}
                        {#if box.cells}
                          {#each Array.from({ length: box.cells }, (_, c) => c) as c (c)}
                            <rect class="cell" x={box.x + 12 + (c % 8) * 22} y={box.y + box.h - 82 + Math.floor(c / 8) * 22} width="16" height="16" />
                          {/each}
                        {/if}
                      </g>
                    {/each}
                  </svg>
                  <figcaption>Block diagram.</figcaption>
                </figure>
              {/if}
            {/each}
          </section>
        {/each}

        <footer class="foot">
          <span>{sheet.doc} R{n(sheet.revision)}</span>
          <span>Liminal Sonic Devices. Information furnished is believed to be accurate. Nobody here remembers furnishing it.</span>
        </footer>
      </article>
    {/if}
  </div>
</div>

<style>
  .ds {
    --paper: #d9d3c3;
    --paper-ink: #17161a;
    --paper-dim: #4a463e;
    --paper-rule: #8b8472;
    --accent: #6b3f00;
    position: absolute;
    z-index: 45;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(760px, calc(100vw - 24px));
    height: min(88dvh, 920px);
    display: flex;
    flex-direction: column;
    pointer-events: auto;
    user-select: text;
    -webkit-user-select: text;
    background: linear-gradient(160deg, rgba(12, 16, 27, 0.96), rgba(5, 7, 12, 0.95));
    border: 1px solid var(--line);
    border-radius: 5px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.75);
    animation: in 0.28s cubic-bezier(0.25, 1.3, 0.5, 1) both;
    outline: none;
    font: calc(14px * var(--glyph-scale, 1)) / 1.45 ui-monospace, 'SFMono-Regular', Menlo, monospace;
    color: var(--ink);
  }
  .ds.portrait {
    top: auto;
    bottom: 0;
    transform: translateX(-50%);
    width: 100%;
    height: 86dvh;
    border-radius: 6px 6px 0 0;
    animation-name: up;
  }
  .ds.calm {
    animation: none;
  }
  @keyframes in {
    from {
      opacity: 0;
      transform: translate(-50%, -47%);
    }
  }
  @keyframes up {
    from {
      transform: translateX(-50%) translateY(24%);
      opacity: 0;
    }
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px 4px 12px;
    border-bottom: 1px solid var(--line);
  }
  .grow {
    flex: 1;
  }
  .count {
    margin-left: 6px;
  }
  button {
    all: unset;
    box-sizing: border-box;
    cursor: pointer;
  }
  button:focus-visible,
  h2:focus-visible {
    outline: 2px solid var(--focus, #7dffcf);
    outline-offset: 2px;
  }
  .key {
    min-width: 44px;
    min-height: 44px;
    padding: 0 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 2px;
    background: linear-gradient(180deg, #131824, #0a0d14);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 0 0 1px rgba(150, 180, 255, 0.16);
  }
  .index {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    padding: 4px 10px;
    border-bottom: 1px solid var(--line);
  }
  .shelf {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-wrap: wrap;
  }
  .shelf-name {
    width: 46px;
  }
  .tab {
    position: relative;
    min-width: 44px;
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 2px;
  }
  .tab.on {
    background: rgba(255, 233, 168, 0.1);
    box-shadow: inset 0 -2px 0 var(--gold);
  }
  .dot {
    position: absolute;
    top: 7px;
    right: 7px;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--cyan);
  }
  .paper-wrap {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
    padding: 12px;
  }
  .paper {
    background:
      repeating-linear-gradient(0deg, rgba(0, 0, 0, 0.018) 0 1px, transparent 1px 4px),
      var(--paper);
    color: var(--paper-ink);
    padding: 22px 22px 16px;
    border-radius: 2px;
    box-shadow: 0 1px 0 rgba(255, 255, 255, 0.06), 0 8px 24px rgba(0, 0, 0, 0.5);
    max-width: 700px;
    margin: 0 auto;
  }
  .paper.video {
    --accent: #00525a;
  }
  .contrast .paper {
    --paper: #f1ecdf;
    --paper-dim: #26231d;
    --paper-rule: #3c382f;
  }
  .titleblock {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 12px;
    border-top: 4px solid var(--paper-ink);
    border-bottom: 1px solid var(--paper-ink);
    padding: 10px 0 12px;
    margin-bottom: 8px;
  }
  .maker {
    margin: 0;
    font-size: 0.78em;
    letter-spacing: 0.18em;
    color: var(--paper-dim);
  }
  h2 {
    margin: 4px 0 2px;
    display: flex;
    flex-direction: column;
    line-height: 1.1;
    outline: none;
  }
  .part {
    font-size: 2em;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
  .name {
    font-size: 1.15em;
    color: var(--accent);
  }
  .tagline {
    margin: 4px 0 0;
    color: var(--paper-dim);
  }
  .tb-right {
    margin: 0;
    display: grid;
    gap: 2px;
    align-content: start;
    font-size: 0.86em;
  }
  .tb-right div {
    display: flex;
    gap: 8px;
  }
  .tb-right dt {
    min-width: 7em;
    color: var(--paper-dim);
  }
  .tb-right dd {
    margin: 0;
    font-weight: 700;
  }
  section {
    margin-top: 18px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 1em;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    border-bottom: 1px solid var(--paper-rule);
    padding-bottom: 3px;
  }
  .num {
    display: inline-block;
    min-width: 1.6em;
    color: var(--accent);
  }
  p {
    margin: 6px 0;
  }
  ul {
    margin: 6px 0;
    padding-left: 1.3em;
  }
  li {
    margin: 2px 0;
  }
  .note {
    font-size: 0.86em;
    color: var(--paper-dim);
  }
  .tablewrap {
    overflow-x: auto;
    margin: 8px 0 4px;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    font-size: 0.9em;
  }
  caption {
    text-align: left;
    font-weight: 700;
    padding: 0 0 3px;
    caption-side: top;
  }
  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: 4px 8px 4px 0;
    border-bottom: 1px solid color-mix(in srgb, var(--paper-rule) 55%, transparent);
  }
  thead th {
    font-weight: 700;
    border-bottom: 2px solid var(--paper-ink);
    white-space: nowrap;
  }
  tbody th {
    font-weight: 600;
  }
  .fig {
    margin: 10px 0;
  }
  .fig svg {
    display: block;
    max-width: 100%;
    height: auto;
    margin: 0 auto;
  }
  .fig.wide svg {
    width: 100%;
  }
  figcaption {
    font-size: 0.82em;
    color: var(--paper-dim);
    text-align: center;
    margin-top: 2px;
  }
  svg text {
    font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
    fill: var(--paper-ink);
  }
  .body {
    fill: #1d1c20;
  }
  .notch {
    fill: var(--paper);
  }
  .dimple {
    fill: #34323a;
  }
  .mark {
    fill: #cfc8b5;
    font-size: 13px;
  }
  .mark.big {
    font-size: 22px;
    font-weight: 700;
  }
  .mark.small {
    font-size: 11px;
  }
  .pin {
    fill: #9a9585;
    stroke: #55524a;
  }
  .pnum {
    font-size: 9px;
    fill: #cfc8b5;
  }
  .pname {
    font-size: 11px;
  }
  .region {
    fill: none;
    stroke: var(--paper-rule);
  }
  .markr {
    fill: var(--accent);
    opacity: 0.75;
  }
  .tick {
    font-size: 10px;
    fill: var(--paper-dim);
  }
  .mlabel {
    font-size: 10px;
  }
  .wire {
    fill: none;
    stroke: var(--paper-ink);
    stroke-width: 1.3;
  }
  .wire.dashed {
    stroke-dasharray: 4 3;
  }
  .arrowhead {
    fill: var(--paper-ink);
  }
  .box rect {
    fill: color-mix(in srgb, var(--paper) 80%, white);
    stroke: var(--paper-ink);
    stroke-width: 1.3;
  }
  .box.core > rect:first-child {
    stroke-width: 2.4;
  }
  .box.safe > rect:first-child {
    stroke-dasharray: none;
    fill: color-mix(in srgb, var(--paper) 85%, #3a7a2a);
  }
  .box.bus > rect:first-child {
    stroke-dasharray: 4 3;
  }
  .box .cell {
    fill: var(--accent);
    stroke: none;
    opacity: 0.85;
  }
  .btitle {
    font-size: 11px;
    font-weight: 700;
  }
  .bline {
    font-size: 10.5px;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
    margin-top: 22px;
    padding-top: 6px;
    border-top: 1px solid var(--paper-ink);
    font-size: 0.75em;
    color: var(--paper-dim);
  }
</style>
