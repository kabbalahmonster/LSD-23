# 10: Decisions

**This is the record of what's settled.** Nothing here blocks the build. The owner can change any of it at any time, and the latest instruction wins.

**Owner** means the project owner said so. **Default** means it was proposed and hasn't been overruled, so build to it. New decisions made during the build go in `BUILD-LOG.md`.

## Vision

| # | Decision | Source |
|---|---|---|
| D1 | A web app: a physics-based audio and visual playground, in the spirit of a lo-fi arcade groovebox. Easy to make music with, with guardrails that can be loosened for freeform soundscapes. | Owner |
| D2 | First design pass approved: space is time, operators as conserved matter, gesture is the tool. | Owner |
| D3 | A toy and instrument, not a game. No goals, score or unlocks. A few hidden secrets are fine. | Default |
| D4 | Creating music comes first. Performing and zoning out are welcome side effects. | Default |
| D5 | The name is **Liminal Sonic Dimension - 23**, publicly **LSD-23**. The cheekiness is intentional. | Owner |
| D6 | Invented names (Leash, Governor, Keeper, Ghosts, Cartridges, Threshold, Pressure and others) are the working vocabulary, and they appear in the interface and code. | Default |
| D7 | It's an open experiment, MIT licensed, in a public repo. | Owner |

## The 23

| # | Decision | Source |
|---|---|---|
| D8 | 23 refers to the **23 enigma**, after Robert Anton Wilson. It's built into the structure and never explained. | Owner |
| D9 | Every chip has exactly 23 of something. Hidden 23s elsewhere are encouraged. | Owner approved |

## Sound

| # | Decision | Source |
|---|---|---|
| D10 | Fictional chips, inspired by the Genesis and others. Not emulation. | Owner |
| D11 | Default character: clearly gritty, but pleasant over long sessions. | Default |
| D12 | No audio input in v1: no mic or uploaded samples. The only captured sound is the world's own, through Voids. | Default |
| D13 | All Core items from the brainstorm are in scope: Tiny Speaker design, Auto-Engineer, loudness target and others. | Default |

## Hardware and Styles

| # | Decision | Source |
|---|---|---|
| D14 | **7 sound chips** and **7 video chips**, in any combination, with no unlocking. (Extended to a second row of 7 + 7 by D61.) | Owner |
| D15 | The chip powers the Style, and the combination forms the texture of the sound. | Owner |
| D16 | The Style-to-chip defaults in [14](14-style-encyclopedia.md) are approved. | Owner |
| D17 | **Halcyon and Nebula** are the default chips. | Owner |
| D18 | Chips get built one at a time, in the roadmap's order. "All available" means nothing that's been built is locked. | Default |
| D19 | Everything stays open in the public release too. | Default |
| D20 | Switching Dimension switches chips to the Style's defaults, unless a chip is pinned. | Default |
| D21 | The 23 Styles in [14](14-style-encyclopedia.md) are the v1 set. Style Packs are in the backlog. | Default |

## Visitors and Corruption

| # | Decision | Source |
|---|---|---|
| D22 | Visitors exist as autonomous, algorithm-driven entities. | Owner |
| D23 | Corruption is a real self-modifying glitch engine inside the sandbox, and it's non-permanent. | Owner |
| D24 | Players can't keep corrupted results in v1. The damage always heals. | Default |
| D25 | First visit: Alone for the first minutes, then a single rare Saucer sighting. | Default |

## Lore

| # | Decision | Source |
|---|---|---|
| D26 | Theme: a holographic universe running on a low-budget computer, a **Generated Experience Engine**. | Owner |
| D27 | "You're the 24th operator" stays secret. It's implied, never stated in the app or marketing. | Owner |
| D28 | It's fine for the secret to appear in this public repo. Don't treat it too seriously. | Owner |
| D29 | The Service Manual becomes a real downloadable document. | Owner |
| D30 | The six lore hooks are approved and in the roadmap. | Owner |
| D31 | The lore stays a playful fiction. It never sincerely claims a player's reality isn't real. | Default |

## Platform

| # | Decision | Source |
|---|---|---|
| D32 | An online web app designed specifically for mobile touch, also usable in desktop browsers. | Owner |
| D33 | Desktop is faster, never more capable. Mouse and keyboard mapping is in [11](11-platform-strategy.md). | Owner approved |
| D34 | Android: installable PWA, then a Trusted Web Activity for Google Play. | Owner approved |
| D35 | **The world always fills the screen, on any device.** Everything adapts, and sound may differ across devices. No letterboxing. | Owner |
| D36 | MIDI and gamepad are wanted, as later features. | Owner |
| D37 | Offline-capable, with no accounts, server or gallery in v1. Sharing is through links and files. | Default |
| D38 | No analytics or tracking. | Default |
| D39 | Baseline device: the owner's own mid-range Android phone. | Default |
| D40 | iOS and Safari are best-effort in v1, not a release blocker. | Default |

## Technology

| # | Decision | Source |
|---|---|---|
| D41 | TypeScript, Vite and Svelte, per [20](20-system-spec.md). | Default |
| D42 | The chip starts in TypeScript. Rust is a checkpoint decision, using measurements from experiments A and D. | Default, owner informed |
| D43 | WebGL2 is the graphics baseline. Check WebGPU support again only if a need arises. | Default |
| D44 | Cloudflare Pages hosting, so that cross-origin isolation headers are available. | Default |

## Scope

| # | Decision | Source |
|---|---|---|
| D45 | **All Core-rated brainstorm items, plus Flight Plan, are in v1.** All others in [19](19-brainstorm.md) are backlog, and not built unless the owner asks. | Default |
| D46 | Questions to the owner are limited to human checkpoints, and to what the [Agent Guide](AGENT-GUIDE.md) lists. | Default |
| D47 | Decorative particles in the Visible World are exempt from "everything visible makes sound", as long as they're caused by something audible. | Default |
| D48 | Hot matter burns bright and brief: higher Heat means a shorter life. | Default |
| D49 | Placed objects park on their beat, ignoring gravity, except at Feral. Thrown ones are free. | Default |
| D50 | Bus Faults, chip abduction, Overclock and time reversal are backlog, not v1. | Default |
| D51 | Only a Pulsar's bar-start ring strikes matter by default, so that distance really is a position in the bar. Faster rates are a choice. | Default, to confirm |
| D52 | **The design has an Operator's Guide, updated with every change a player can notice.** It's a full, accurate manual in the voice of an excited intern, kept separate from the hidden Service Manual ([25](25-operators-guide-guide.md)). It takes nothing away from the first minute: no text before first touch, and it's never required. Limits approved by the owner: no imitation or naming of its influences, the 24th-operator secret is kept, safety is written plainly, only built things are documented, and the joke never hides the instruction. | Owner |
| D53 | **Embed easter eggs where the opportunity presents itself** ([18](18-lore.md)). Never required, never explained. `OPERATOR 24 ... NO RESPONSE` stays on the boot screen. | Owner |
| D54 | **Each chip gets a datasheet, viewable through a browser inside the app,** with the look of a technical spec sheet. Low priority, near the end of Phase 4, after H15 settles which chips stay. Prefer generating sheets from each chip's descriptor, so they can't drift. | Owner |
| D55 | **Cathode's phosphor colour and scope mode get a touch control in the Chip panel** (rule 11), like a sound chip's controls. Auto phosphor stays the default. | Owner |
| D56 | **Silt is presented as the calm, low-stimulation option** in the Operator's Guide's Accessibility section. Safe Light still runs after it; it never replaces it. No measured battery claim until it's measured. | Owner |
| D57 | **Cathode keeps a Scope mode, and rule 1 is upheld.** SCOPE is Off, Overlay or Scope. In Scope the sound's trace leads at full strength and the world stays faintly drawn behind it (0.2 of its brightness; fingers at full). No byte, damaged or not, can hide the world. | Owner |
| D58 | **Navigable space is approved for v1.1** ([26](26-navigable-space.md)): a 3 × 3 wrapping field, a camera moved in Map mode, off-screen sound fading with distance plus edge glints, rotation later. The N0 lab runs alongside v1.0 release prep. | Owner |
| D59 | **Real physics by default** (owner): a PARK law, **off by default**, so matter moves under gravity, attracts, orbits and collides from the start; Mass–Mass **annihilation** above 2.5 su/s; the Bang is a real blast with a Crunch buzz; throws leave at the finger's speed. Parking ("space is time") stays one tap away. | Owner |
| D60 | **Stream energies** ([27](27-stream-energies.md)): Plasma (default), Fire, Lightning, Acid change a Stream's movement, its interactions with everything it touches, its sound and its look. Chosen with an ENERGY key (V on desktop) or the Inspector. | Owner |
| D61 | **A second row of chips** ([28](28-second-row.md)): seven more sound chips (Sinew, Cantor, Moth, Velvet, Spool, Sieve, Bramble) and seven more video chips (Tally, Filament, Hall, Ridge, Strata, Press, Marquee), under the first row in the Hardware Bay. Extends D14 to 14 + 14. Target v1.2, after Navigable Space and the owner's H15 verdicts (defaults; see 28's open questions). | Owner |
| D62 | **Every chip is a flagship** (owner, 2026-12-12): the second row starts now, alongside N1, without waiting for the H15 verdicts on the first row. Each of the fourteen new chips is built to the flagship bar in [28](28-second-row.md) §"The flagship bar", one specialist per chip. H15 stays the owner's verdict per chip; nothing is marked passed for them. Supersedes D61's timing and 28's open questions 1 and 2. | Owner |
| D63 | **N1 decisions** (lead, Session 8, owner asked to proceed as if approved; [26](26-navigable-space.md) "N1 as built"): the field **opens on first navigation** (Map mode, a desktop drag-pan or wheel zoom on empty space, or a Cartridge saved open), then stays open and is saved; until then the world is exactly as before (rule 12). Opening sets **Edges to Wrap** as a normal Law change, without the test Spark. **Pitch** follows world height across the field, folded by octaves into E1–C8 outside the home tile. **The listener is the camera**; bodiless voices (UI blips, Wake Chord, Bang hits) stay unplaced; fall-off is measured in home-screen long sides so orientation doesn't change it. **Whole-world events stay at Home** on every chip (Bang, Crunch, Visitors, Panic's centre, test Spark, anchor). **Matter is the same instrument at every zoom**: the camera moves positions only, never sizes or speeds. Desktop right/middle-drag on empty space pans and the wheel on empty space zooms; right-drag makes a String only from an object. Map mode swallows the matter keys and survives Pause. **Glints** are drawn by the host, before Safe Light, only while the field is open. Cartridge format 3 only for an open field. | Lead |
| D64 | **Matter Forms** ([29](29-matter-forms.md)): every kind gets forms (subtypes) that keep its musical job but change movement, interactions, sound and look; four per kind (default = today's behaviour, plus three), Stream's energies are its forms, plus **Frost**. Material tags drive interactions; one **FORM** key with a ring of the seven kinds (V / Shift+V), FORM in the Inspector; **Lighthouse** built in F3; a handful of Styles get default forms in F5 (the opening Dimension stays on defaults); F1 starts after the second row's proving pair. | Owner |

## Accepted risks

Known concerns, accepted so that work can go ahead:

- Google Play might object to the name. The web app doesn't depend on Play, and a fallback listing can lead with the full title.
- Names haven't been trademark-checked. Do that before any commercial use.
- The holographic science in the lore was written from general knowledge, so it's worth checking before quoting it publicly.
- The Style entries are from general knowledge, not research. They're design tools rather than histories, and the owner can correct them.
