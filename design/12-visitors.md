# 12: Visitors

**You aren't alone in the void.** Visitors are autonomous entities that wander in, make their own decisions and play along, whether or not you asked them to.

![The Saucer and the Corruption](images/06-visitors-and-corruption.svg)

The player disturbs the universe. Visitors are the universe disturbing back. Each one is a visible, audible creature whose "mind" is a real generative-music algorithm, so behind every odd alien behaviour there's a real musical technique.

## The rules Visitors obey

They aren't a separate system bolted on. They live under the same laws as everything else.

1. **Conservation applies.** A Visitor holds real units from the 23, including any used by matter it plants, shown on the Operator Strip in its own mint colour. An active Visitor can leave you with thinner voices. That's the tension.
2. **One world, two senses.** Everything a Visitor does is visible and audible. Thinking is visible too: it scans, hesitates and turns.
3. **The Governor still applies.** Their notes pass through the current Style and Leash. On a tight Leash they sound like band members, and on a loose one they sound like aliens.
4. **The player outranks them.** A touch is never blocked. Visitors share at most **7 of the 23**, give those up first under Pressure, and can't touch the Keeper's reservation.
5. **Nothing is lost for good.** A Visitor can move, borrow and alter your matter, but it can't delete it, and all alterations fade.
6. **Chance is seeded.** Randomness comes from a repeatable seed (the default is 23), so a lucky run on one device can be repeated.

## The cast

| Visitor | Mind | Behaviour | Sound | How you can respond |
|---|---|---|---|---|
| **The Saucer** | Lévy flight plus chance | Hovers, then darts in sudden right angles. Scans objects with a beam, **abducts** one and returns it altered somewhere else. | Gliding FM theremin; beam is a rising sweep | Grab the abductee back; fling the Saucer away |
| **The Surveyor** | Euclidean rhythms | Plants a temporary Pulsar firing a Euclidean rhythm, with markers around it lighting in time | Clean clicks and tuned pings that interlock with your beat | Drag its markers; it'll work around them |
| **The Swarm** | Boids flocking | A flock of Sparks that follows your finger, avoids Masses and splits around Voids | Granular hat cloud that gets denser with the flock | Lure it across Strings to pluck them |
| **The Mimic** | Markov chain | Listens to what you've played and answers in your style, gradually getting it subtly wrong | Your own patches, slightly off | Play more and it learns more; ignore it and it forgets |
| **The Gardener** | L-system | Grows branching Strings from a seed, one bar at a time, forming tuned structures | Arpeggios that get more complex as branches grow | Prune branches; feed it Sparks to grow faster |
| **The Hive** | Cellular automaton | Colonises the Beat Rings as cells that live and die by neighbour rules, forming a self-evolving step pattern | Evolving rhythmic clicks and blips | Tap to add or kill cells; raise Heat to speed it up |
| **The Oracle** | Chance operations | Rarely seen. Casts a reading every 23 bars and changes one Law, the Tide or a step of the anchor pattern. | A deep, single bell before the change | Can't be stopped, but you can undo what it changes |
| **The Parasite** | Infection | Attaches to an object, drains operators and spreads **Corruption** ([13](13-corruption.md)) to whatever it touches | Whatever it's attached to, slowly decaying | Shake it off, or trap it in a Void |
| **Fnord** | Unknown | You might never knowingly see it. It nudges things, faintly and rarely. | Almost nothing | None. Are you sure it's there? |

## How Visitors behave

**Three things they do:** every Visitor senses the world (nearby matter, the current beat, how crowded it is), decides by its algorithm with some chance mixed in, then acts through the same Intents a player uses. That last part is what makes them true players, using the same pathway your finger does.

**Moods:** a Visitor's activity rises and falls by itself. It might arrive quietly, get busy, lose interest and leave. Silence and departures matter as much as activity.

**Arrivals:** they come from off-screen and leave the same way. Style sets who's likely to show up. Some are drawn by conditions: a Parasite to a crowded, hot scene, or a Saucer to a large Mass left alone.

## You can play with them

| Action | Result |
|---|---|
| **Touch** | Startles it; most will change course |
| **Drag** | Move it, against its protests |
| **Throw matter at it** | Feeds it, making it more active and more powerful |
| **Fling off-screen** | It leaves (and may come back) |
| **Hold** | Opens the Inspector: pin, dismiss, or change its seed |
| **Trap in a Void** | Captures its sound as a sample |

## Strangeness: how much of this happens

Autonomy and glitching are both controlled by one new macro, which makes the **Big Four into the Big Five** (2 + 3 = 5, as the Law of Fives would insist).

| Strangeness | Value | What happens | Max Visitors | Arrival chance, per 8 bars | Corruption stage |
|---|---|---|---|---|---|
| **Alone** | Under 0.1 | No Visitors, no Corruption. Entirely your universe. | 0 | 0 | None |
| **Sightings** | 0.1 to 0.3 | A rare Visitor passes through. Mostly harmless. | 1 | 10% | None |
| **Residents** | 0.3 to 0.55 | Several Visitors live here and take active part in the music. | 3 | 50% | 1 |
| **Contact** | 0.55 to 0.8 | Visitors are busy, and they carry light Corruption. | 5 | 80% | 2 to 3 |
| **Invaded** | 0.8 and over | The universe is theirs. Heavy Corruption, including Fake Crashes. | 7 | 100% | 4 to 5 |

Each Style sets its default Strangeness and its likely cast ([14](14-style-encyclopedia.md)). Individual Visitors can be turned on or off in the Dimensions panel.

**Corruption stage within a band** rises linearly with Strangeness ([13](13-corruption.md)).

**Default stay** for Visitors not listed below is 4 to 16 bars, and they use lead, bell or hat roles, with a patch of their own.

**First visit:** Nursery sits at Alone. After 5 minutes of total play, a single Saucer passes through, once, regardless of the setting, as a surprise. It doesn't abduct anything. Stored in settings so it only happens once.

## Starting parameters

**Units are tiers,** and a Visitor's planted matter shares its one claim. When the total passes the cap of 7, Visitors time-share, and new arrivals wait.

| Visitor | Tier | Main parameters |
|---|---|---|
| **Saucer** | Medium | Stays 4 to 16 bars. Jump lengths follow a heavy-tailed distribution, turning only at right angles. Scans an object for 1 bar before an abduction. Holds the object for 1 to 4 bars, and returns it elsewhere with altered patch bytes, which then heal. |
| **Surveyor** | Thin | Euclidean pattern E(k, 16), with k from 3 to 7. One temporary Pulsar fires that pattern in time, with markers lighting as decoration. Lasts 4 bars, then chooses again. |
| **Swarm** | Medium | 23 to 64 flocking Sparks in the Visible World, of which up to 8 are audible. Standard cohesion, alignment and separation, plus attraction to fingers. |
| **Mimic** | Medium | First-order Markov chain over (scale degree, length) from the last 8 bars of the player's notes. Answers after 1 bar of player silence. Error rate starts at 5% and rises by 5% per reply, to 30%. Forgets over 32 bars. |
| **Gardener** | Medium | L-system with a 2-rule grammar. Adds one temporary String per bar, at most 8. Stays until pruned or 32 bars pass. |
| **Hive** | Medium | Three Beat Rings of 16 cells. Rule 110 per ring, stepping once per bar. A visible sweep rotates around them once per bar, and live cells tick as it crosses them. |
| **Oracle** | Thin | Every 23 bars, a bell, then one change, chosen by chance: to a Law, to the Tide, or to one step of the anchor pattern. It records the previous value, so that the change can be undone from the Inspector or from the Laws panel. |
| **Parasite** | None: takes 1 unit per 4 bars from its host, up to 4 | Stays until shaken off. Attaches on contact. Raises Corruption nearby. Detaches if the host is shaken at speed, or swallowed. |
| **Fnord** | None | Mood and stay don't apply. Appears once in roughly every 230 bars at Contact or above, and only moves one object by a small amount. It breaks the "visible" rule on purpose. X-Ray's process list doesn't show it. |

## Attract Mode

Leave the app alone for 2.3 minutes and Visitors slowly take over, as on an arcade cabinet waiting for coins. They perform an evolving piece on their own, which makes LSD-23 work as a screensaver, background music or gallery piece. A single touch returns control, without stopping anything.

## Open design risks

- **Annoyance:** an autonomous entity ruining a groove you love is a real risk. That's why the default is low, the player outranks them, and every effect fades or can be undone.
- **Musical quality:** generative algorithms can be aimless. Each Visitor needs testing on its own against the Ten-Minute Test.
- **Readability:** the screen could get confusing. Visitors have a distinct mint colour and a strange way of moving, so you can always tell what's yours.
