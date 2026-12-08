# 10: Open Questions

These are the calls that belong to you. Each open one has a working assumption, used throughout the rest of the documents, so nothing is blocked. Overrule any you disagree with.

## Decided

| Topic | Decision |
|---|---|
| **The meaning of 23** | The 23 enigma, after Robert Anton Wilson. Built into the structure and never explained. |
| **Chip** | Fictional, inspired by the Genesis. Not an emulation. |
| **Public name** | LSD-23. The cheekiness is intentional. |
| **Platforms** | An online web app, designed specifically for mobile touch, also usable in desktop browsers. An Android wrapper is wanted. See [11](11-platform-strategy.md). |
| **Screen shape** | Always fills the screen, on any device. Everything adapts, and sound may differ between devices. |
| **Controllers** | MIDI and gamepad support are wanted in the future. |
| **Hardware** | All chips and Styles are available in any combination, at least during development. The chip powers the Style, and the combination forms the texture. The Style-to-chip defaults are approved. |
| **Default look** | Nebula, to start. |
| **Theme** | A holographic universe running on a low-budget computer: a Generated Experience Engine ([18](18-lore.md)). |
| **Core direction** | The first design pass is approved: space is time, operators as matter, gesture is the tool. |

## Vision

| # | Question | Working assumption | Why it matters |
|---|---|---|---|
| 2 | **How far toward *game* should it go?** Hidden secrets, unlockable Dimensions, a sense of discovery? | Toy and instrument; no goals, a few secrets at most | Unlocks would change how sharing and presets work |
| 3 | **Is it for performing, for creating, or for zoning out?** | Creating first, with the other two as happy accidents | Determines whether Ghosts or live controls come first |

## Sound

| # | Question | Working assumption | Why it matters |
|---|---|---|---|
| 5 | **How lo-fi by default?** | Clearly gritty, but pleasant over long sessions | It determines the first impression |
| 6 | **Which genres should it be good at first?** | Chiptune-techno, breakbeat, and ambient via Feral | Guides the groove templates, kits and scales |
| 7 | **Any audio input?** Microphone or uploaded samples? | No. Only sounds the world captures itself. | Keeps the concept pure, but costs flexibility |

## Platform

| # | Question | Working assumption | Why it matters |
|---|---|---|---|
| 8 | **Do you want to write the chip in Rust?** You haven't used it before, and it isn't needed to start. | Prototype in TypeScript, then decide using measurements from experiments A and D ([08](08-architecture-and-stack.md)) | Rust adds a learning curve, but it's the route to native audio |
| 9 | **Which device is your baseline?** The experiments should run on your actual Android phone. | A mid-range Android phone | Latency and rendering limits |
| 10 | **Offline or online?** Accounts or a gallery of shared Cartridges? | Offline; no accounts or backend. Sharing via links only. | A backend adds substantial scope |

## Naming and identity

| # | Question | Working assumption | Why it matters |
|---|---|---|---|
| 12 | **Do the invented names work?** Leash, Governor, Keeper, Ghosts, Cartridges, Threshold, Pressure. | Provisional | They'll show up in the interface and in the code |
| 13 | **Do you plan to go commercial, or stay open experiment?** It's MIT licensed for now. | Open experiment | Affects sound-design licensing and third-party library choices |

## Visitors, Corruption and Styles

| # | Question | Working assumption | Why it matters |
|---|---|---|---|
| 14 | **How strange should a first visit be?** | Alone for the first minutes, then a rare Saucer sighting, as a surprise | Invite too early and it hurts the first impression; too late and people may never see it |
| 15 | **Can a player keep a happy accident?** Corruption is non-permanent, but a "keep this mutation" action could save a great glitch as a new patch. | No, not in the first version. The damage always heals. | It's the one exception to non-permanence |
| 16 | **Is this the right set of 23 Styles?** Not included: Disco, Drum & Bass (folded into Jungle), Metal subgenres, Noise (hidden in Entry 24), Lo-fi Hip-Hop, Hyperpop, Shoegaze and others. | This set, as listed | They're the seeds for all 23 Dimension slots |

## Hardware

| # | Question | Working assumption | Why it matters |
|---|---|---|---|
| 17 | **Should the public release also have everything available at once?** All chips are open during development. A release could keep that, or hold some back to be discovered. | Keep everything open | Too many choices might overwhelm a first visit, but the default experience is simple either way |

## Lore

| # | Question | Working assumption | Why it matters |
|---|---|---|---|
| 18 | **Should "you're the 24th operator" stay a secret?** | Yes. The lore implies it but never states it. | Public marketing could spoil it |
| 19 | **Should the Service Manual become a real, downloadable artifact?** | Later, if the project has an audience | A lovely extra, but also real writing work |

