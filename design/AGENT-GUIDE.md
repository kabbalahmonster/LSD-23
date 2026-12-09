# Agent Guide

**You've been asked to build LSD-23 from this design pack. Read this page first.** It tells you what the pack is, what outranks what, how to proceed, and when to stop and ask.

![How the pack fits together](images/10-doc-map.svg)

## What you're building

A web app that fills the screen with a dark void. Touch creates matter: ripples, sparks, masses, plasma. Physics moves it. Every motion is simultaneously light and sound, produced by a fictional computer with swappable sound and video chips. A layer of musical rules keeps the result in time and in key, as strictly as the player wants. It's a physics playground and a lo-fi arcade groovebox in one.

Design for a phone first. It must also work in a desktop browser, and later be wrapped as an Android app.

## The 12 rules that must never break

If an implementation choice would break one of these, it's wrong, however convenient it is.

1. **One world, two senses.** Everything that matters makes sound, and everything audible is visible. Both come from the same simulation. Decorative particles are allowed, as long as something audible caused them.
2. **The finger is never late.** A touch gets an instant response, even when the musical hit waits for the grid.
3. **Audio is the master clock.** Visuals never drive time.
4. **The audio thread never waits.** It doesn't allocate, lock or block while running.
5. **If it can be heard, it lives in the Audible World.** Sound never depends on the GPU, and the Visible World never feeds back. Physics never depends on the audio thread's timing.
6. **Space is time.** Wavefronts travel 0.5 su per bar, so distance from a Pulsar is a position in the bar.
7. **Every chip has exactly 23 of something, and they're conserved.** Units are claimed, shared and returned, and never created or destroyed.
8. **Everything is data.** Patches, recipes, scales, palettes and Styles are tables in Working Memory, read through safe decoders.
9. **Corruption only reaches Working Memory.** Real code is never modified. Damage always heals, and it's never saved.
10. **Safety sits after the sockets.** The limiter and Safe Light can't be reached, disabled or bypassed by any chip, Cartridge, Style or Corruption.
11. **Touch first; every musical result is reachable by touch.** Desktop is faster, never more capable. The world always fills the screen.
12. **Good by default, wild by choice.** A newcomer sounds good in 60 seconds, with no instructions and no text.

## Authority order

When documents disagree, the higher one wins. **Record any conflict you find in the build log, and fix the lower doc.**

| Rank | Source | Role |
|---|---|---|
| 1 | The owner's latest instruction | Beats everything |
| 2 | [10 Decisions](10-decisions.md) | What's been settled |
| 3 | This guide | Rules and process |
| 4 | Specs: [20](20-system-spec.md), [21](21-data-model.md), [22](22-input-and-physics-spec.md), [23](23-music-and-audio-spec.md), [24](24-test-plan.md) | Exact behaviour and numbers |
| 5 | [09 Roadmap](09-roadmap-and-experiments.md) | Order and scope |
| 6 | Reference data: [14 Styles](14-style-encyclopedia.md), [16 Sound Chips](16-sound-chips.md), [17 Video Chips](17-video-chips.md), [15 Hardware Bay](15-hardware-bay.md), [12 Visitors](12-visitors.md), [13 Corruption](13-corruption.md), [25 Operator's Guide rules](25-operators-guide-guide.md) | What each thing is and does |
| 7 | Concept: [00](00-mission.md) to [08](08-architecture-and-stack.md), [11](11-platform-strategy.md), [18 Lore](18-lore.md) | Intent, feel and reasoning |
| 8 | Images | Illustrations. If an image disagrees with text, the text wins. |
| Not binding | [19 Brainstorm](19-brainstorm.md), [Wild Ideas](wild-ideas.md) | Backlog. **Don't build these unless they appear in the roadmap, or the owner asks.** |

**Intent matters too.** Where the letter of a spec would clearly work against the concept (say, a number that feels terrible), tune it and record what you did. Numbers are starting points. Rules aren't.

## Reading order

**Everyone, before anything else:**

1. This guide
2. [README](README.md) and [Glossary](glossary.md)
3. [00 Mission](00-mission.md)
4. [10 Decisions](10-decisions.md)
5. [09 Roadmap](09-roadmap-and-experiments.md)
6. [20 System Spec](20-system-spec.md)

**Then, depending on your task:**

| Working on | Read |
|---|---|
| Gestures, input | [02](02-interactions.md), [22](22-input-and-physics-spec.md), [11](11-platform-strategy.md) |
| Physics, matter | [01](01-world-and-behaviours.md), [22](22-input-and-physics-spec.md), [21](21-data-model.md) |
| Sound chips | [03](03-sound-engine.md), [15](15-hardware-bay.md), [16](16-sound-chips.md), [23](23-music-and-audio-spec.md) |
| Governor, musical rules | [05](05-musical-guardrails.md), [14](14-style-encyclopedia.md), [23](23-music-and-audio-spec.md) |
| Sound-to-light links | [04](04-sound-mapping.md), [23](23-music-and-audio-spec.md), [17](17-video-chips.md) |
| Video chips, rendering | [07](07-visual-language.md), [15](15-hardware-bay.md), [17](17-video-chips.md), [20](20-system-spec.md) |
| Interface | [06](06-interface.md), [07](07-visual-language.md), [11](11-platform-strategy.md) |
| Styles, Dimensions | [14](14-style-encyclopedia.md), [21](21-data-model.md), [23](23-music-and-audio-spec.md) |
| Visitors | [12](12-visitors.md), [18](18-lore.md) |
| Corruption, Tick Programs | [13](13-corruption.md), [23](23-music-and-audio-spec.md), [18](18-lore.md) |
| Cartridges, saving | [21](21-data-model.md), [22](22-input-and-physics-spec.md) |
| Any text a player will see | [18](18-lore.md), for voice |
| Anything a player can see, hear or do | [25](25-operators-guide-guide.md), and update the [Operator's Guide](../docs/OPERATORS-GUIDE.md) |
| Testing | [24](24-test-plan.md) |

## How to work

### Follow the roadmap in order

[09](09-roadmap-and-experiments.md) defines phases and gates. **Don't start a phase until the gates of the previous one have passed.** Phase 0 experiments are throwaway on purpose, and they exist to answer questions cheaply. Don't start by building the architecture for fourteen chips.

**Build one thing that works, then the next.** One chip that's wonderful beats seven that are adequate.

### Keep a build log

Create and maintain `design/BUILD-LOG.md`. Add a dated entry for:

- Each design decision you make where the specs are silent
- Each conflict you find between documents, and how you resolved it
- Each number you change, and why
- Each human checkpoint and its result
- Each experiment's outcome

Keep it brief. When a decision changes the design, **update the relevant doc too**. The pack must stay true.

### Keep the Operator's Guide true

The [Operator's Guide](../docs/OPERATORS-GUIDE.md) is how a player learns the instrument after the first minute. **Every change a player can see, hear or do updates the guide in the same work, or the work isn't done.** That includes new features, changed behaviour, renamed labels, changed keys and thresholds, and removals. [25](25-operators-guide-guide.md) holds the voice, the limits, templates and the coverage table. Specialists update it too, or report exactly what needs changing, so the lead can.

### When the specs are silent

1. Check the concept documents and the 12 rules.
2. If the choice is small and reversible, choose the simplest option that fits. Log it and move on.
3. If it changes how the app feels, the scope or the architecture, **ask the owner**.

### Stop and ask the owner when

- A **human checkpoint** is due ([24](24-test-plan.md)). You can't judge these yourself.
- An experiment has failed and its fallback changes the product.
- A **budget** can't be met on the phone.
- You'd need to add a server, an account system, analytics or a paid service.
- You'd need a dependency with a copyleft or unclear licence.
- Something would weaken a safety feature. (The answer's almost certainly no.)
- You're about to **push, merge, release or publish** anything.

### What you can and can't verify

**You can verify:** logic, tests, offline audio renders, screenshots, performance traces in a desktop browser, safety checks, and the Combo Crawler.

**You can't verify:** whether a kit sounds good, whether a touch feels instant, how the app performs on the owner's phone, or whether it's fun. **Never say any of these pass unless the owner has told you so.** Prepare a build, write clear steps for what to try, and ask.

### Testing on a phone

AudioWorklet and shared memory need a secure context, so testing over a local network needs HTTPS. Set up a local certificate or tunnel in Phase 0. Give the owner a URL and a short list of what to try.

### Git

- Work on a branch. Keep commits small and focused.
- Only commit or push when the owner's instructions allow it. If they haven't said, ask.
- Never force-push or rewrite shared history without permission.

## Things to avoid

| Don't | Why |
|---|---|
| Emulate real chips, or copy code from emulators | The chips are fictional, and many emulator cores are copyleft. This repo is MIT. Study behaviour, not source. |
| Use real game audio, samples, console trademarks or game names in the product | Non-goal, and a legal risk. "Genesis" appears in the docs only as a design reference. |
| Add a tutorial, splash screen or text before the first touch | Breaks the first-minute design. The Operator's Guide is for after it, and is never required. |
| Ship a change a player would notice without updating the Operator's Guide | The interface needs context after the first minute, and a wrong manual is worse than none |
| Put musical logic in chips, or chip logic in the Governor | Breaks the socket agreement |
| Write Style-specific or combination-specific code paths | 1,127 combinations can't be hand-tuned. Styles are data. |
| Add a timeline editor, accounts, unlocks, or a big effects rack | Against the mission ([19](19-brainstorm.md)) |
| Explain the lore in the app | Never explain. **Never reveal that the player is the 24th operator**, in the app or in marketing copy. It's fine in the design docs. |
| Make Safe Light or the limiter optional by a Cartridge or preset | Absolute rule |
| Hide failures | Report them honestly, with the evidence |

## What "finished" means

**Version 1.0** is everything in Phases 0 to 4 of the [roadmap](09-roadmap-and-experiments.md), passing the [test plan](24-test-plan.md), and with the release checklist complete. Features marked as backlog are out of scope.

## Starting the work

Start here:

1. Read the "everyone" list above.
2. Create the build log.
3. Set up tooling, local HTTPS and phone testing.
4. Start **experiment A**: the audio-only chip and kit, in `experiments/A-chip/`.
5. Bring it to the owner for checkpoint H1.

## Prompt for starting an agent

The owner can give a fresh agent this:

> Read `design/AGENT-GUIDE.md` and follow it. You're building LSD-23 from the design pack in `design/`. Begin with the reading list, then tell me in a few sentences what you understand the project to be, and what you'll do first. Then start on the next unfinished item in the roadmap. `design/BUILD-LOG.md` shows what's been done, if it exists. Stop at each human checkpoint so I can judge the result.
