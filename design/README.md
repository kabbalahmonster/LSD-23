# Liminal Sonic Dimension - 23: Design Pack

> *Galactic matter smashing together into light, waves, particles and sound: a holographic universe, running on a computer that never existed.*

![The void in play](images/01-pitch-the-void.svg)

This folder is the complete design for LSD-23. It contains no code. **Building it? Start with the [Agent Guide](AGENT-GUIDE.md).**

## The idea in 60 seconds

You touch a black void and matter appears. Tap, and a ripple of light rolls outward. Hold, and a heavy glowing mass grows under your finger. Drag, and plasma streams behind you. All of it makes sound, because **the light and the sound are two readings of one simulation**.

Three ideas turn that into a groovebox rather than a toy:

1. **Space is time.** Waves travel at a speed locked to the tempo, so distance *is* rhythm. Moving an object further from a Pulsar moves its hit later in the bar. Nobody ever sees a step sequencer, yet everyone is using one.
2. **Sound is a physical substance.** The default chip holds exactly **23 FM operators**, and matter owns them the way atoms own particles. Collisions cross-modulate voices. Fusions build richer sounds. When the scene gets crowded, voices get stripped and time-shared, which reproduces the desperate tricks of old game audio as a law of nature.
3. **The Leash.** One control runs from *Locked* (everything lands on beat and in key) to *Feral* (free-flowing soundscape). Beginners can't play a wrong note unless they let go.

Around those three sit:

- **Styles:** 23 sets of musical laws, from Chiptune to Dub.
- **Chips:** 7 fictional sound chips and 7 video chips, in any combination. The chip powers the Style, and together they form the texture.
- **Visitors:** autonomous entities that play along.
- **Corruption:** a self-modifying glitch engine that attacks the machine's data, then heals.
- **The lore:** a holographic universe, projected by a cheap old computer. The screen is its boundary, and you're touching it from outside.

## What's in the pack

### Start here

| Document | What it's for |
|---|---|
| [**Agent Guide**](AGENT-GUIDE.md) | How to use this pack to build the app |
| [10 Decisions](10-decisions.md) | What's been settled |
| [09 Roadmap](09-roadmap-and-experiments.md) | Build order, scope, and a feature index |
| [Glossary](glossary.md) | All the invented words on one page |

### Specs: exact behaviour and numbers

| # | Document | Covers |
|---|---|---|
| 20 | [System Spec](20-system-spec.md) | Units, clocks, threads, stack, budgets |
| 21 | [Data Model](21-data-model.md) | Matter, Intents, Events, chips, Styles, Cartridges |
| 22 | [Input and Physics](22-input-and-physics-spec.md) | Gesture recogniser, the world's rules |
| 23 | [Music and Audio](23-music-and-audio-spec.md) | Governor, Pressure, Tick Programs, kits, master bus |
| 24 | [Test Plan](24-test-plan.md) | Automated tests, human checkpoints, safety |
| 25 | [Operator's Guide rules](25-operators-guide-guide.md) | How to write and maintain the [player's guide](../docs/OPERATORS-GUIDE.md); required with every player-visible change |
| 26 | [Navigable Space](26-navigable-space.md) | **Approved for v1.1 (D58).** The world as a field you can pan, zoom and rotate; N0 lab first |
| 27 | [Stream Energies](27-stream-energies.md) | **Approved (D60).** Plasma, Fire, Lightning, Acid: movement, interactions, sound and look |
| 28 | [The Second Row](28-second-row.md) | **Approved for v1.2 (D61).** Seven more sound chips and seven more video chips, specified in full |

### Reference: what each thing is

| # | Document | Covers |
|---|---|---|
| 12 | [Visitors](12-visitors.md) | The autonomous cast |
| 13 | [Corruption Engine](13-corruption.md) | The fictional computer's memory, damage and healing |
| 14 | [Encyclopedia of Styles](14-style-encyclopedia.md) | 23 Styles, with all starting data |
| 15 | [Hardware Bay](15-hardware-bay.md) | How swappable chips fit into the system |
| 16 | [Sound Chips](16-sound-chips.md) | Seven sound chips |
| 17 | [Video Chips](17-video-chips.md) | Seven video chips |

### Concept: intent and reasoning

| # | Document | Covers |
|---|---|---|
| 00 | [Mission](00-mission.md) | What it is, who it's for, the design principles |
| 01 | [World & Behaviours](01-world-and-behaviours.md) | What exists in the universe |
| 02 | [Interactions](02-interactions.md) | How you touch it; the first minute |
| 03 | [Sound Engine](03-sound-engine.md) | The default chip and its old-school tricks |
| 04 | [Sound Mapping](04-sound-mapping.md) | Which visual is which sound, in both directions |
| 05 | [Musical Guardrails](05-musical-guardrails.md) | How physics chaos stays musical |
| 06 | [Interface](06-interface.md) | What's on screen, and what stays hidden |
| 07 | [Visual Language](07-visual-language.md) | How it looks, and staying safe to look at |
| 08 | [Architecture & Stack](08-architecture-and-stack.md) | Why it's built this way |
| 11 | [Platform Strategy](11-platform-strategy.md) | Phone, desktop, Android; the key map |
| 18 | [Lore](18-lore.md) | The story, and what everything really is |

### Backlog: not binding

| # | Document | Covers |
|---|---|---|
| 19 | [Brainstorm](19-brainstorm.md) | Gaps and features for after v1 |
| | [Wild Ideas](wild-ideas.md) | The strange parking lot |

**Short on time?** Read this page, then [04 Sound Mapping](04-sound-mapping.md) and [18 Lore](18-lore.md).

## Status

| | |
|---|---|
| **Stage** | Design complete, ready for implementation. Nothing has been built or tested yet. |
| **Riskiest assumption** | Physics collisions can land on the beat without feeling fake (experiment C). |
| **Next step** | [Experiment A](09-roadmap-and-experiments.md): 23 operators and a drum kit, on a real phone. |
