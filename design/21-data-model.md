# 21: Data Model

**Normative.** The shapes of the data that cross module boundaries. These are field lists, not code: pick idiomatic names and types when implementing, but don't drop fields without recording why.

## Matter

Every object in the Audible World has these fields:

| Field | Meaning |
|---|---|
| `id` | Unique within the session |
| `kind` | Pulse, Spark, Mass, Stream, Pulsar, String or Void |
| `position`, `velocity` | In su and su per second |
| `radius`, `mass` | Radius in su; mass is `radius²` |
| `temperature` | 0 to 1. Drives brightness and volume. Cools over time. |
| `spin` | Radians per second |
| `units` | Which of the 23 it holds, mirrored from the Chip Report. The chip owns the truth. |
| `flags` | Immortal, pitch-locked, muted, parked, temporary (planted by a Visitor), corrupted |
| `patchOverride` | Optional: an Inspector patch slot (0–7) set by the player. The Saucer moves an abductee to a shared slot (7 DRUM/Tom, 5 METAL/Clang or 3 WARM/Pad) and alters that slot's patch bytes in Working Memory, so every voice using that patch changes too until healed ([12](12-visitors.md), [13](13-corruption.md); owner, 2026-12-10) |
| `owner` | Player, Ghost or Visitor id |
| `birthBeat` | Musical time created |

Extra fields per kind:

| Kind | Fields |
|---|---|
| **Pulse** | Origin, current radius, strength, reflections remaining, source Pulsar, `strikes` flag |
| **Spark** | Lifetime remaining, `audible` flag (most Sparks are not) |
| **Mass** | Anchor Pulsar id, parked distance, home position, orbit state (parent id, measured period) |
| **Stream** | Up to 64 points (fewer if its energy says so), head index, width, `energy` (0 Plasma, 1 Fire, 2 Lightning, 3 Acid; [27](27-stream-energies.md), Session 7) |
| **Pulsar** | Rate (Style pattern, a division or 23 steps), rate trim, phase, `anchor` flag, `muted` flag |
| **String** | Two endpoints, tension (0 to 1), vibration amplitude |
| **Void** | Pull radius, core radius, rim memory (DAC page range) |

### Stream energy recipes

The four energies ([27](27-stream-energies.md), D60) are a table in Working Memory at **`$1020`–`$109F`**, inside the law region: one 32-byte record per energy (Plasma, Fire, Lightning, Acid), installed with the law defaults and read only through safe decoders (`src/memory/energies.ts`), so every byte decodes to a legal value. Fields: head movement (follow, inertia, snap, lag) and its spring time, coast after release, trail law factor, trail points (8–64), half-life, hard lifetime in bars, fade in beats, drip interval, act (none, burn, arc, corrode), strength, arc reach, contact reach, kick, buoyancy, and the sound articulation ([23](23-music-and-audio-spec.md)), then a patch slot per first-row sound chip. The second row's patch slots ([28](28-second-row.md), sound 7–13) don't fit the records: they're a 7-byte row per energy right after them, **`$10A0`–`$10BB`**, same encoding (0 = the lead's own patch, until that chip's specialist fills its column). It's Corruption zone `energies` (stage 3 and up, Leash at Drift or looser), so damage makes a stranger energy and heals back.

## Intents

**All input becomes an Intent.** Touch, mouse, keyboard, Ghosts, Visitors and later MIDI or gamepad all produce the same list.

| Intent | Payload |
|---|---|
| `createPulse` | position, strength |
| `createSparks` | position, velocity, count |
| `beginMass` / `growMass` / `releaseMass` | position, radius, velocity |
| `beginStream` / `extendStream` / `endStream` | points. `beginStream` also carries the energy (third payload number; missing or out of range = Plasma). |
| `setEnergy` | object id (a Stream), energy. The Inspector's ENERGY item ([27](27-stream-energies.md)). |
| `createPulsar` | position, division |
| `createString` | two endpoints |
| `beginVoid` / `growVoid` / `endVoid` | position, radius |
| `strikeObject` | object id, strength |
| `moveObject` / `releaseObject` | object id, position, velocity |
| `setObjectValue` | object id, value (Pulsar rate, Mass size, String tension) |
| `deleteObject` | object id |
| `beginCrunch` / `releaseCrunch` | none |
| `hold` / `releaseHold` | none |
| `panic` | none |
| `reseat` | none |
| `setMacro`, `setLaw`, `setLevel`, `setMute` | target, value. **Macros:** Leash, Crunch, Heat, Threshold, Strangeness. **Laws:** per [22](22-input-and-physics-spec.md). |
| `abductObject`, `returnObject` | Visitor id, object id, position |
| `installChip` | socket, chip id |
| `loadDimension`, `setThresholdPair` | ids |
| `roll` | scope: all, scale, kit, laws or chip |
| `captureBars` | number of bars, or `past` for Always-On Capture |
| `setField` | tiles per side: 1 (closed) or 3 (open). Session 8, [26](26-navigable-space.md). The World accepts odd 1 to 5. Opening sets Edges to Wrap; it's routed before the first-touch gate, so a Cartridge can open the field before play. |

Each Intent also carries its **musical timestamp** and a **source** (player, Ghost id or Visitor id). Positions are stored in su. With the field open (Session 8) they're **world** su: every adapter converts screen positions through the live camera before writing.

## World Events

Emitted by the Audible World and consumed by the Governor and the renderer. **Every Event carries an exact `sampleTime`.**

| Event | Fields |
|---|---|
| `strike` | object, Pulse, strength, position, `echo` flag |
| `pulsarFire` | Pulsar, step, kick, snare or both |
| `collision` | objects A and B, normalised impulse, position |
| `edgeHit` | object, edge, normalised impulse |
| `fuse`, `split` | objects, resulting objects |
| `swallow` | object, Void |
| `crunchStart`, `bang` | none |
| `objectBorn`, `objectDied` | object |
| `contact` | Direct touch happened: position |
| `energy` | What a Stream energy did ([27](27-stream-energies.md)): touched object (−1 for a pool), the Stream, the act (arc, ignite, corrode, pool, heat, burst, dissolve, burn-through, snap, detune, charge, ground, hiss, boil, merge, flee, boost), position, strength. Its sounds come through `strike` events; this one is for the Governor and the picture. |

## Sound Socket agreement

Requests the Governor sends to the installed chip:

| Request | Fields |
|---|---|
| **Claim** | object id, tier (Thin, Medium, Full or Keeper), priority |
| **Strike** | object id, role, pitch, strength, pan, sample time, `echo` flag |
| **Sustain** | object id, pitch, level, harshness, pan (updates at tick rate) |
| **Couple** | two object ids, depth, duration |
| **Release** | object id. Tick Program jumps to its release section, then units return. |
| **SetLevel** | role bus, level, muted |

The `echo` flag asks the chip for its echo behaviour ([15](15-hardware-bay.md)). It costs a Thin claim if units are free. Otherwise, it plays at −12 dB on the object's own voice.

**Roles (ten):** kick, snare, hat, tom, clang, bass, lead, pad, pluck, bell.

**Chip Report,** written at each chip tick:

| Field | Meaning |
|---|---|
| Unit ownership | 23 entries: owner object or free |
| Aux pips | State of Noise and DAC, where a chip has them |
| Pressure stage | 1 to 4 |
| Per voice | Object id, amplitude (0 to 1), pitch (Hz), harshness (0 to 1), units held, sharing flag |
| Master | Peak, loudness estimate, clipping flag, kick transient flag |

## Chip descriptors

### Sound chip

| Field | Meaning |
|---|---|
| `id`, `name`, `revision` | `revision` matters for Cartridge versioning |
| `unitName` | Such as "operator" or "time slot" |
| `tickRate` | Hz |
| `tiers` | Units for Thin, Medium and Full ([16](16-sound-chips.md)) |
| `kits` | A default kit plus 2 variants, used by the Dice and Threshold |
| `keeperUnits`, `pressureFree`, `permanentUnits` | Keeper cost, stage 1 threshold, and any always-held units |
| `singleWire` | True if it can't render into separate role buffers |
| `aux` | Which auxiliary pips it has |
| `parameters` | Chip panel parameter list, with ranges and byte mapping |
| `roleRecipes` | One recipe per role |
| `tables` | What it installs into Working Memory |
| `coupling`, `thinning`, `sharing`, `echo` | Which method it uses to answer the universal laws ([15](15-hardware-bay.md)) |
| `tickBrightness` | Byte that shapes the Contact Tick |
| `crunchMap` | What low and high Crunch mean on this chip |

### Video chip

| Field | Meaning |
|---|---|
| `id`, `name`, `revision` | |
| `unitName` | Such as "fluid injector" |
| `resolutionRule` | Pixels along the short side, or adaptive |
| `tables` | What it installs into Working Memory |
| `reportMap` | How it shows pitch, loudness, harshness, kick and over-budget |
| `crunchMap` | What low and high Crunch mean on this chip |
| `touchGuides` | Whether it needs faint touch guides |
| `camera` | Optional (Session 8): `zoomSteps` (the zooms it settles on; Glyph, Prism and Silt use 1/3, 1/2, 1, 2, 3; missing = continuous with a 1× snap) and `rotate` (false on all seven until N2) |

### Working Memory: video banks

The video region (`$7000–$BFFF`, [13](13-corruption.md)) holds only the seated video chip(s), in two 10 KB banks: bank 0 `$7000–$97FF`, bank 1 `$9800–$BFFF` ([28](28-second-row.md), D61). The Master ROM keeps every chip's tables (`src/chips/video/tables.ts`) and installs them on seat, into the ROM image, the Clean Image and Working Memory.

| Address | Meaning |
|---|---|
| `$0024`, `$0025` | Bank directory: chip id + 1 in bank 0 and bank 1 (0 = empty). Written by the Sim; no Corruption reaches it |
| `$0026` | `$B0` (the Sim manages the banks) + a bit per bank whose chip is seated. Corruption reaches only seated banks |

Each chip has a **home address** in its **home bank**, where it sits when seated alone; the first row keeps its old addresses (Glyph `$7000`, Prism `$7800`, Cathode `$8800`, Copper `$9000`, Horizon `$B000`, Silt `$B800`). In a Threshold crossing whose two chips share a home bank, the second sits at the same offset in the other bank. Every chip's tables must fit one bank from their offset. A video control's address (and a Cartridge's `videoEdits`) is its home address.

## Style

One record per Style. Encyclopedia values are in [14](14-style-encyclopedia.md).

| Group | Fields |
|---|---|
| **Identity** | id, name, family, law sentence |
| **Pulse** | BPM, swing, beats per bar, grid, anchor pattern |
| **Harmony** | Scale, progression, Tide length in bars |
| **Rules** | Taboo list, density limit overrides (optional) |
| **Laws** | Gravity, edges, reflections, viscosity, elasticity, time |
| **Macros** | Default Leash, Crunch, Heat, Strangeness |
| **Form** | Epoch type ([23](23-music-and-audio-spec.md)) |
| **Visitors** | Likely list, with equal weights |
| **Corruption** | Maximum stage, healing rate multiplier |
| **Hardware** | Default sound and video chips |

**Taboos are data, using the closed list defined in [14](14-style-encyclopedia.md).** Add to the list if needed, and record it.

## Visitor

| Field | Meaning |
|---|---|
| `id`, `type` | One of the nine in [12](12-visitors.md) |
| `position`, `velocity`, `mood` | Mood is a 0 to 1 activity level |
| `seed`, `stayBars`, `units` | |
| `planted` | Ids of matter it created, all flagged `temporary` |

A Visitor isn't a matter kind. It's an actor that holds units and creates Intents.

## Dimension

| Field | Meaning |
|---|---|
| `slot` | 1 to 23 |
| `name` | From the catalogue in [14](14-style-encyclopedia.md) |
| `styleId` | Its Style |
| `overrides` | Any changed Style values |
| `palette` | From the table in [14](14-style-encyclopedia.md) |
| `kit` | Kit id, if not the chip's default |

Dimensions have no fixed start scene in v1. Loading rules are in [22](22-input-and-physics-spec.md).

## Ghost

| Field | Meaning |
|---|---|
| `id`, `lengthBars`, `startBeat` | |
| `intents` | List of Intents with times relative to `startBeat` |
| `muted` | |
| `colour` | Set by the main matter kind it contains |

**Position storage:** in Ghosts, positions are normalised as `x / width` and `y / height`, so that a Ghost scales to any screen.

## Flight Plan

An ordered list of steps, each with a Dimension slot and a length in bars. Plays once or loops.

## Cartridge

A Cartridge is the **recipe for a universe**, never its audio or its damage.

| Field | Meaning |
|---|---|
| `format` | Format version. **2** since Session 7 (Stream energies): a format 1 Cartridge opens with everything on Plasma; a format 2 Cartridge on a format 1 machine is refused ("from a newer machine") so an energy is never silently dropped. **3** for an open field ([26](26-navigable-space.md), Session 8). **4** for the Bay's second row ([28](28-second-row.md), Session 8): chip ids are 0–13, and a Cartridge naming a second-row chip (seated, pinned, a Daughterboard's second chip, or bench edits on one) is written as format 4, so an older machine refuses it instead of reading the id as some first-row chip. **Every Cartridge is written at the lowest format that holds it**: 2 closed, 3 open field, 4 second row (`cartridgeFormatFor` in `src/storage/cartridge.ts`). |
| `app` | App version that wrote it |
| `chips` | Sound (1 or 2) and video chip ids (0–13), **with revisions**, and which are pinned. A chip this build hasn't got falls back (sound A to Halcyon, B left empty, video to Nebula), its pin is dropped, and X-Ray's NOTE row says so; its edits wait for it and are saved again |
| `split` | Daughterboard split, if used |
| `dimension` | Slot and overrides |
| `macros`, `laws`, `levels`, `key`, `tempo` | Current values |
| `patchEdits` | Changes made in the Chip panel on the seated chips, if any, as [address, byte] |
| `videoEdits` | Video chip control edits, as [home address, byte]: written into the chip's bank wherever it's seated ([28](28-second-row.md)). Older Cartridges' absolute addresses are those home addresses |
| `benchEdits` | Changes on chips that aren't seated, as [chip id, half-relative key, byte]. Added within format 1: an older Cartridge has none, and an older reader ignores them |
| `matter` | Persistent objects only: Pulsars, Masses, Strings, Voids. Positions are fractions of the **home screen**: ±0.5 with a closed field, up to ±tiles/2 with an open one. |
| `field` | Optional, format 3: `{ tiles, camera: { nx, ny, zoom } }`. An open field's tiles (only 3 is legal; any other count above 1 becomes 3) and where the camera was, as fractions of the field (−0.5 to 0.5) and a zoom (1/3 to 3). Missing = closed. Loading opens the field before the matter is restored, and puts the camera back. The camera itself is never in Working Memory. |
| `ghosts` | Ghost list |
| `flightPlan` | If any |
| `kit`, `threshold`, `kindPatch` | The chip's kit, the Threshold pair, and the Chip panel's patch per matter kind |
| `energy` | The energy for new Streams (the ENERGY key). Format 2; missing = Plasma. Each `matter` record may also carry an `energy`, but only Streams use it, and Streams aren't persistent, so today it's always 0. |
| `seed` | Random seed (default 23) |
| `shape` | Aspect ratio it was made on |
| `label` | Title text and generated catalogue number |

### Rules

- **Never stored:** Working Memory damage, Corruption state, audio, Safe Light settings, personal data.
- **Versioning:** old chip revisions stay playable. A Cartridge uses the revision it records. If that's unavailable, it uses the nearest and notes it in X-Ray view.
- **Untrusted input:** every Cartridge gets strict validation. Limits are 64 KB uncompressed, 23 Ghosts, and 512 Intents per Ghost. On load, a Ghost of up to 4,096 is fitted to that limit, so older Cartridges still open; a longer one is rejected. Numbers get clamped to legal ranges. Text is treated as plain text only. Anything invalid gets rejected with a `CARTRIDGE READ ERROR` screen, never a crash.
- **Share links:** a compressed Cartridge in the URL fragment, if it's under about 8 KB. Larger ones are shared as a `.lsd23` file.
- **Reflow:** see [22](22-input-and-physics-spec.md).

## Settings

Stored per device, never in Cartridges: master volume, Safe Light, reduced motion, haptics, speaker voicing, glyph size, Marrow silicon seed, keymap, pinned chips.
