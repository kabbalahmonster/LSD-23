# Guide draft: the Visitors' loose ends (Laws UNDO, the cast lights, the Swarm and Hive on each chip)

<!--
Draft for the lead, per design/25. It amends docs/guide-drafts/visitors.md (merge that first) and
three places in docs/OPERATORS-GUIDE.md. Checked against the code on this branch:

  - Laws UNDO: src/ui/panels/LawsPanel.svelte. Shown only while snapshot slot 62 (SNAP_ORACLE_UNDO)
    is above 0; one tap sends Intent.undoOracle, which puts back the newest change (the director keeps 8,
    even after the Oracle has gone). On-screen label: UNDO, with one small mint mark per change left.
  - Cast lights: src/ui/visitor-seen.ts. Saucer and Surveyor start lit. The other six light the first
    time each one arrives and stay lit on this device (localStorage, key lsd23.seen.v1). Never in a
    Cartridge. Fnord has no light.
  - Drawing: Nebula and Glyph (src/chips/video/nebula/scene.ts, glyph/raster.ts; the Canvas 2D
    fallback uses the same raster) and Horizon (horizon/scene.ts, only once it's in stock).
  - The 24th pip in X-Ray now goes dark from snapshot slot 61 (Attract Mode) instead of a 90 s idle
    guess. Nothing in the guide describes what that pip does, and per 25 hard limit 1 nothing should.
    No guide change for it. TICKET #0023 stays exactly as it is.

With all three in place, visitors.md's notes 1-3 are resolved: keep "the motes" in the Swarm row and
"its cells" wording in the Hive row, and use the Oracle row below instead of its "while it's here" one.
Changelog row and coverage table (25) to update.
-->

## 1. Section 10, Visitors table: replace the Oracle row's "Working with it" cell

| Visitor | What it does | Sound | Working with it |
|---|---|---|---|
| **The Oracle** | *(as in visitors.md)* | *(as in visitors.md)* | **It can't be stopped.** **Hold it and tap UNDO** to put its last change back. **After it's gone, tap UNDO at the top of the Laws panel.** It remembers its last 8 changes. It won't undo something you've changed yourself since. |

## 2. Section 10, Visitors table: what the Swarm and the Hive look like (add after the table, before the cast-list line)

**What you'll see.** The Swarm is a mint shape with its Sparks flying round it, and the rest of the flock as faint specks that light up when it plays. The Hive's live cells sit on the Beat Rings round your Pulsar, and each one flares as the sweep passes it. How they're drawn depends on the video chip:

| Chip | The Swarm's flock | The Hive's cells |
|---|---|---|
| **Nebula** | Pinpoints of mint | Mint dots, and a thin spoke for the sweep |
| **Glyph** | Drifting `'` `` ` `` `,` `.` | Shade blocks, densest where the sweep is |
| **Horizon** | Fifteen loose polygons, however big the flock. That's all it has to spare. | Lit tiles on the floor that stand up as the sweep crosses them |

If the Hive can't find a Pulsar of yours, you'll only see it hopping round the empty spot where its rings would be.

*Facilities has asked that nobody count the Swarm. It's been done. The number was fine. It was a different number the second time.*

## 3. Section 10: replace the cast-list line from visitors.md

> Each light in the VISITOR CAST list reads NOT YET SEEN until you've met that one.

with:

Each light in the VISITOR CAST list reads NOT YET SEEN until that Visitor first turns up. **Once you've met one, it stays lit on this device,** and you can keep it out from then on. Cartridges don't carry it.

## 4. Section 7, Dimensions: replace the VISITOR CAST paragraph

> **VISITOR CAST.** A switch each for the Saucer and the Surveyor. **Tap to invite or keep one out.** Keeping one out sends it away. The rest read NOT YET SEEN.

with:

**VISITOR CAST.** A switch for each Visitor you've met. The Saucer and the Surveyor are always there. **Tap to invite or keep one out.** Keeping one out sends it away. The others read NOT YET SEEN until they first turn up, then they stay lit on this device.

## 5. Section 7, Laws: add after the Laws table

**UNDO.** It appears at the top of the Laws panel only when the Oracle has changed something that can still be put back. The little marks next to it count how many. **Tap UNDO** to put back the newest one. It goes away when there's nothing left. If you've changed that thing yourself since, the tap does nothing, and that change is gone from the list.

## 6. Section 16, Glossary: no change

(UNDO ROLL is a different button. The Laws UNDO is described under Laws.)
