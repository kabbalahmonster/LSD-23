# 09: Roadmap & Experiments

**Build order and scope for version 1.0.** Plan around questions first, then features. Find out whether the core ideas are fun in practice as cheaply as possible, then build outward.

![The roadmap](images/15-roadmap.svg)

Checkpoints (H1 and so on) are defined in the [test plan](24-test-plan.md). A **gate** is what has to pass before the next phase starts.

## Phase 0: Eight throwaway experiments

Each answers one question, independently. Code here can be discarded, but lessons feed into the specs. They live in `experiments/`. **All eight run before Phase 1,** unless the kill question below stops them early.

| | Question | Smallest test | It works if... | If it fails | Check |
|---|---|---|---|---|---|
| **A. Chip** | Can 23 operators and tick macros make drums and bass we love? | Audio only, in plain TypeScript. A few buttons play a kit. No visuals. Table-driven from the start. Includes an on-screen audio-load readout and a stress mode ([20](20-system-spec.md)). | You'd happily loop it for ten minutes | Add a richer DAC role, or real drum synthesis behind the fiction | H1 |
| **B. Space is time** | Do Pulsars and distance-as-rhythm make sense to a newcomer, on any screen shape? Does parking feel right? | 2D circles and simple tones, drag objects around rings; try portrait and landscape | A friend makes a beat in 60 seconds without being told how | Add a more visible grid, or rethink the Pulsar's role | H3 |
| **C. On-beat physics** | Can collisions land on the beat and still feel physical? | Bouncing Masses; try Deferred Flash vs. Beat Steering | Players believe the hits are real, and can't spot the cheat | Lean into Pulse strikes as the main trigger; collisions only add colour | H4 |
| **D. Latency** | How fast can a touch become a sound on real phones? | Tap test on your Android devices, in Chrome and as an installed PWA. Measure with a phone's slow-motion camera or an external mic. Try haptics too. A tiny native comparison app is optional, for the owner to request if the browser doesn't pass. | Finger drumming feels playable. Judge by feel first, using numbers to compare ([11](11-platform-strategy.md)). | Lean on instant visuals and pre-scheduled sound; consider the native audio shell if the native gap is large | H2 |
| **E. The Look** | Does a CPU-driven world with GPU decoration look like one thing? | Fluid shader driven by a few moving points, on a phone | It looks gorgeous and doesn't get hot | Drop fluid resolution, rely more on particles and Crunch | H5 |
| **F. Corruption** | Does damaged data sound exciting, or just like static? | Add table scrambling and a few simple Tick Programs to experiment A's chip. Add a heal control. | You keep reaching for it on purpose, and healing feels satisfying | Limit which tables can be hit; tune damage toward musical values | H6 |
| **G. Visitors** | Is a second "player" fun, or does it ruin your groove? | One simple Visitor (the Surveyor) added to experiment B | You'd miss it if it left | Lower the default activity; make Visitors easier to steer | H7 |
| **H. Second chip** | Does swapping chips make it feel like a different machine, and does the socket agreement hold up? | Add Sparrow next to Halcyon, and Glyph next to the main look, using the same world | You play differently on each one, with no special-case hacks | Keep one strong pair of chips, and treat others as palettes and patches | H8 |

**Order:** A and D first, since sound is the flagship and latency could overturn everything. B and C then settle the core question of playability. F, G and H build on A and B. E can run at any time.

**Gate (H9), the kill question:** after A, B and C, is it fun with bad graphics? If not, beautiful graphics won't save it. Bring the results to the owner straight away, before continuing with the others.

## Phase 1: The Vertical Slice

*One tiny universe where the whole concept is true, built properly.*

- Project scaffold, deployment, phone testing
- All threads and channels, with the master clock ([20](20-system-spec.md))
- Working Memory, Master ROM and Tick Programs, without Corruption
- **Limiter and Safe Light,** from the very first build
- Gesture recogniser: Tap, Hold, Throw, Double-tap, grabbing objects
- Pulse, Mass and Pulsar, with reflect edges and one set of laws, Beat Rings and parking
- A basic **Halcyon** chip with Pressure stages 1 to 3, behind the socket agreement
- A basic **Nebula** chip, with adaptive quality
- Governor at Groove with one scale, and the Keeper
- Master bus: Auto-Engineer, speaker voicing, loudness trim
- **The whole in every piece:** a quality rule from here on
- Contact Tick and Deferred Flash
- First-touch ritual and Operator Strip
- Panic (long-press on the Operator Strip for now), interruptions, session autosave in Cartridge format

**Gate (H10, H11):** someone can make a groove on the phone, hear and watch the voices get stressed and hear it all sound right, with no panels.

## Phase 2: The Playground

*The complete vocabulary.*

- All seven matter kinds and all gestures, with the Big Crunch and Bang, and its fallback button
- Fuse, split, orbit tuning, and Beat Steering if experiment C approves it
- All Laws except Tilt, and the Laws panel
- The Leash from Locked to Feral, Heat and Crunch: the first Macro Deck and Action Row
- The Inspector and the Time panel
- All sound-to-light mappings, with kick shove
- Hold, levels and mutes, One-Finger Mode
- Pressure stage 4
- Haptics
- Colour-independent matter shapes
- Desktop keyboard and hover, and PWA install
- **Interference**
- **Rim memory**

**Gate (H12, H13):** the Silent and Blindfold tests pass, and ten minutes of play is still pleasant.

## Phase 3: The Groovebox

*Now you can keep what you make, and the machine comes alive.*

- Ghosts, with Capture Past and Capture Next
- Tides, Epochs, kits and the full Chip panel, with the Hack Library and Stress button
- Styles as data, starting with Chiptune, 16-Bit FM, Techno, Dub and Ambient for range
- Dimensions and the Threshold morph
- The Dice and Flight Plan
- Cartridges: save, load, share links, versioning and validation
- Audio export
- The Hardware Bay, with **Sparrow** and **Glyph** as the second chips
- The Combo Crawler
- First Visitors (Saucer, Surveyor), Corruption stages 1 to 3, and the Strangeness macro
- **X-Ray view,** including **the 24th pip** and the **boundary readout**
- **Déjà vu**
- Android test build (Trusted Web Activity), and the desktop Workbench layout

**Gate (H13, H15):** a track can be made and saved, shared to another device, and reopened. Second chips really change how you play.

## Phase 4: The Dimension Opens Up

*Completing the universe.*

- All 23 Styles and Dimensions
- All remaining chips, one at a time: Tin Whisker, Mnemosyne, Marrow, Psalm, Dust; Prism, Cathode, Copper, Horizon, Silt. **Any chip that doesn't earn its place can be cut, with the owner's approval.**
- Consoles, Daughterboard, Cross-Bus and live chip migration across Threshold
- The full Visitor cast and Attract Mode
- Corruption stages 4 and 5: Mutiny and the Fake Crash
- MIDI, gamepad and device tilt
- Lore channels: boot screens, fault codes, Cartridge labels, and Socket 24
- The Service Manual, as a real downloadable document with Appendix Z
- Performance tuning across devices
- **Chip datasheets (low priority, near the end):** a datasheet for each chip, viewable through a browser inside the app, with the look of a technical spec sheet. Build it only once the chips are settled, after H15 cuts.
- Google Play release, allowing for its closed-testing period

**Gate (H14, H15, H16):** each Style has its character, and each chip earns its place.

## Release checklist

- [ ] Full [test plan](24-test-plan.md) passing
- [ ] Budgets met on the baseline device
- [ ] Safety tests pass, and worst-case scenes checked with a flash analyser
- [ ] Combo Crawler clean on all 161 combinations
- [ ] Accessibility commitments checked ([06](06-interface.md), [07](07-visual-language.md))
- [ ] Operator's Guide checked against the release build ([25](25-operators-guide-guide.md))
- [ ] Licences of all dependencies reviewed
- [ ] Owner sign-off

## Feature index

Every v1 feature, where it's specified and when it's built. If it's not here, it's not in v1.

| Feature | Phase | Spec |
|---|---|---|
| Threads, clocks, units | 1 | [20](20-system-spec.md) |
| First-touch ritual, Wake Chord, Contact Tick | 1 | [22](22-input-and-physics-spec.md), [23](23-music-and-audio-spec.md), [02](02-interactions.md) |
| One-Finger Mode, reduced motion | 2 | [22](22-input-and-physics-spec.md), [24](24-test-plan.md) |
| Chip panel, Hack Library, Stress button | 3 | [06](06-interface.md), [13](13-corruption.md) |
| Bare view | 3 | [06](06-interface.md) |
| Gesture recogniser | 1, 2 | [22](22-input-and-physics-spec.md), [02](02-interactions.md) |
| Pulse, Mass, Pulsar | 1 | [22](22-input-and-physics-spec.md), [01](01-world-and-behaviours.md) |
| Spark, Stream, String, Void | 2 | [22](22-input-and-physics-spec.md), [01](01-world-and-behaviours.md) |
| Beat Rings, snap | 1 | [22](22-input-and-physics-spec.md) |
| Laws | 2 | [22](22-input-and-physics-spec.md), [01](01-world-and-behaviours.md) |
| Fuse, split, orbit tuning | 2 | [22](22-input-and-physics-spec.md) |
| Big Crunch, Bang | 2 | [22](22-input-and-physics-spec.md) |
| Hold, Panic, parking | 1, 2 | [22](22-input-and-physics-spec.md) |
| Governor, Leash, Keeper | 1, 2 | [23](23-music-and-audio-spec.md), [05](05-musical-guardrails.md) |
| Deferred Flash, Beat Steering | 1, 2 | [23](23-music-and-audio-spec.md), [22](22-input-and-physics-spec.md) |
| Tides, Epochs | 3 | [23](23-music-and-audio-spec.md) |
| Pressure | 1, 2 | [23](23-music-and-audio-spec.md), [03](03-sound-engine.md) |
| Tick Programs, kits | 1, 3 | [23](23-music-and-audio-spec.md) |
| Master bus, Auto-Engineer, speaker voicing, limiter | 1 | [23](23-music-and-audio-spec.md) |
| Levels and mutes | 2 | [23](23-music-and-audio-spec.md), [06](06-interface.md) |
| Inspector, Time panel | 2 | [06](06-interface.md) |
| Anchor patterns | 1, 3 | [23](23-music-and-audio-spec.md), [14](14-style-encyclopedia.md) |
| Sound and light mapping | 1, 2 | [23](23-music-and-audio-spec.md), [04](04-sound-mapping.md) |
| Interference, rim memory | 2 | [22](22-input-and-physics-spec.md), [18](18-lore.md) |
| Ghosts, Always-On Capture | 3 | [23](23-music-and-audio-spec.md), [21](21-data-model.md) |
| Styles | 3, 4 | [14](14-style-encyclopedia.md), [21](21-data-model.md) |
| Dimensions, Threshold | 3 | [14](14-style-encyclopedia.md), [23](23-music-and-audio-spec.md) |
| Dice, Flight Plan | 3 | [23](23-music-and-audio-spec.md) |
| Cartridges | 3 | [21](21-data-model.md), [22](22-input-and-physics-spec.md), [06](06-interface.md) |
| Audio export | 3 | [23](23-music-and-audio-spec.md) |
| Sound chips | 1, 3, 4 | [16](16-sound-chips.md), [15](15-hardware-bay.md) |
| Video chips | 1, 3, 4 | [17](17-video-chips.md), [15](15-hardware-bay.md) |
| Hardware Bay, Consoles, Daughterboard, Cross-Bus | 3, 4 | [15](15-hardware-bay.md) |
| Working Memory, healing | 1, 3 | [13](13-corruption.md) |
| Corruption stages, Reseat | 3, 4 | [13](13-corruption.md) |
| Déjà vu | 3 | [13](13-corruption.md), [18](18-lore.md) |
| Visitors, Strangeness | 3, 4 | [12](12-visitors.md) |
| Attract Mode | 4 | [12](12-visitors.md) |
| Interface: Strip, Deck, panels, Inspector | 1, 2, 3 | [06](06-interface.md) |
| X-Ray view, 24th pip, boundary readout | 3 | [06](06-interface.md), [18](18-lore.md) |
| Safe Light, audio safety | 1 | [24](24-test-plan.md), [23](23-music-and-audio-spec.md), [07](07-visual-language.md) |
| Colour-independent shapes | 2 | [07](07-visual-language.md) |
| Adaptive quality, thermal handling | 1 | [20](20-system-spec.md) |
| Interruptions | 1 | [20](20-system-spec.md) |
| Stream energies (Plasma, Fire, Lightning, Acid) | 4 (Session 7, D60) | [27](27-stream-energies.md) |
| Pause, Full screen switch, install row | 4 (Session 7, owner) | [06](06-interface.md), [20](20-system-spec.md) §4 |
| Screen adaptation, reflow | 1, 3 | [11](11-platform-strategy.md), [22](22-input-and-physics-spec.md) |
| Desktop mapping, Workbench | 2, 3 | [11](11-platform-strategy.md) |
| Haptics | 2 | [22](22-input-and-physics-spec.md) |
| PWA, Android wrapper | 2, 3, 4 | [11](11-platform-strategy.md) |
| MIDI, gamepad, tilt | 4 | [11](11-platform-strategy.md) |
| Lore channels, Service Manual | 3, 4 | [18](18-lore.md) |
| Combo Crawler | 3 | [24](24-test-plan.md) |
| Operator's Guide | 3, then every phase | [25](25-operators-guide-guide.md) |
| Chip datasheets and explorer (low priority) | 4, near the end | [10](10-decisions.md) D54, [15](15-hardware-bay.md), [16](16-sound-chips.md), [17](17-video-chips.md) |

## After v1.0

| Release | Feature | Phases and status | Spec |
|---|---|---|---|
| v1.1 | **Navigable Space** (D58) | **N0** lab built (owner checkpoint pending). **N1** pan and zoom **built** (Session 8, on `build/s8`): field, camera, Map mode, Home, audio listener, glints, all seven video chips with zoom (pixel chips on whole steps), Cartridge format 3. Owner checkpoint pending; browser Safe Light camera tests to run on a capable machine. **N2** rotate and Follow, **N3** minimap: not started. | [26](26-navigable-space.md) |
| v1.2 | Second row of chips (D61) | Not started | [28](28-second-row.md) |

## Backlog

Everything else in [19 Brainstorm](19-brainstorm.md) and [Wild Ideas](wild-ideas.md). **Out of scope, unless the owner asks.**
