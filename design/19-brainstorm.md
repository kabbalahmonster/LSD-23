# 19: Brainstorm

The backlog. Unlike [wild ideas](wild-ideas.md), which collects strange possibilities, this page leans toward gaps: things people will expect, or problems we'd run into anyway.

**Status:** everything rated **Core** here, plus Flight Plan, has been moved into the specs and the [roadmap](09-roadmap-and-experiments.md) for v1. **Everything else is out of scope unless the owner asks.** This page isn't binding, and where it differs from the specs, the specs win.

**Ratings:** **Core** means the project needs it. **Soon** means it's worth adding after v1. **Someday** is nice to have. **Maybe** could go either way.

## The original top ten

All of these are now in v1, listed with the most important first:

1. **Tiny Speaker design:** phone speakers can't play the bass this design relies on.
2. **Auto-Engineer:** the Governor protects the notes, but nothing protects the mix.
3. **Always-On Capture:** "that was great, keep it", after the fact.
4. **Levels and mutes:** a groovebox with no way to mute its drums.
5. **Haptics:** a third sense, on the device you're designing for.
6. **Hold:** right now, there's no way to stop or pause the universe.
7. **Combo Crawler:** the only realistic way to check 1,127 combinations.
8. **Cartridge versioning:** updating a chip would otherwise change people's saved work.
9. **Flight Plan:** a simple way to chain Dimensions into a whole track.
10. **The Dice:** a one-touch answer to "what do I do now?"

---

## Gaps in the instrument

| Idea | What it is | Why | Rating |
|---|---|---|---|
| **Levels and mutes** | Volume and mute per matter kind and per Ghost. Could be physical: drag a kind's pip group up or down. | There's currently no mixer. Dropping the drums out is a basic groovebox move. | **Core** |
| **Always-On Capture** | The app constantly keeps the last few bars of Intents. A single touch turns what you just played into a Ghost. | The best moments are the ones you weren't recording. It's also cheap, since it stores gestures rather than audio. | **Core** |
| **Hold** | Freezes physics while the sound hangs, then releases on a beat. Also a true stop. | "The world never pauses" is good for panels, but players still need a way to stop and breathe. | **Core** |
| **The Dice** | Rolls a new, musically safe Dimension, or re-rolls only one aspect: scale, kit, laws, chip. | Blank-canvas moments are the enemy. It also shows off combinations people would never choose. | **Core** |
| **Panic** | One gesture clears all matter, with a satisfying sweep. | Cooling takes time, and people will want a clean slate. | **Core** |
| **Undo** | Undoes the last gesture or the last change to a control. | Live physics makes this tricky, but a misplaced drag can ruin a groove. | **Soon** |
| **Flight Plan** | A simple chain of Dimensions and bar counts that plays itself. A song mode, with no timeline. | Otherwise there's no way to make a whole track without performing it live. | **Soon** |
| **Ghost editing** | Trim, thin, quantize, halve or double a Ghost. | Ghosts are the main way to build a groove, and they're currently take-it-or-leave-it. | **Soon** |
| **Macro recording** | Ghosts also capture movements of the Big Five. | Filter sweeps and Threshold crossings are half of the performance. | **Soon** |
| **Tap tempo** | Tap a Pulsar to set the speed of light. | Expected on anything rhythmic, and easy to do. | **Soon** |
| **Snapshots** | Quick slots storing a scene's matter and macros for instant recall. | The performance layer between Ghosts and full Dimensions. | **Someday** |

## Sound

| Idea | What it is | Why | Rating |
|---|---|---|---|
| **Tiny Speaker design** | Every kit has to work on a phone speaker: kicks and subs need upper harmonics, and everything must make sense in mono. An optional "phone speaker" voicing could add saturation. | Touch-first means most first listens happen on a tiny, often mono speaker. A sub-based kick may simply disappear, and panning may do nothing. | **Core** |
| **Auto-Engineer** | Invisible mix management: one sub at a time, mono low end, automatic gain and ducking, per-role frequency slots. | Governor handles rhythm and pitch, but a mix can still turn to mud with everything in key. | **Core** |
| **Loudness target** | All Styles and chips aim at a consistent loudness. | Switching from Ambient on Dust to Gabber on Tin Whisker shouldn't be a shock. | **Core** |
| **Tunings beyond 12 notes** | Just intonation, gamelan-style and other microtonal scales. | The chips can do it, and it's a real difference from most music apps. | **Soon** |
| **Odd meters by default** | Dimensions that live in 5, 7 or 23. | The Law of Fives deserves its own groove. | **Someday** |
| **Binaural mode** | On headphones, matter moves around your head, with height and distance. | Strongly suits the idea of being inside a projection. | **Someday** |
| **Tempo drift and gravity** | Masses bending local time: Pulses near a heavy Mass slow down. | Real relativity, and a new kind of groove that's hard to get any other way. | **Maybe** |

### A gap in the Style list

The 23 Styles lean heavily on UK, European and American club and rock traditions, with Dub as the main exception. Rhythm systems such as **Afrobeat, Amapiano, Baile Funk, Dancehall, Cumbia, Bhangra, Gamelan, and Reggaeton** have very different ideas about where weight falls. They'd make the universe's physics more interesting too. Because Styles are just data, these could arrive as **Style Packs**. If added, they deserve the same care as the others, ideally with input from people who know them. **Rating: Soon.**

## Mobile realities

| Idea | What it is | Why | Rating |
|---|---|---|---|
| **Haptics** | Kicks and impacts vibrate the phone, and pressure stages feel different. Vibration works in Chrome on Android, but not Safari, so it's always a bonus. | A third sense, right under the finger. It might even hide some of the audio latency, which is worth testing in experiment D. | **Core** |
| **Thermal manager** | Watches frame times and quietly lowers quality before the phone overheats. | Long sessions on Nebula are a real concern. | **Core** |
| **Interruptions** | What happens when a call comes in, the tab sleeps or the headphones unplug. Resumes on a downbeat. | These will happen, and currently nothing says how to respond. | **Core** |
| **Latency calibration** | A quick tap-along test to line up visuals with what you hear, especially over Bluetooth. | Sound and light being in sync is the whole point, and Bluetooth breaks it. | **Soon** |
| **Screen-off playback** | Keep Attract Mode audio going with the phone locked. Browser limits may apply and need testing. | Useful for Ambient and background listening. | **Someday** |
| **Second screen** | Phone as controller, with the picture on a TV or projector. | Turns it into a VJ tool and a party piece. | **Someday** |

## Sharing and community

| Idea | What it is | Why | Rating |
|---|---|---|---|
| **Cartridge versioning** | Each Cartridge records the chip revisions it was made with, and old revisions stay playable. | Otherwise every chip improvement silently changes everyone's saved music. It's much easier to design in now. | **Core** |
| **Cartridge safety** | Treat every shared Cartridge as untrusted input: size limits and strict validation. | Shared links are a way into the app. The sandbox helps, but only if the parser is careful too. | **Core** |
| **23-second clip** | One touch exports a short video and audio clip, framed for social media. | Probably the single best way for this to spread. It's a very visual, very shareable thing. | **Soon** |
| **Stem and loop export** | Export per-matter stems, seamless loops and MIDI. | Lets people take their ideas into a real DAW. | **Soon** |
| **Exquisite Corpse** | Pass a Cartridge along, with each person adding one Ghost. | Most of the fun of multiplayer, with none of the networking. | **Soon** |
| **Modding** | Users write their own Tick Programs, patches, Styles and even simple chips. | Tick Programs are already sandboxed, so sharing them is unusually safe. | **Someday** |
| **Gallery** | An online place to find and share Cartridges. | Requires a backend and moderation, so it conflicts with the current no-server plan. | **Maybe** |
| **Live duet** | Two people in one universe, sharing the 23 in real time. | Thrilling, but network latency is hard, and much of the engine would need rethinking. | **Maybe** |

## Access and learning

| Idea | What it is | Why | Rating |
|---|---|---|---|
| **Colour-independent roles** | Matter kinds are also told apart by shape and motion. | The design relies on hue to signal role, which fails for colour-blind players. | **Core** |
| **Play with eyes closed** | A mode built around sound and haptics, with audio cues for edges and objects. | One world, two senses means either sense should nearly work alone. Our own Blindfold Test becomes a feature. | **Soon** |
| **Play without sound** | Strong visual and haptic rhythm for deaf and hard-of-hearing players. | Same reasoning, and the Silent Test is already in the plan. | **Soon** |
| **Hidden Lessons** | Dimensions that quietly teach FM, syncopation or harmony through play. | It could be one of the most intuitive ways to learn FM anywhere. | **Someday** |

## Lore and world

| Idea | What it is | Why | Rating |
|---|---|---|---|
| **Service Bulletins** | Release notes written as in-universe bulletins from Liminal Sonic Devices. | Costs almost nothing and turns every update into a piece of story. | **Soon** |
| **Diegetic errors** | Browser-not-supported and offline messages are written as hardware faults. `NO CARRIER`. | The dull moments become part of the fiction. | **Soon** |
| **Persistent Home universe** | Your home Dimension survives between sessions. Things have moved while you were away, and the Visitors have been busy. | Makes it feel alive and gives a reason to return. | **Soon** |
| **Date events** | Quiet changes at 23 minutes past the hour, on the 23rd and on 2/3 or 3/2. Device clock only. | A very fitting secret, and suits the enigma. | **Someday** |
| **Fake period material** | A 1983 magazine advert, a warranty card and a trade-show flyer. | Supports the Service Manual, and could reach people outside the app. | **Someday** |
| **Numbers Station** | A hidden Dimension where Psalm reads out digits. They could actually decode to something. | The seed of a small alternate-reality game. | **Maybe** |

## Project and engineering

| Idea | What it is | Why | Rating |
|---|---|---|---|
| **Combo Crawler** | An automated tool that runs every Style and chip combination offline, checking for silence, clipping and invalid audio. | No human will ever check 1,127 combinations. Requires offline rendering, which we want for export anyway. | **Core** |
| **Stay private by design** | No analytics by default; any measurement is opt-in and local. | Simple to promise now, and it fits an offline, no-account app. | **Core** |
| **Project instructions file** | A short guide for future coding sessions: the docs are the source of truth, and here are the core rules. | **Done:** see the [Agent Guide](AGENT-GUIDE.md). | Done |
| **A licence for the lore** | The whole repo is MIT, which also lets anyone reuse the story, names and art. Consider a separate licence such as Creative Commons for those parts. | Worth deciding before going public. Your call. | **Soon** |
| **Spoiler policy** | The design docs state the 24th-operator secret outright, and the GitHub repo is public. | **Decided: that's fine.** A reward for those who look. | Done |
| **Name check** | Have someone look into names before launch: LSD-23, Liminal Sonic Devices and the chip and console names. | I haven't checked any of them for existing trademarks. | **Soon** |

## What I'd resist

These all sound reasonable, but I'd leave them out, at least for now.

- **A timeline or piano-roll editor.** It would turn this into a worse version of a DAW.
- **Generative AI for music.** The Visitors' simple, inspectable algorithms fit the fiction better, and work offline. A black box would undermine the "cheap old computer".
- **Accounts, progression and unlocks.** They'd pull it toward being a game, against the mission.
- **A big effects rack.** Echo that costs operators is a stronger idea than reverb that doesn't.

## The biggest consideration of all

Every idea here rests on assumptions that only a real sound can test: whether the kit is good, whether a touch feels instant, whether distance-as-rhythm makes sense to anyone. Build **experiment A** before adding more ideas. Everything else will read differently after that.
