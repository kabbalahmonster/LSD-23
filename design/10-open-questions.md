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

