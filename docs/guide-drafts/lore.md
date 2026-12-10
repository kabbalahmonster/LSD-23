# Guide drafts: lore channels and the Service Manual (Session 5)

Exact edits for `docs/OPERATORS-GUIDE.md`, for the lead to apply. The guide still never explains the lore, never quotes Appendix Z, and never lists an egg (25, 18).

## 1. SERVICE MENU table (Section 7, "### SERVICE MENU")

Add a last row after **INSTALL THIS UNIT**:

```
| **SERVICE MANUAL** | | At the very bottom, marked LSD-23-SM REV.C. Downloads the Service Manual, a separate document. Not this one. |
```

Then, after the "Settings stay on this device..." paragraph, add:

```
The **Service Manual** is for service personnel, which isn't me, apparently. It's a file, so it opens wherever your device opens files, and it works offline. Its safety section says the same things as Section 3, plainly. The rest of it is in a different voice from mine, and I've been asked not to summarise it.
```

## 2. Fault lines (Section 10, "Fault lines" paragraph)

Replace:

```
**Fault lines** appear at the bottom of the screen, such as `STAGE 2 SLIP` and `FAULT 0x17: CHECK THE WIRING`. They block nothing, and they fade by themselves. Some of them refer you to appendices. I've looked for the appendices.
```

with:

```
**Fault lines** appear at the bottom of the screen, such as `STAGE 2 SLIP`, `FAULT 0x17: CHECK THE WIRING` and `VOICE MAP SLIP AT $2044`. Many give the address in Working Memory that was hit. They block nothing, and they fade by themselves. Some of them refer you to appendices. I've looked for the appendices. There's a Service Manual in the SERVICE MENU now, and I've looked in that too.
```

(Footnote [16] stays as it is.)

## 3. Glossary (Section 16)

Add, in order after **Service Menu** (or after **Safe Light** if there's no Service Menu row):

```
| **Service Manual** | The other document. SERVICE MENU, at the bottom. |
```

## Deliberately not in the guide (eggs, D53: do not add)

- The **OP 24 ... NOT FITTED** row in X-Ray's info block. The existing X-Ray paragraph ("chip and transport details ... some things around the edge of the screen I haven't got a ticket for yet") already covers it without naming it. A fact-check shouldn't add it.
- The faint unlabelled footprint and trace at the right edge of the Hardware Bay board under X-Ray (Socket 24).
- The rare fault-line readings and the rare Cartridge small print.
- What's in Appendix Z, or that it exists.

## For the Corruption specialist or lead (only once the Fake Crash is wired)

`bootText({ ..., crash: true })` adds `WARM START ... NOTHING HAPPENED` and `LAST BAR ... KEPT` at the top of the boot screen after a Fake Crash. If the Fake Crash section describes its boot screen, it can quote the first of those lines. Nothing else about it needs saying.
