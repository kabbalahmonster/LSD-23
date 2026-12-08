# Checkpoint Pack 1 (Session 1)

**These are yours to judge.** I can test logic, timing, safety and screenshots, but not whether something sounds good, feels instant or is fun. Nothing below is marked as passed.

## Setup (once)

1. On the computer: `npm install`, then `npm run dev:lan`.
2. On your phone: install the dev certificate (see [PHONE-TESTING.md](PHONE-TESTING.md)), then open `https://192.168.219.13:5223/` in Chrome.
3. Turn the phone's volume to about half. The app starts at 70% master volume, behind a limiter.

For each checkpoint, a yes/no plus a sentence is plenty: what felt wrong, what you loved.

## H1: The kit. Lab: `/experiments/A-chip/`

*Would you happily loop this kit for ten minutes?*

- Press **Loop**, and leave it running while you do something else for a few minutes.
- Try all three **kit variants**.
- Switch **tier** to *Thin* and play every pad. Each sound should still be clearly a kick, snare, hat and so on ("the whole in every piece").
- Drag **Crunch** to both ends. Low is clean FM, high is a blown cartridge. Neither end should hurt.
- Press **Pressure demo** and listen as the voices thin, take turns and buzz.
- Do all of this on **headphones and on the phone speaker**. The kick has to work on the speaker.

## H2: Finger drum. Lab: `/experiments/D-latency/`

*Tapping on your phone, does it feel playable?*

- Finger-drum on the pad with **quantize off**, then **on**. Which feels better?
- Toggle **haptics**. Does the buzz make it feel tighter?
- Optional: film the tap in slow motion with the phone's speaker in shot, and count frames from finger contact to the sound.

## H3: 60-second test. The app: `/`

*Does a newcomer make a beat in 60 seconds, with no instructions?*

- Hand the phone to someone who has never seen it. **Say nothing.** Time a minute.
- Did they make something they'd call a beat? What did they try first?

## H4: On-beat physics. The app

*Do the hits feel physically real?*

- Hold to grow a big Mass, and **throw** it at another Mass or at a wall.
- Collisions are nudged onto the beat ("Beat Steering"), and the big flash waits for the grid ("Deferred Flash").
- Can you spot the cheat? Does anything feel fake, or late?

## H5: The Look. The app, and lab `/experiments/E-look/`

*Does it look gorgeous on the phone, without getting hot?*

- Play for **20 minutes**. Does the phone get hot, or the picture stutter?
- In lab E, try the quality levels 0–4 and the **Crunch** slider. Tell me which level your phone picks, and how it looks there.
- Is the Bang (three-finger hold and release, or the Crunch button in the Macro Deck) exciting without being blinding?

## H9: The kill question (after H1, H3 and H4)

*Is it fun with the graphics ignored?*

- Honestly: is the core loop (Pulsars, distance-as-rhythm, throwing Masses through a groove) fun on its own?

## H10: The slice. The app

*Make a groove on your phone. Does it hang together?*

- Double-tap to plant Pulsars, park Masses around them on the Beat Rings, drag Streams for melody, tap to play along.
- Pile on matter until the **Operator Strip** at the top fills up. Can you hear and see the voices get stressed: thinner, taking turns, then buzzing?
- Pull down on the Operator Strip for the **Macro Deck**. Try the Leash from Locked to Feral.

## H11: Phone speaker

*Do the drums still work on the phone's speaker?*

- Repeat a bit of H10 on the speaker alone. Is the kick still there? Does anything vanish?

## Gestures, for reference

| Do | Get |
|---|---|
| Tap | Pulse (a ripple, a bell) |
| Double-tap | Pulsar (rhythm beacon) |
| Hold | Mass, growing (bass); let go gently to park it, or throw it |
| Drag | Stream (lead) |
| Flick | Spark spray (hats) |
| Two fingers, press and lift | String (pluck) |
| Two fingers, pinch | Void (black hole) |
| Three fingers, hold and release | Big Crunch, then Bang |
| Tap / drag / hold an object | Strike it / move it / (Inspector: next session) |
| Fling an object off-screen | Delete it |
| Long-press the Operator Strip | Panic (clear the world) |
| Desktop | See [11-platform-strategy.md](../design/11-platform-strategy.md). A, S, D, F, G, W and E create matter; Space is the Crunch; Backquote opens the Macro Deck. |
