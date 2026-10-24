---
name: koutei
description: 工程, the steps of the work. Every ticket is cloth taking indigo, one dip per stage, deeper with every dip.
colors:
  ai: "#12223a"
  kon: "#1a3354"
  kinari: "#eee7d7"
  wall: "#e2d9c5"
  paper: "#f8f4ec"
  ochre: "#d49a3a"
  ochre-ink: "#85560c"
  red: "#a8321f"
  tint-fresh: "#e1e9f1"
  tint-aging: "#f6e7c8"
  tint-late: "#f6dfd9"
  scroll: "#8a9bb0"
  dip-1: "#b7d3df"
  dip-2: "#97bbd0"
  dip-3: "#78a1c0"
  dip-4: "#5a87af"
  dip-5: "#436f9c"
  dip-6: "#305885"
  dip-7: "#23446c"
  dip-8: "#1a3354"
  dip-9: "#12223a"
  dip-10: "#0b1626"
typography:
  wordmark:
    fontFamily: "Zen Kaku Gothic New, Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "0.06em"
  kanji:
    fontFamily: "Zen Old Mincho, serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.18em"
  receipt-id:
    fontFamily: "IBM Plex Mono, ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.1
  figure:
    fontFamily: "IBM Plex Mono, ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.2
  headline:
    fontFamily: "Zen Kaku Gothic New, Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.25
  title:
    fontFamily: "Zen Kaku Gothic New, Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
    lineHeight: 1.2
  slip-id:
    fontFamily: "IBM Plex Mono, ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.2
  body:
    fontFamily: "Zen Kaku Gothic New, Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "tnum"
  slip-title:
    fontFamily: "Zen Kaku Gothic New, Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.4
  ask:
    fontFamily: "Zen Kaku Gothic New, Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.4
  stage-line:
    fontFamily: "IBM Plex Mono, ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.5
  label:
    fontFamily: "Zen Kaku Gothic New, Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.06em"
  stamp:
    fontFamily: "IBM Plex Mono, ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "0.03em"
  data:
    fontFamily: "IBM Plex Mono, ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.45
    fontFeature: "tnum"
  detail:
    fontFamily: "Zen Kaku Gothic New, Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  slip: "3px"
  control: "4px"
  field: "6px"
  panel: "8px"
  pill: "999px"
spacing:
  "2": "2px"
  "4": "4px"
  "6": "6px"
  "8": "8px"
  "10": "10px"
  "12": "12px"
  "14": "14px"
  "16": "16px"
  "20": "20px"
  "24": "24px"
  "28": "28px"
components:
  topbar:
    backgroundColor: "{colors.ai}"
    textColor: "{colors.kinari}"
    height: "56px"
    padding: "10px 16px"
  segment:
    textColor: "{colors.kinari}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "0 11px"
  segment-selected:
    backgroundColor: "{colors.kinari}"
    textColor: "{colors.ai}"
    rounded: "{rounded.control}"
  button-primary:
    backgroundColor: "{colors.ai}"
    textColor: "{colors.kinari}"
    rounded: "{rounded.control}"
    height: "34px"
    padding: "0 14px"
  station-head-pale:
    backgroundColor: "{colors.dip-1}"
    textColor: "{colors.dip-10}"
    typography: "{typography.label}"
    height: "46px"
    padding: "4px 6px 4px 10px"
  station-head-deep:
    backgroundColor: "{colors.dip-10}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    height: "46px"
    padding: "4px 6px 4px 10px"
  slip:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ai}"
    typography: "{typography.slip-title}"
    rounded: "{rounded.slip}"
    padding: "9px 11px 18px"
    width: "184px"
  slip-needs:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ochre-ink}"
    typography: "{typography.ask}"
    rounded: "{rounded.slip}"
    width: "280px"
  stamp-needs:
    backgroundColor: "{colors.ochre}"
    textColor: "{colors.ai}"
    typography: "{typography.stamp}"
    rounded: "{rounded.slip}"
    padding: "1px 8px 1px 6px"
  stamp-retrying:
    backgroundColor: "{colors.tint-late}"
    textColor: "{colors.red}"
    typography: "{typography.stamp}"
    rounded: "{rounded.slip}"
    padding: "1px 8px 1px 6px"
  stamp-working:
    backgroundColor: "{colors.tint-fresh}"
    textColor: "{colors.dip-7}"
    typography: "{typography.stamp}"
    rounded: "{rounded.slip}"
    padding: "1px 8px 1px 6px"
  stamp-waiting:
    textColor: "{colors.ai}"
    typography: "{typography.stamp}"
    rounded: "{rounded.slip}"
    padding: "1px 8px 1px 6px"
  stamp-passed:
    textColor: "{colors.dip-6}"
    typography: "{typography.stamp}"
    padding: "1px 0"
  timer-fresh:
    backgroundColor: "{colors.tint-fresh}"
    textColor: "{colors.dip-6}"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "1px 7px"
  timer-aging:
    backgroundColor: "{colors.tint-aging}"
    textColor: "{colors.ochre-ink}"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "1px 7px"
  timer-late:
    backgroundColor: "{colors.tint-late}"
    textColor: "{colors.red}"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "1px 7px"
  count-needs:
    backgroundColor: "{colors.ochre}"
    textColor: "{colors.ai}"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "0 6px"
  receipt:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ai}"
    width: "460px"
    padding: "18px 22px 40px"
  type-tag:
    textColor: "{colors.ai}"
    typography: "{typography.label}"
    rounded: "{rounded.slip}"
    padding: "2px 6px"
  button-copy:
    backgroundColor: "{colors.ai}"
    textColor: "{colors.kinari}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 12px"
  archives-panel:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ai}"
    rounded: "{rounded.panel}"
    padding: "20px"
  archive-ticket:
    backgroundColor: "{colors.wall}"
    textColor: "{colors.ai}"
    rounded: "{rounded.control}"
    height: "34px"
    padding: "6px 12px"
---

# Design System: koutei

## Overview

**Creative North Star: "Koutei, The Steps of the Work"**

工程 (koutei) is the process of making, step by step. Every ticket is undyed kinari cloth that takes one dip of aizome indigo per stage, so it grows deeper with every dip: palest at classify, near-black at done. The rail is the dye works laid out left to right, ten stations each dyed its own dip, and a ticket's position is legible from colour alone before any label is read. The world was chosen by the user from the brand board (`docs/brand/koutei.html`, `docs/brand/koutei-board.png`).

The system is dense and operational: a developer glances at it from a tab beside their agent. Ground is warm kinari cloth, chrome is ai indigo, printed surfaces are a lighter paper. One warm colour breaks the indigo: oudo ochre, which marks what is waiting on the human. Red appears only when something has failed or run late. Text is Zen Kaku Gothic New, data is IBM Plex Mono, and the kanji 工程 is set in Zen Old Mincho beside the wordmark.

Status is a stamp, not a sentence: its visual weight follows urgency, from a solid ochre block for Needs you down to a bare indigo check for Passed.

**Key Characteristics:**
- Ten-step indigo dip ramp (dip-1 to dip-10), one dip per stage, used for station heads, slip bands and progress notches.
- Kinari ground, ai chrome, paper slips and receipt; indigo-tinted shadows.
- Solid ochre is the needs-you signal; red is failure, late and P1.
- Urgency-weighted status stamp shared by slips, the list and the receipt.
- Slips slide to their new station and their dip band deepens to the new station's indigo.
- 13px type floor for Windows legibility.

## Colors

Warm undyed cloth and paper dyed in a single indigo family, with one ochre for the human and one red for failure.

### Primary
- **Ai Indigo** (ai): the top bar, primary buttons, all ink on paper and ground (`--ink` is the same value), focus outlines, the selected-slip outline. Muted text is ink mixed 78% into its surface (`color-mix(in oklch, ink 78%, surface)`), never a new grey.
- **Kon** (kon): the rail bar behind the station heads, slip clips, the top-bar selects. Same value as dip-8.

### Secondary
- **Oudo Ochre** (ochre): the needs-you signal as solid fill. The 3px band on needs-you slips, the Needs you stamp, the needs-you counts, the receipt ask block (18% on paper) and the receipt's current-stage row when the ticket needs you (22% on paper).
- **Ochre Ink** (ochre-ink): readable ochre for text on paper. The ask, needs-you detail lines and stage rows (`--needs`). The same value carries aging timers, P2 severity and warn PR pills (`--aging`), so amber text alone is not exclusive to needs-you; the solid ochre fill is.

### Tertiary
- **Bengara Red** (red): failure, late and P1 only. Retrying stamp text and hairline (45%), late timers, P1 severity, bad PR pills, failed notches, the server-down banner (12% on paper).

### Neutral
- **Kinari** (kinari): page ground, text and fills on ai.
- **Wall** (wall): the Needs-you tray, list header row, rail station bodies (55%).
- **Paper** (paper): every slip, the receipt, the list sheet, the update list, message slips, the gate popover.
- **Signal tints** (tint-fresh, tint-aging, tint-late): chip and stamp grounds for fresh/working, aging/warn and late/fail.
- **Scroll** (scroll): scrollbar thumbs.
- **Kinari on ai**: top-bar chrome is kinari laid over ai at fixed strengths, never a new colour: 8% for the search field and segmented trays, 12% for segment hover, 14% for the kbd hint, 16% for counts and the station chip, 24% for field and select borders. Dyed heads use the same idea with a translucent count chip that always pushes away from the head text: white 35% under the dip-10 text of dips 1 to 4, dip-10 30% under the white text of dips 5 to 10.

### The Dip Ramp
dip-1 (palest, classify) through dip-10 (done) is the aizome ramp: the brand board's nine dips plus dip-10 for done. Station heads, the rail-slip top band and done/current progress notches take the dip of their stage by index; station bodies stay wall and only carry the dip down to the slips they hold. Heads 1 to 4 set text in dip-10; heads 5 to 10 in white. dip-4 is mid-tone, so kinari fails AA on it and the deepest dip passes. dip-6 also serves as the fresh/ok/working indigo and dip-2 as the live dot; dip-8 and dip-9 are kon and ai.

### Named Rules
**The One Dip Per Stage Rule.** Each station owns exactly one dip, lightest at classify and deepest at done. A dip assigned by station index means stage position and nothing else: never type, repo, priority or status.

**The Ochre Means You Rule.** A solid ochre fill or band on a slip, stamp, count or receipt row means a human is needed. Nothing that merely needs attention from the agent gets ochre.

**The Urgency-Weighted Stamp Rule.** A status stamp's visual weight follows urgency: solid ochre for Needs you, red tint with a red hairline for Retrying, indigo tint with a pulsing dot for Working, a dashed hollow for Waiting, a bare indigo check for Passed. Nothing calmer ever outweighs something more urgent.

**The Red Is Failure Rule.** Red is failure, late and P1 only. Needs-you is never red.

## Typography

**Display Font:** Zen Old Mincho (with serif), for the kanji 工程 only
**Body Font:** Zen Kaku Gothic New (with Segoe UI Variable Text, system-ui, -apple-system, Segoe UI, sans-serif)
**Label/Mono Font:** IBM Plex Mono (with ui-monospace, Cascadia Mono, SF Mono, Menlo, Consolas, monospace)

**Character:** A Japanese grotesque with a craftsman's calm for everything the interface says, a plain technical mono for everything the system records, and a single mincho mark as the brand seal. Loaded from Google Fonts with `display=swap`: Kaku Gothic 400/500/700, Plex Mono 500/600, Old Mincho 700. Tabular numerals are global.

### Hierarchy
- **Receipt id** (600, 1.75rem, 1.1, mono): the ticket id at the top of the receipt; the largest type on the page.
- **Headline** (700, 1.25rem, 1.25): empty and error message headings. Receipt figures (At station, Lead time) use mono 600 at the same size.
- **Wordmark** (500, 1.125rem, 0.06em): "koutei" in the top bar, followed by the 工程 kanji (Mincho 700, 0.875rem, 0.18em, 72% opacity).
- **Title** (700, 1.0625rem, 1.2): Needs you and Recent updates headings; the receipt ticket title at 500/1.4.
- **Slip id** (600, 1rem, mono): ids on slips; 0.9375rem underlined in the list.
- **Body** (400, 0.9375rem, 1.45): base text, receipt asks (700).
- **Slip title / Ask** (500 or 700, 0.875rem, 1.4): slip titles clamped to 2 lines; the ask in ochre ink, 700, 2 lines. Receipt stage lines are mono 500 at this size.
- **Label** (700, 0.8125rem, 0.06em, uppercase): station names, vertical labels, type tags (0.04 to 0.05em).
- **Stamp / Data** (600, 0.8125rem, mono): status stamps (uppercase, 0.03em), timers, counts, severity, kbd hint.
- **Detail** (400, 0.8125rem, 1.4): status detail, station line, slip foot, figure captions.

### Named Rules
**The 13px Floor Rule.** No text below 0.8125rem (13px). 12px text was unreadable on Windows 11 at 1920x1080. Small text compensates with weight 500 to 700, not size.

**The Recorded-Data Rule.** Mono is for what the system records: ids, times, counts, repos, paths, stamps, stage lines. Headings, labels, buttons and prose are Kaku Gothic.

**The Brand Voice Rule.** The display voice is Zen Kaku Gothic New for the wordmark and Zen Old Mincho for the kanji. System fonts are fallbacks only.

## Layout

A sticky 56px ai top bar, then a 16px-gutter main column: Recent updates (when present), the Needs-you tray (a horizontal row of 280px slips on wall), then the work area switched by Rail/List tabs. A one-line muted history status sits between the bar and the main column (16px gutter) when Clear or Archives has something to report. Opening Archives replaces the tray and the work area with the archives panel until it is closed.

The rail is a CSS grid: row 1 holds the dyed station heads over a kon bar, row 2 the station bodies on wall. Populated stations are 200px columns; empty stations collapse to a narrow column with a count and a vertical label. Slips stack with 12px gaps; the rail scrolls horizontally inside an 8px-radius frame. The list is a sticky-header table (min 1080px) on a paper sheet.

The receipt is a 460px right-side panel under the top bar over a black scrim (420px below 1100px; full-height sheet above the bar below 720px).

Spacing runs on a 2px step from 2 to 28; 8 to 12 dominate.

Responsive: below 1100px the rail snaps by column (proximity). Below 720px the top bar unsticks and reflows (brand, live, tabs; search and badge; filters scrolling on their own row), controls grow to 36 to 40px, columns become 80vw with mandatory snap and Needs-you slips 80vw.

## Elevation & Depth

Low and warm: paper sits on cloth with soft two-layer shadows tinted ai, never black. Everything else is tonal layering of kinari, wall and paper. The only true overlay is the receipt, which sits over a black 42% scrim.

### Shadow Vocabulary
- **Slip rest** (`0 1px 1px rgb(18 34 58 / .06), 0 3px 8px rgb(18 34 58 / .09)`): slips, list sheet, update list.
- **Slip lift** (`0 2px 2px rgb(18 34 58 / .08), 0 6px 14px rgb(18 34 58 / .15)`): slip hover with a 1px rise; message slips.
- **Receipt** (`-6px 0 24px rgb(18 34 58 / .2)`): receipt edge; removed on the mobile sheet.
- **Popover** (`0 4px 18px rgb(18 34 58 / .28)`): station gate help.
- **Head seam** (`inset -1px 0 0 rgb(18 34 58 / .12)`): divider between dyed station heads.

### Named Rules
**The Indigo Shadow Rule.** Shadows are tinted ai (18 34 58), never neutral black. The receipt scrim is the one black: `rgb(0 0 0 / .42)`.

## Shapes

Slips, stamps and tags are nearly square (3px); buttons, message slips and the ask block 4px; fields, segmented trays and lists 6px; trays, frames and popovers 8px; counts, timers, pills and the live dot fully round. Paper edges are perforated: a 1px dashed ink line (30%) inset 6px from a slip's bottom, and the same dashed rule separates list rows, findings, log lines and the receipt tear line. Receipt stage lines use a 2px dotted leader. Rail slips hang from a 22x8px kon clip centred on the top edge.

## Components

### Top bar
Ai, sticky, wrapping flex with 8px/14px gaps. Wordmark (the 工程 stacked-steps mark in kinari, "koutei" sans 500, kanji in Mincho), live dot (dip-2 when live; ochre dot and text when pending or offline), search (kinari 8% fill, 24% border, 6px radius, `/` kbd hint), filters, selects on kon, demo badge (dashed kinari outline, never ochre), Rail/List tabs, the bell toggle ("Bell on" / "Bell off"), and a History segment (Archives, Clear) pushed right. Clear is the only write action: it confirms the ticket count, reads "Archiving…" while running, and stays disabled with no tickets. Focus outlines switch to kinari.

### Segmented filters
A kinari-8% tray (4px padding, 6px radius) of 28px buttons at 500. Hover kinari 12%; selected inverts to kinari fill with ai text. The Needs you segment carries a solid ochre count.

### Station head
Dyed in its stage's dip, 46px, uppercase label (underlined 2px when it is the active station filter), count pill on a translucent chip, 32px help icon button opening the gate popover. A hot station washes 18% away from its text: toward white on dips 1 to 4, toward dip-10 on dips 5 to 10, so the label and count keep AA contrast. First and last heads carry the rail's 8px top corners.

### Rail slip
Paper, 3px radius, slip-rest shadow, a 3px top band in its station's dip, a kon clip above the band, dashed perforation at the bottom. Lines: id (mono 600) + timer chip; title (2 lines); status stamp then a 2-line detail; foot (uppercase type label + mono repo, muted). Needs-you slips swap the dip band for ochre. Selected: 2px ai outline. Hover: 1px rise to slip lift (120ms).

### Status stamp (signature)
Uppercase mono 600, 3px radius, a 14px icon or dot, weight following urgency:
- **Needs you:** solid ochre, ai text, alert icon.
- **Retrying:** late tint, red text, red hairline at 45%, x icon.
- **Working:** fresh tint, dip-7 text, a dip-6 dot pulsing outward (1.8s).
- **Waiting:** hollow, 1px dashed ink border at 50%, clock icon.
- **Passed / Done:** bare dip-6 check and word, no box.
- **Skipped:** bare and muted.
Appears on slips, in the list Status column, and as the receipt's "Now at <station>" figure.

### Timer chips and PR pills
Round, mono 600 0.8125rem. Fresh (dip-6 on tint-fresh), aging (ochre ink on tint-aging), late (red on tint-late), neutral ink 8% otherwise. PR pills use the same pairs as ok/warn/bad with a 14px icon. Severity tags (P1 red, P2 ochre ink) are 3px-radius mono.

### Receipt
Paper panel. Mono id, close button, title, meta row, figures (At station, Lead time, Now at with the stamp), the ochre ask block, dashed tear line, then stage lines: status icon, mono stage, dotted leader, right-aligned time, detail indented 24px. The current stage row is tinted dip-1 at 45% on paper (ochre at 22% when the ticket needs you) with a 600 label; future stages are muted. An Agent section follows the tear line when the ticket reports one: harness, model (mono), reasoning level, tokens (mono totals with a muted note on cached reads and cache writes), the session id as code, and a 32px ai "Copy session ID" button with a polite status line. Then findings, PR, staging and the collapsible log. Opened from Archives, the receipt is read-only: an "Archived · Read-only · <date>" note under the title, timers frozen at the archive date, no copy button, and a Raw events disclosure with the event JSON.

### Archives
A paper panel (8px radius, 20px padding, slip-rest shadow) in the main column. "Archived tickets" title, then one section per archive date: the date as a muted mono label, sections split by the dashed perforation, each a wrapping row of mono 600 ticket-id buttons on wall (4px radius, 34px tall, 6px 12px; hover darkens wall 20% toward ink). A button disables while its archive loads, then opens that ticket's read-only receipt. Empty state: "No archives yet. Clear moves the current board here."

### Progress notches
One 7px-wide rect per stage at a 9px pitch. Done stages fill with their own dip; skipped stages ink 22%; future stages outlined ink 40%. The current notch stands taller (12px against 9px) with a 1.5px stroke: its own dip with an ai stroke when working, ochre with an ai stroke when needs-you, an indigo hatch (dip-6 on tint-fresh) stroked dip-6 when waiting, solid red stroked red when failing.

### List table
Paper sheet with a sticky wall header row and sortable headers with a 12px chevron. Rows dashed-separated; hover ink 4.5%, selected 9%. Cells: underlined mono id, outlined uppercase type tag, station name over notches, status stamp and detail, mono timers.

### Message slips and banner
Empty and error states are a paper message slip (4px radius, lift shadow, perforation) centred over the rail with a headline, prose and an ai button. Server-down is a red-tinted banner with a code snippet and Retry. Skeleton slips are shadowless paper with ink-10% bars pulsing at 1.4s.

### Motion
- **Dip slide (signature):** slips FLIP to their new station over 420ms `cubic-bezier(.2,.8,.2,1)` while the top band crossfades from the old station's dip to the new one (700ms ease-in-out, 200ms delay). Deeper with every dip.
- **Stamp press:** a changed slip's stamp lands from scale 1.3 to 1 over 320ms `cubic-bezier(.16,1,.3,1)`, alongside a 1.2s ai ring flash.
- **Enter:** new slips drop 8px and fade in over 180ms ease-out.
- **Receipt:** opens over 280ms `cubic-bezier(.16,1,.3,1)`, closes over 180ms `cubic-bezier(.4,0,1,1)`; the scrim fades in over 200ms.
- **Reduced motion:** every animation and transition above is off under `prefers-reduced-motion`.

## Do's and Don'ts

### Do:
- **Do** dye station heads, rail-slip bands and progress notches with the dip of their stage, dip-1 at classify through dip-10 at done; keep station bodies on wall.
- **Do** set head text in dip-10 on dips 1 to 4 and white on dips 5 to 10 to keep AA contrast.
- **Do** mark needs-you with solid ochre (band, stamp, count, receipt row) and its text in ochre ink.
- **Do** weight the status stamp by urgency: solid ochre, red tint, indigo tint with a pulsing dot, dashed hollow, bare check.
- **Do** crossfade a moving slip's band to its new dip as it slides (420ms slide, 700ms band, 200ms delay), and turn all motion off under reduced motion.
- **Do** keep every text size at 0.8125rem or above, using weight 500 to 700 for small text.
- **Do** tint shadows ai and keep the receipt scrim black at 42%.
- **Do** use inline 14 to 16px SVG icons (1.5 stroke, round caps, currentColor) for every status mark.

### Don't:
- **Don't** use a station's dip for anything but stage position: no dip by type, repo, priority or status.
- **Don't** use red for needs-you; red is failure, late and P1 only.
- **Don't** set any text below 13px (0.8125rem).
- **Don't** use system fonts as the brand display voice; they are fallbacks for Zen Kaku Gothic New, Zen Old Mincho and IBM Plex Mono.
- **Don't** set headings, labels or prose in mono, or ids, times and paths in sans.
- **Don't** use neutral black shadows on paper.
- **Don't** use glyph or emoji icons for status.
