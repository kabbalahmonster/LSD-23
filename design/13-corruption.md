# 13: The Corruption Engine

**A glitch engine that attacks the universe's own instructions as it runs, makes real chaos and then heals.** Think of a tilted game cartridge, or a console with a dying memory chip.

Crunch and Corruption are different things. **Crunch lowers the fidelity:** it sounds like a worse machine. **Corruption breaks the logic:** it sounds like a machine that's lost its mind.

## Making self-modification real and safe

Letting an app rewrite its actual JavaScript or WebAssembly isn't a sensible option. WebAssembly doesn't allow it, generating JavaScript on the fly opens security holes, and a real crash would just be a broken app.

So we build a **small fictional computer inside the app**, and corrupt that.

| Part | What it is | Can it be corrupted? |
|---|---|---|
| **Master ROM** | The clean original: patches, macros, scales, palettes, law constants, Governor tables | **Never.** It's read-only. |
| **Working Memory** | A live copy of the ROM. The chip, Governor and renderer all read from this. | **Yes.** This is the target. |
| **Tick Programs** | Tiny programs that run at tick rate, producing drum recipes, arpeggios and macros. They're stored *in* Working Memory. | **Yes.** They can even rewrite themselves. |
| **The real app code** | Everything we actually write | **Never touched.** |

This gives genuine self-modification. A Tick Program is just data, so a corrupted one really does run differently, and it can overwrite its neighbours in ways nobody planned. Unexpected behaviour is real, but it's confined to the sandbox.

### Why it can't really crash

- **Every byte is a valid instruction.** No random value can produce an illegal operation.
- **Programs have a strict per-tick step limit**, so an infinite loop only produces a stuck note or a buzz. That's usually a great sound.
- **All reads wrap within bounds,** so a bad address just reads the wrong data, like the real thing.

## One memory map, two senses

Patches and palettes **share memory**, as they might on a real console. A corrupted byte may turn up in both, so a timbre breaks and the colours go wrong at the same moment. The glitch stays faithful to the first principle: one world, two senses.

## Healing: why it's never permanent

- **Constant repair.** A background process copies clean bytes from the Master ROM back into Working Memory. All damage fades unless something keeps causing it.
- **Saved work is always clean.** Cartridges store the clean recipe and never the damage. Reloading the app always brings everything back.
- **Reseat the cartridge.** A deliberate full reset: shake the phone, or press R on the keyboard. Everything snaps back, with a satisfying clunk and boot chime on the next downbeat.

## What Corruption does

| Effect | What gets damaged | Sound | Sight |
|---|---|---|---|
| **Bit Flip** | One value somewhere | A wrong note or a sudden timbre change | A few wrong-coloured pixels |
| **Address Slip** | A voice reads its neighbour's patch | A kick plays with the hat's timbre | An object wears another's colours |
| **Stuck Bit** | A value is held at one setting | A droning, frozen parameter | A frozen colour channel |
| **Table Scramble** | Scale, envelope or palette table is shuffled | Alien scales, broken decays | Palette swaps |
| **Program Rot** | A Tick Program's instructions | New drum sounds nobody designed | Objects flicker in new rhythms |
| **Clock Slip** | The tick rate drifts | Macros speed up, sometimes to audio rate | Motion stutters |
| **Law Leak** | Law constants | Pitch and echo go strange | Gravity briefly goes sideways |
| **Governor Fault** | Grid, Tide and swing tables | Time signature shifts; chords go wrong | Beat Rings warp |

## Five stages

| Stage | Feel | What happens |
|---|---|---|
| **1. Flicker** | Was that a glitch? | Rare, brief Bit Flips |
| **2. Slip** | Something's off | Voices swap patches; colours bleed |
| **3. Rot** | It's going wrong | Tables scramble; Tick Programs mutate |
| **4. Mutiny** | Programs at war | Tick Programs overwrite each other; the Governor is under attack |
| **5. Fake Crash** | It died. Or did it? | See below |

**The Fake Crash** is the signature moment. The picture locks up into garbage tiles and the audio freezes into a looping, buzzing buffer, exactly like a crashed old console. It's entirely staged. Touches still work, punching holes in the garbage and stuttering the buzz. Then, on a downbeat, the machine "reboots" with a boot chime and the groove returns.

## What causes it

- **The Strangeness macro** sets the overall level ([12](12-visitors.md)).
- **The Parasite** infects objects by contact.
- **Pressure** at stage 4 raises the odds, so an overcrowded universe begins to break.
- **The Saucer** can return abductees with slightly altered patches.
- **Heat and Crunch at maximum** can make the system unstable.
- **A deliberate gesture** could trigger it: a "percussive maintenance" whack, for instance. Name and gesture to be decided.

## How the Leash contains it

| Leash | What's allowed |
|---|---|
| **Locked** | Timbre and colour only. Rhythm and key stay perfect, so it sounds like a stylish effect. |
| **Groove** | Adds Tick Program damage and short disruptions. The Keeper is protected. |
| **Drift** | Tables and laws can be hit. The Keeper can be shaken. |
| **Feral** | Everything in Working Memory, including the Governor itself. |

## Things Corruption can never touch

These all sit outside the sandbox. Safety features can't be broken by anything inside it.

- **The master limiter and volume.** Output is checked after the chip, so no corrupted data can produce a dangerous level.
- **Safe Light.** It filters final image output, including corrupted palettes and Fake Crashes.
- **Touch response.** Input keeps working during anything, including a Fake Crash.
- **Reseat and healing.** There's always a way out.
- **Settings and saved Cartridges.** Nothing the player has saved is at risk.
- **The ability to read the interface.** Panels can look glitched, but they remain usable.

## Seeing inside

**X-Ray view** ([06](06-interface.md)) shows Working Memory as a live grid of bytes. Clean bytes are dim, damaged ones glow and healing ones fade back. Chip Nerds can watch a Tick Program devour its neighbour, and possibly learn to steer the damage.

## What this asks of the architecture

**The chip must be table-driven from the start.** Anything Corruption should reach must be data in Working Memory, not logic in our code: patches, macros, scales, palettes, grids. It's easy to design in from the first experiment and painful to retrofit later.

Existing glitch practice also suggests a test: a scrambled table should sound interesting, not just like static. Experiment F ([09](09-roadmap-and-experiments.md)) checks this before we build anything larger.
