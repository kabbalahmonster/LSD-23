# 13: The Corruption Engine

**A glitch engine that attacks the universe's own instructions as it runs, makes real chaos and then heals.** Think of a tilted game cartridge, or a console with a dying memory chip.

Crunch and Corruption are different things. **Crunch lowers the fidelity:** it sounds like a worse machine. **Corruption breaks the logic:** it sounds like a machine that's lost its mind.

## Making self-modification real and safe

Letting an app rewrite its actual JavaScript or WebAssembly isn't a sensible option. WebAssembly doesn't allow it, generating JavaScript on the fly opens security holes, and a real crash would just be a broken app.

So we build a **small fictional computer inside the app**, and corrupt that.

| Part | What it is | Can it be corrupted? |
|---|---|---|
| **Master ROM** | The clean original: patches, macros, scales, palettes, law constants, Governor tables | **Never.** It's read-only. |
| **Clean Image** | The ROM, plus the player's legitimate changes: Laws, Macros, patch edits. What healing restores. | **Never.** |
| **Working Memory** | A live copy of the Clean Image. The chip, Governor and renderer all read from this. | **Yes.** This is the target. |
| **Tick Programs** | Tiny programs that run at tick rate, producing drum recipes, arpeggios and macros. They're stored *in* Working Memory. | **Yes.** They can even rewrite themselves. |
| **The real app code** | Everything we actually write | **Never touched.** |

This gives genuine self-modification. A Tick Program is just data, so a corrupted one really does run differently, and it can overwrite its neighbours in ways nobody planned. Unexpected behaviour is real, but it's confined to the sandbox.

### Why it can't really crash

- **Every byte is a valid instruction.** No random value can produce an illegal operation. The instruction set is in [23](23-music-and-audio-spec.md).
- **Programs have a strict per-tick step limit**, so an infinite loop only produces a stuck note or a buzz. That's usually a great sound.
- **All reads wrap within bounds,** so a bad address just reads the wrong data, like the real thing.
- **Every table field goes through a safe decoder.** Each is one byte, mapped by the chip to a legal range, so all 256 values are safe. Nothing in Working Memory is ever used as a raw floating-point number or a real pointer.

## The memory map

![Working Memory map](images/14-memory-map.svg)

**64 KB, shared by all threads.** The Sim Worker does the writing, except that the audio thread can write Tick Programs (by `POKE`) and DAC memory (by capture) ([20](20-system-spec.md)). Chips and Styles load their tables here from the Master ROM when installed.

| Address | Size | Contains | Damage reaches it from |
|---|---|---|---|
| `$0000–$00FF` | 256 B | System header: fault display values, and the chip's tick divider | Slip |
| `$0100–$0FFF` | ~4 KB | Active Style's rule table, and Threshold partner's | Rot |
| `$1000–$1FFF` | 4 KB | Law constants; Governor grid, swing, scale and Tide tables; Stream energy recipes at `$1020–$109F` ([27](27-stream-energies.md)) | Rot (Law Leak; energy recipes too, with the Leash at Drift or looser); Mutiny (Governor Fault) |
| `$2000–$3FFF` | 8 KB | Sound chip patches and parameters. With two chips, each gets half. | Flicker |
| `$4000–$5FFF` | 8 KB | Tick Programs | Rot |
| `$6000–$6FFF` | 4 KB | **The Shared Zone:** palettes. A sound chip applies any **difference from the Clean Image** here as a timbre offset, so clean memory has no effect on sound, and legitimate palette changes don't either. | Flicker |
| `$7000–$BFFF` | 20 KB | Video chip tables, installed on seat in two 10 KB banks (`$7000–$97FF`, `$9800–$BFFF`; [28](28-second-row.md)): the seated chip, or a Threshold crossing's two. Damage reaches only the seated chips' tables | Slip |
| `$C000–$D6FF` | 5,888 B | DAC memory: 23 pages of 256 bytes. Mnemosyne's pages and Void rim memory. | Rot |
| `$D700–$FFFF` | ~10 KB | Scratch for chip and Visitor state | Mutiny |

## One memory map, two senses

Patches and palettes **share memory**, as they might on a real console. A damaged palette byte also shifts timbre, so a timbre breaks and the colours go wrong at the same moment. On Halcyon + Prism, the overlap goes further ([15](15-hardware-bay.md)). The glitch stays faithful to the first principle: one world, two senses.

## Healing: why it's never permanent

- **Constant repair.** A background process copies clean bytes from the **Clean Image** back into Working Memory, so a player's gravity change is never undone by healing. All damage fades unless something keeps causing it.
- **Exempt from healing:** live data, namely DAC captures and scratch (including the Cross-Bus rings: Tin Whisker's wire at $FD00, Psalm's text at $FE00). (The Copper List is expanded each frame in the renderer's own memory from the Copper program, which heals; Session 5.) Only their own Corruption effects damage them, and they renew themselves or get overwritten.
- **Saved work is always clean.** Cartridges store the clean recipe and never the damage. Reloading the app always brings everything back.
- **Reseat the cartridge.** A deliberate full reset, using the Reseat button in the Action Row, or R on the keyboard. Shaking the phone also works, if enabled in settings (two firm back-and-forth shakes within a second; one-way knocks from drumming don't count). The player can assign the shake to Panic instead (owner, 2026-12-10). Everything snaps back, with a satisfying clunk and boot chime on the next downbeat.

**Healing rate:** 23 bytes per chip tick by default, walking through addresses in a shuffled order. Styles can slow it (Glitch / IDM at a quarter of this, Ambient at a tenth). A repair skips any byte marked in the poked bitmap ([20](20-system-spec.md)), until that voice ends.

## What Corruption does

| Effect | Byte target | Sound | Sight |
|---|---|---|---|
| **Bit Flip** | One bit of any byte in reach | A wrong note or a sudden timbre change | A few wrong-coloured pixels |
| **Address Slip** | The voice-to-patch index table, in `$2000` | A kick plays with the hat's timbre | An object wears another's colours |
| **Stuck Bit** | Any byte in reach, added to a pin list that healing respects for 4 bars | A droning, frozen parameter | A frozen colour channel |
| **Table Scramble** | Swaps bytes within a table | Alien scales, broken decays | Palette swaps |
| **Program Rot** | Bytes in `$4000` | New drum sounds nobody designed | Objects flicker in new rhythms |
| **Clock Slip** | The tick-divider byte in the header | Macros speed up, sometimes to audio rate | Motion stutters |
| **Law Leak** | Law constants in `$1000` | Pitch and echo go strange | Gravity briefly goes sideways |
| **Governor Fault** | Grid, Tide and swing tables in `$1000` | Time feel shifts; chords go wrong | Beat Rings warp |

## Five stages

| Stage | Feel | What happens | Damage rate |
|---|---|---|---|
| **1. Flicker** | Was that a glitch? | Rare, brief Bit Flips | 1 byte every 2 seconds |
| **2. Slip** | Something's off | Voices swap patches; colours bleed | 4 bytes per second |
| **3. Rot** | It's going wrong | Tables scramble; Tick Programs mutate | 23 bytes per second |
| **4. Mutiny** | Programs at war | Tick Programs overwrite each other; the Governor is under attack | 230 bytes per second, and `POKE` reaches neighbours |
| **5. Fake Crash** | It died. Or did it? | See below | A staged event |

Each stage also includes the regions of the stages before it. **Where damage can land** is the overlap of the stage's reach, in the memory map, and the Leash's limit (below).

The current stage comes from Strangeness ([12](12-visitors.md)), rising linearly within a band, and capped by the Style's maximum ([14](14-style-encyclopedia.md)). Being near a Parasite, at Pressure stage 4 or at maximum Heat and Crunch raises it by one, temporarily. These raises don't stack and can't exceed the Style's maximum. **At Alone, there's no Corruption at all,** from any cause, except the Stress button.

**The Fake Crash** is the signature moment. The picture locks up into garbage tiles and the audio freezes into a looping, buzzing buffer, exactly like a crashed old console. It's entirely staged, and lasts 1 or 2 bars. It only happens with the Leash at 0.5 or looser. On a tighter Leash, Mutiny plays instead, since the Keeper's beat comes first. Touches still work, punching holes in the garbage and stuttering the buzz. Then, on a downbeat, the machine "reboots" with a boot chime and the groove returns. It happens at most once every 23 bars, and only at Invaded.

**Déjà vu** is a rare effect from stage 2 upward, at most once every 46 bars. The last bar of sound replays, with the matching light, then the world carries on as if nothing happened.

## What causes it

- **The Strangeness macro** sets the overall level ([12](12-visitors.md)).
- **The Parasite** infects objects by contact.
- **Pressure** at stage 4 raises it by one, so an overcrowded universe begins to break.
- **The Saucer** returns abductees with altered patch bytes ([12](12-visitors.md)), pinned for 8 bars and then healed. Chips read patches from the shared table, so other voices using that patch change too.
- **Heat and Crunch at maximum** raise it by one.
- **The Stress button** in the Chip panel: while held, damage runs at stage 3's rate, whatever the Strangeness. This is also the control experiment F needs.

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

The first test is whether a scrambled table sounds interesting, not just like static. Experiment F ([09](09-roadmap-and-experiments.md)) checks this before anything larger gets built.
