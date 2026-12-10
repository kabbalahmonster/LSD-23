# Guide drafts: Corruption 4–5, MIDI, gamepad, tilt (Session 5)

Draft sections for the lead to merge into docs/OPERATORS-GUIDE.md. Checked against the code in this worktree.
Numbers come from `src/memory/corruption.ts`, `src/render/fake-crash.ts`, `src/input/{gamepad,midi,tilt}.ts`.

---

## Section 10, Corruption: replace the stage table and the "backordered" lines

| Strangeness | Stage shown | What happens | Damage |
|---|---|---|---|
| Under 0.3 | None | Nothing | |
| 0.3 to 0.55 | **1 FLICKER** | Rare, brief bit flips. Was that a glitch? | 1 byte every 2 s |
| 0.55 to about 0.68 | **2 SLIP** | Voices swap patches, colours bleed | 4 bytes/s |
| About 0.68 to 0.8 | **3 ROT** | Tables scramble, drum programs mutate | 23 bytes/s |
| 0.8 to 0.9 | **4 MUTINY** | Drum programs overwrite each other. At Feral, the Governor's own tables get hit | 230 bytes/s |
| 0.9 and up | **5 FAKE CRASH** | Mutiny, and now and then the whole machine goes down. See below | 230 bytes/s |

**Under 0.1 (Alone) there's no Corruption from any cause, except the Stress button.** Pressure stage 4, Heat and Crunch both at maximum, or a Parasite nearby raises the stage by one, up to the Style's cap. Most Styles cap it well below 5.

(Leash paragraph, replace the last sentence:) At Feral, the Governor's own memory is in reach from stage 4: the grid, the swing and the scale itself. **To enjoy it safely: raise Strangeness with the Leash tight.**

### The Fake Crash

**It isn't broken. It looks broken.** At stage 5, with the Leash at 0.5 or looser, the picture can lock into a screen of garbage tiles and the sound can freeze into a short, buzzing loop, for 1 or 2 bars. Then, on a downbeat, the machine boots again with its chime, and the groove comes back exactly where it would have been.

- **Touch still works.** **Touch the garbage** to punch a hole and see the world still going underneath. **Each new touch stutters the buzz.** Anything you make meanwhile is really there when it comes back.
- **The reboot heals everything.** All damage and all stuck bits are gone, as if you'd pressed Reseat.
- **To end it early: press Reseat** (or **R**). It ends on the next downbeat.
- It happens at most once every 23 bars. On a Leash tighter than 0.5 it never happens: you get Mutiny instead, because the Keeper's beat comes first. The panels stay usable the whole time.
- **Safety, plainly:** the garbage is dim, and it doesn't move or flicker. It changes the screen once when it starts and once when it ends. Safe Light still checks it, like everything else. With **Reduced motion** on, it fades in and out instead of cutting. The buzz goes through the limiter like every other sound.

**[n]** *The boot screen afterwards says nothing happened. Compliance agrees with the boot screen. — Compliance*

---

## Section 7, Laws: Gravity row

| **Gravity** | None, Down, Well, Wind, Tilt | Well pulls to the centre, Wind pushes sideways. **Tilt follows the real floor: tilt the phone and everything slides that way. Lay it flat and things float.** |

- **To use Tilt: choose Tilt in the Laws panel.** Some phones ask first whether the unit may read the motion sensor. Say yes. If the Law arrived in a Cartridge, the phone asks on your next tap.
- No sensor, or you said no: it acts like Down, and the panel says `TILT: SENSOR NOT FITTED` (or `TILT: SENSOR REFUSED. DOWN INSTEAD`). Nothing else changes.
- Turning the screen sideways is fine. Down stays down.

(Remove "Tilt is greyed out … Backordered." Tilt is now greyed out only in a browser with no motion support at all.)

---

## Section 7, SERVICE MENU table: new row

| **MIDI in** | Off | Notes and knobs from a MIDI controller. Turning it on asks the browser for permission. The note says `Listening`, `No device yet`, `Access refused` or `Not in this browser`. |

---

## New section (after Section 12, Desktop Keys): Controllers

**Plug things in. Nothing needs them.** Everything below does something you can already do with a finger. It's just quicker.

### Gamepad

**Press any button to wake it.** Two small rings appear: those are your two fingers. They fade when you leave the pad alone.

| Control | What it does |
|---|---|
| **Left stick / right stick** | Move finger L / finger R |
| **A or LB (hold)** | Finger L on the glass: tap, hold, drag, flick and throw, exactly like a finger |
| **RB (hold)** | Finger R on the glass |
| **LB and RB, pressed together** | Two fingers: **move the sticks apart for a String, push them together for a Void** |
| **X** | Sparks at finger L, thrown along the left stick |
| **Y** | Pulsar at finger L |
| **B (hold)** | Void at finger L, growing while held |
| **LT / RT** | Pull Crunch / Heat up from where it is. Let go and it goes back |
| **Start** | Hold. Twice: full stop |
| **Back** | Capture. Hold to arm Capture Next |
| **D-pad up** | Dice |
| **D-pad down (hold)** | Big Crunch. Let go to Bang |
| **D-pad left** | Reseat |
| **D-pad right** | Macro Deck |

Only the first pad plays. Unplug it mid-gesture and everything it was holding lets go.

### MIDI

**Turn on MIDI in, in the SERVICE MENU, then play.** Any channel.

| Input | What it does |
|---|---|
| **Pads from note 36 up** | Strike your objects in the order you made them, like the number row, as hard as you hit |
| **Any other note** | A Pulse: higher notes land higher up the screen |
| **Sustain pedal** | Hold while it's down |
| **CC 70 to 74** | Leash, Crunch, Heat, Threshold, Strangeness |
| **CC 75 to 78** | Viscosity, Elasticity, gravity strength, reflections |

Clock sync is backordered.

---

## Changelog line

- Corruption stages 4 MUTINY and 5 FAKE CRASH. Tilt gravity. Gamepad. MIDI in (SERVICE MENU).

## Coverage table rows to add

Fake Crash; Mutiny; Tilt (Gravity Law); MIDI in (setting); gamepad map; MIDI map.

## Lines to change

- The "Stages 4 and 5 are backordered" line and "needs a stage that's backordered" in Section 10.
- The Tilt "greyed out … Backordered" text in the Laws table.
