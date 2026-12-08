# 02: Interactions

**The gesture is the tool.** No palette, no tool selection, no modes. The way you touch the void determines what appears, so playing feels closer to hand percussion than software.

## Gesture vocabulary

### Making matter

| Gesture | Creates | Feels like |
|---|---|---|
| **Tap** | Pulse | Dropping a stone in water |
| **Flick** (fast short swipe) | Spray of Sparks | Flicking paint |
| **Hold** | Mass, growing while you hold (bigger is lower) | Charging a shot |
| **Hold, then throw** | Mass launched at your release velocity | Slinging a planet |
| **Drag** | Stream following your finger; height sets pitch | Drawing with plasma |
| **Double-tap** | Pulsar | Planting a flag |
| **Two fingers, press and lift** | String between them | Stretching a rubber band |
| **Two fingers, pinch inward** | Void at the midpoint | Crushing something |
| **Three fingers, hold and release** | The Big Crunch, then the Bang | Winding up, letting go |

### Touching what already exists

Only Masses, Pulsars, Strings and Voids can be grabbed. Sparks, Pulses and Streams are too ephemeral, so touches pass straight through them and it stays easy to play in a crowded scene.

| Gesture | Result |
|---|---|
| **Drag an object** | Move it. Snaps softly to Beat Rings when the Leash allows. |
| **Tap an object** | Strike it by hand: an instant finger drum. |
| **Rotate around a Pulsar** | Change its rate (a dial with no visible dial). |
| **Press and hold an object** | Inspector ring opens around it ([06](06-interface.md)). |
| **Fling an object off-screen** | Delete it, with a falling-pitch farewell. |

## Other input methods

Touch is the primary design target. Everything also needs to work on a desktop, where **the mouse says where and the keyboard says what**. The full mapping and its rules are in [11 Platform Strategy](11-platform-strategy.md).

| Touch | Mouse & keyboard |
|---|---|
| Tap, flick, hold, drag, double-tap | The same, with the mouse |
| String (two fingers) | Right-drag |
| Void (pinch) | Hold E, or pinch on a trackpad |
| Big Crunch | Hold Space, release to Bang |
| Finger-drum on objects | Number row strikes objects in creation order |
| *(none: desktop extra)* | Hover previews pitch and beat position; wheel adjusts the object under the cursor |

**Possible later inputs:** device tilt as gravity (the phone becomes a snow globe), MIDI in and clock sync, gamepad (fitting for the theme), microphone as a disturbance source.

## Time gestures: capture and Ghosts

To make a loop, you tap the **Ghost** control, play, and at the end of 1, 2, 4 or 8 bars your gestures come back as a **Ghost**: pale fingerprints that re-perform what you did, every cycle, forever.

Ghosts record **gestures, not audio**. Change gravity and your loop reshapes itself in response. Layer several, mute any by flicking it away, and you have a groovebox pattern that's still alive.

## The first minute

No splash screen, no menu, no "click to start". Browsers require a user gesture before audio can start, and we make that requirement into the opening moment.

| Time | What happens | Why |
|---|---|---|
| **0s** | A black void. One faint point of light, breathing slowly. | Invites touch with no words |
| **First touch** | Ripple and a huge, warm chord, as if something woke up. | Unlocks audio; delivers instant reward |
| **~2s** | A soft heartbeat Pulsar fades in where they touched. Beat Rings faintly appear. | There's now a groove underneath them |
| **~5s** | They tap again. It lands in key and in time. | "Oh, I can't get this wrong" |
| **~15s** | They hold or drag by accident and discover new matter. | Discovery by poking |
| **~45s** | Corner glyphs fade up, only now. | Depth stays hidden until they've had their fun |
| **Later** | Silent nudges: an idle phone shows a ghost finger demonstrating one undiscovered gesture. | Teaches with no text |

## Risks to keep in mind

- **Gesture ambiguity:** tap, flick, hold and drag must be told apart quickly. A hold must show a growing response from the first few frames so that nothing ever feels undecided.
- **Browser and OS conflicts:** multi-finger gestures and edge swipes may collide with system navigation. Our controls stay away from edges, and we should test on real phones early. Three-finger gestures, in particular, are used for screenshots on some Android devices, so the Big Crunch may need a fallback, like a dedicated on-screen hold target.
- **Fat-finger crowds:** at high density, a tap meant for empty space could hit an object. Hit areas shrink as things get crowded.
