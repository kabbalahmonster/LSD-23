# 00: Mission

## Mission statement

**LSD-23 lets anyone make music by throwing light around.**

It is a physics playground and a lo-fi arcade groovebox in one, where every ripple, spark and collision is both something you see and something you hear. You don't operate it so much as disturb it, and it answers in rhythm.

## What it is

A web app that fills the whole screen with a dark void. Touch creates matter: waves, particles, masses and plasma. Matter moves under physical laws you can bend, including gravity, reflection, wrapping and viscosity. A flagship FM sound engine, modelled on the limits of 16-bit-era sound chips, voices everything that happens. A layer of musical guardrails keeps the result in time and in key for as long as you want it to.

**Lineage:** the touch-and-flow delight of fluid-light toys, the immediacy of a groovebox, and the resourcefulness of 16-bit game composers.

**The fiction:** it's a Generated Experience Engine, a cheap old computer projecting a holographic universe. The screen is the universe's boundary, and you're touching it from the outside ([18](18-lore.md)).

## The guiding principle: limitation as physics

Old game composers had too few voices, so they cheated. They rapidly switched a voice's timbre to fake a drum kit, arpeggiated at frame rate to fake chords, and spent a channel on echo. Those tricks came from scarcity, and they sound great.

Most retro-style synths apply the *sound* of those limits as an effect. We make the **scarcity itself real**, then let the player watch and hear the universe improvise around it. Crowd the void and the music doesn't just get louder. It gets thinner, flickery, more ingenious and more arcade.

## Design principles

When two ideas conflict, the higher one wins.

1. **One world, two senses.** Nothing makes sound without being visible, and nothing that matters is silent. Decorative light is allowed when something audible causes it. If a feature only exists in one sense, redesign it.
2. **Touch first, read never.** Everything essential must be discoverable by poking it. There's no tutorial text and no menu before the first sound.
3. **The finger is never late.** Musical quantization may delay a *consequence*, but a touch always gets an instant response.
4. **Good by default, wild by choice.** A first-timer sounds good straight away. Freedom is a control you loosen, not a mode you lose.
5. **Constraints you can see.** Every limit is on screen as part of the world, never hidden as an error or a silent failure.
6. **Stay alive.** Loops are remembered gestures, not frozen audio, so they keep reacting when the laws change.
7. **Lo-fi on purpose.** Grit, aliasing and chunky colour are the material, not a retro skin. Crunch is adjustable, but the app's native tongue is the arcade.

## Who it's for

| Player | What they want | What serves them |
|---|---|---|
| **The Poker** | Pretty lights and instant delight. Has never made music. | Locked Leash, gestures, a first-touch ritual |
| **The Groove Maker** | A beat worth keeping, in five minutes. | Pulsars, ghosts, dimensions, export |
| **The Chip Nerd** | To abuse an FM engine and swap patches. | Chip panel, tick macros, Feral Leash |
| **The Drifter** | An ambient soundscape to sink into. | Feral dimensions, long decays, self-running worlds |

## What success feels like

- A non-musician makes something they'd call a *beat* within **60 seconds**, with no instructions.
- Someone with the sound off still senses the rhythm. Someone with their eyes closed still senses the motion.
- A chip-music fan hears it and asks, "wait, what chip is this?"
- People lose time to it.

## Non-goals (for now)

- **Not a DAW.** No timeline, piano roll, or multitrack editing.
- **Not an emulator.** We take inspiration from real chips but aren't bound to them, and we don't aim for register-accurate behaviour. See [03](03-sound-engine.md).
- **Not a sample-pack player.** The sound is synthesized. The only samples are ones the world itself captures.
- **Not a game.** No score, no fail state, no levels to unlock.
- **Not a physics simulator.** When the physics and the groove disagree, the groove wins, and the fudge should feel like magic.
