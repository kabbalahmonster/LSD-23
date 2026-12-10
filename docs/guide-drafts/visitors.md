# Draft: Section 10, "Visitors" (and a new "Attract Mode" subsection)

<!--
Draft for the lead, per design/25. Replaces the Visitor table, the "backordered" line and nothing
else in Section 10's Visitors subsection; adds "Attract Mode" after it. Keep TICKET #0138 (the blank
row) and FT5's note exactly as they are. Fnord is not named anywhere, on purpose.

Facts checked against src/visitors/ on this branch. Lead, please confirm before merging:
  1. The Swarm's silent motes and the Hive's cells are drawn only once the video chips use the
     helpers in src/chips/video/shared.ts (swarmMote, hiveLive, hiveCellPos). Until then a player sees
     the Swarm as its body plus up to 8 Sparks, and the Hive as its body hopping round the rings.
     If that ships first, cut "the motes" from the Swarm row and "its cells glow" from the Hive row.
  2. UNDO after the Oracle has gone needs a Laws panel button (SH slot 62 = changes left to undo).
     Until it exists, the Oracle row must say "while it's here", as below.
  3. The cast list: ui.visitorSeen still starts at 0b11, so the line "until you've met that one" is
     true as is.
  4. Changelog row and coverage table (25) to update.
-->

### Visitors

*(intro paragraph, Strangeness table and "How to get on with any of them" table unchanged)*

| Visitor | What it does | Sound | Working with it |
|---|---|---|---|
| **The Saucer** | *(unchanged)* | *(unchanged)* | *(unchanged)* |
| **The Surveyor** | *(unchanged)* | *(unchanged)* | *(unchanged)* |
| **The Swarm** | A flock of 23 to 64 motes that fly together, steer round Masses and split round Voids. Up to 8 of them are real Sparks, and the rest are just the flock. Stays 6 to 16 bars. | A cloud of hats, thicker the bigger and busier the flock. Its Sparks tick on whatever they hit. | **Put a finger down and move it:** the flock follows, and keeps following for a second and a half after you lift. **Lead it across a String** to pluck it. **Throw matter into it** and the flock grows, up to 64. |
| **The Mimic** | Listens to your taps and to anything you strike directly. Your Pulsars' rings don't count. After a bar of silence from you, it plays your last phrase back: the same number of notes, at the heights it heard, in an order it worked out from what you've played over the last 32 bars. Every answer is a bit more wrong than the last: 5% of the notes at first, then 5% more each time, up to 30%. Stays 8 to 16 bars, and one more for each answer. | Your own heights and your own patch, slightly off. | **Play a short phrase, then stop for a bar.** Keep playing and it learns more. Ignore it for 16 bars and it loses interest. Anything it learned more than 32 bars ago is gone. |
| **The Gardener** | Lands and grows a branching plant out of Strings, one String a bar, at most 8, each new one growing from the end of an older one. It stays up to 32 bars, and its Strings go with it. | Plucks its Strings every bar, up and back down in eighths. More branches, busier pattern. Your rings and Sparks pluck them too. | **Delete one of its Strings** (hold it, then DELETE, twice) and everything that grew from it goes too. **Delete the first one** and the Gardener leaves. **Throw Sparks at it** and it grows another String straight away. |
| **The Hive** | Settles on the first three Beat Rings round your anchor Pulsar, as 16 cells on each. Once a bar, every cell lives or dies by its neighbours. A sweep goes round once a bar and each live cell ticks as it passes. It starts from your anchor pattern: kicks on the inner ring, snares on the middle. A ring that dies out gets new cells. Stays 8 to 16 bars. | Ticks and blips, in step. The inner ring is loudest. | **Tap a cell** to add it or kill it. **Raise Heat:** from 0.5 the cells change twice a bar, and from 0.8 four times. |
| **The Oracle** | Keeps to the edge of the screen, dim. Every bar whose number is a multiple of 23, it changes one thing at random: a Law, one chord of the Tide, or one step of the anchor pattern (never the first step). A bar before, it sinks low and rings one deep bell. It stays for one to three of these. | One deep bell, then the change. | **It can't be stopped.** **Hold it and tap UNDO** to put its last change back, as many times as it has made changes, while it's here. It won't undo something you've changed yourself since. |
| **The Parasite** | Creeps towards your hottest Mass or String and clings on. Every 4 bars it takes one unit from it, up to 4: the thing gets fewer pips and goes quieter. Its timbre goes wrong too (real damage, in Working Memory), and whatever it bumps into catches that for 8 bars. Corruption goes up one stage while it's attached or near your things. It holds no pips of its own. | Whatever it's attached to, fading. | **Throw the thing it's on, or drag it fast:** that shakes it off, and it leaves. **Drag the Parasite off.** **Get it into a Void.** If a Void swallows the thing it's on, it drops off right there. Once it lets go, the units come back and the damage heals. |
| | | | |

*(the first-Saucer paragraph, unchanged)*

Each light in the VISITOR CAST list reads NOT YET SEEN until you've met that one.

> **Memo from Facilities, taped inside the Oracle's housing:** *We've had it serviced. It says the service was always going to happen.*

*Site Rule 16: If the Gardener's plant spells something, it doesn't.*

*(TICKET #0138, FT5's return slip and Site Rules 14 and 15, unchanged)*

### Attract Mode

**Leave it alone for 2.3 minutes** and the Visitors take over, like a cabinet in an empty arcade. A touch or a panel change resets the count. They start turning up even at Alone, more of them the longer it runs, and they play a piece on their own. The Parasite doesn't come to these, and Corruption doesn't go up for it. It doesn't start while you're in Hold or stopped.

**Touch anywhere to take back over.** Nothing stops when you do. Visitors who came during Attract Mode finish their stay and leave by themselves, and after that it's your Strangeness setting again.

It makes a decent screensaver. Facilities has asked us to stop calling it that, because of the screens.
