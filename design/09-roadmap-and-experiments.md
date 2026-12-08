# 09: Roadmap & Experiments

It's an experiment, so we plan around **questions**, not features. The first job is to find out whether the core ideas are as fun in practice as they are on paper, as cheaply as possible.

## Phase 0: Eight throwaway experiments

Each answers one question, independently of the others. All the code from them can be discarded.

| | Question | Smallest test | It works if... | If it fails |
|---|---|---|---|---|
| **A. Chip** | Can 23 operators and tick macros make drums and bass we love? | Audio only, in plain TypeScript. A few buttons play a kit. No visuals. Also check whether the phone keeps up with 23 operators. | You'd happily loop it for ten minutes | Add a richer DAC role, or real drum synthesis behind the fiction |
| **B. Space is time** | Do Pulsars and distance-as-rhythm make sense to a newcomer, on any screen shape? | 2D circles and simple tones, drag objects around rings; try portrait and landscape | A friend makes a beat in 60 seconds without being told how | Add a more visible grid, or rethink the Pulsar's role |
| **C. On-beat physics** | Can collisions land on the beat and still feel physical? | Bouncing Masses; try Deferred Flash vs. Beat Steering | Players believe the hits are real, and can't spot the cheat | Lean into Pulse strikes as the main trigger; collisions only add colour |
| **D. Latency** | How fast can a touch become a sound on real phones? | Tap test on your Android devices, in Chrome and as an installed PWA, plus a tiny native test app for comparison. Measure with a phone's slow-motion camera or an external mic. | Finger drumming feels playable. Judge by feel first, using numbers to compare ([11](11-platform-strategy.md)). | Lean on instant visuals and pre-scheduled sound; consider the native audio shell if the native gap is large |
| **F. Corruption** | Does damaged data sound exciting, or just like static? | Add table scrambling and a few simple Tick Programs to experiment A's chip. Add a heal control. | You keep reaching for it on purpose, and healing feels satisfying | Limit which tables can be hit; tune damage toward musical values |
| **G. Visitors** | Is a second "player" fun, or does it ruin your groove? | One simple Visitor (the Surveyor) added to experiment B | You'd miss it if it left | Lower the default activity; make Visitors easier to steer |
| **H. Second chip** | Does swapping chips make it feel like a different machine, and does the socket agreement hold up? | Add Sparrow next to Halcyon, and Glyph next to the main look, using the same world | You play differently on each one, with no special-case hacks | Keep one strong pair of chips, and treat others as palettes and patches |
| **E. The Look** | Does a CPU-driven world with GPU decoration look like one thing? | Fluid shader driven by a few moving points, on a phone | It looks gorgeous and doesn't get hot | Drop fluid resolution, rely more on particles and Crunch |

**Order:** A and D first, since sound is the flagship and latency could overturn everything. B and C then settle the core question of playability. F, G and H build on A and B. E can run at any time.

**The kill question:** after A, B and C, is it fun with bad graphics? If not, beautiful graphics won't save it.

## Phase 1: The Vertical Slice

*One tiny universe where the whole concept is true.*

- Pulse, Mass and Pulsar only
- A basic Halcyon chip with Pressure stages 1 to 3, behind the socket agreement from day one
- Governor in *Groove* with one scale
- Reflect edges, one set of laws
- The first-touch ritual and the Operator Strip

**Done when:** someone can make a groove, watch the voices get stressed and hear it all sound right, all with no panels.

## Phase 2: The Playground

*The complete vocabulary.*

- All seven matter kinds and all gestures
- Bendable laws and the Laws panel
- The Leash, from Locked to Feral
- Sound-to-light feedback and Crunch
- Big Crunch and Bang
- Desktop keyboard mapping and PWA install

## Phase 3: The Groovebox

*Now you can keep what you make.*

- Ghost capture and layering
- Tides, kits and the Chip panel
- Styles as data, starting with Chiptune, 16-Bit FM, Techno, Dub and Ambient for range
- Dimensions, the Threshold morph and a set of crafted presets
- First Visitors, Corruption stages 1 to 3, and the Strangeness macro
- The Hardware Bay, with Sparrow and Glyph as the second chips
- Cartridges: save, load, link sharing
- Audio export
- Android test build and the desktop Workbench layout

## Phase 4: The Dimension Opens Up

*Polish and strange growth.*

- All 23 Styles and Dimensions, performance tuning across devices
- The full Visitor cast, Attract Mode, Mutiny and the Fake Crash
- The remaining chips, one at a time, with Consoles, Daughterboard and the Cross-Bus
- Google Play release, allowing for its closed-testing period
- MIDI, tilt, gamepad
- Choices from [wild ideas](wild-ideas.md)

## Ways of testing that matter here

- **The Silent Test:** watch with sound off. Can you sense the rhythm?
- **The Blindfold Test:** listen with eyes shut. Can you sense the motion?
- **The 60-Second Test:** a newcomer, no instructions. Is there a beat?
- **The Pass-the-Phone Test:** do people want it back?
- **The Ten-Minute Test:** is the groove still pleasant, or does it grate?
