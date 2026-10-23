---
name: ticket-to-ship
description: Kitchen ticket rail for one developer's tickets. Slips hang at their station, age like a kitchen display, and print the exact ask.
colors:
  gunmetal: "#23272b"
  on-gunmetal: "#f2f3f4"
  stainless-ground: "#e4e7ea"
  steel-panel: "#d3d8dc"
  rail-steel: "#2f3439"
  print-ink: "#1c1e20"
  thermal-paper: "#fbfbf8"
  thermal-red: "#c4211a"
  timer-fresh: "#1f7a45"
  timer-aging: "#955800"
  timer-late: "#c4211a"
  tint-fresh: "#e6f3ea"
  tint-aging: "#fbefd9"
  tint-late: "#fbe3e1"
  scrollbar-steel: "#7d868d"
typography:
  receipt-id:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.1
  title:
    fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 600
    lineHeight: 1.25
  heading:
    fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.2
  slip-id:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.4
    fontFeature: "tnum"
  body-sm:
    fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.35
  ask:
    fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.35
  label:
    fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.06em"
  data:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
    fontFeature: "tnum"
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
  "16": "16px"
  "20": "20px"
components:
  topbar:
    backgroundColor: "{colors.gunmetal}"
    textColor: "{colors.on-gunmetal}"
    height: "52px"
    padding: "8px 16px"
  segment:
    textColor: "{colors.on-gunmetal}"
    rounded: "{rounded.control}"
    height: "26px"
    padding: "0 10px"
  segment-selected:
    backgroundColor: "{colors.on-gunmetal}"
    textColor: "{colors.gunmetal}"
  slip:
    backgroundColor: "{colors.thermal-paper}"
    textColor: "{colors.print-ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.slip}"
    padding: "11px 10px 17px"
  needs-slip:
    backgroundColor: "{colors.thermal-paper}"
    textColor: "{colors.thermal-red}"
    rounded: "{rounded.slip}"
    width: "264px"
  rail-bar:
    backgroundColor: "{colors.rail-steel}"
    textColor: "{colors.on-gunmetal}"
    typography: "{typography.label}"
    height: "44px"
  timer-fresh:
    backgroundColor: "{colors.tint-fresh}"
    textColor: "{colors.timer-fresh}"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "1px 7px"
  timer-aging:
    backgroundColor: "{colors.tint-aging}"
    textColor: "{colors.timer-aging}"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "1px 7px"
  timer-late:
    backgroundColor: "{colors.tint-late}"
    textColor: "{colors.timer-late}"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "1px 7px"
  count-red:
    backgroundColor: "{colors.thermal-red}"
    textColor: "#ffffff"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "1px 6px"
  receipt:
    backgroundColor: "{colors.thermal-paper}"
    textColor: "{colors.print-ink}"
    width: "440px"
    padding: "16px 20px 40px"
  type-tag:
    textColor: "{colors.print-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.slip}"
    padding: "2px 6px"
---

# Design System: ticket-to-ship

## Overview

**Creative North Star: "The Kitchen Ticket Rail"**

Every ticket is a thermal slip clipped to a steel rail above its current station. The rail reads left to right like a line in a working kitchen: classify through done, ten stations under one steel bar. The expo end, the Needs-you strip, sits above the rail and holds only what is waiting on the human, each slip printing the exact ask in thermal red.

The system is dense and operational (Operate mode): a developer glances at it from a terminal-side tab. Chrome is gunmetal and stainless, quiet and cool; the only warm, saturated marks are the kitchen-display timer colours and thermal red. Paper is a single off-white for every slip, the receipt panel and the list sheet. Data is printed in mono; chrome speaks in system sans.

It refuses the neutral kanban: no white cards on grey with an indigo accent, no coloured column headers, no per-type card colours.

**Key Characteristics:**
- One thermal-paper colour for every slip, receipt and list sheet.
- Slips hang flush from a flat steel rail bar by small flat dark clips; perforated (dashed) bottom edge.
- Ticket time ages green to amber to red like a kitchen display.
- Thermal red is reserved for things that need the human or have gone wrong.
- Slips slide to their new station (FLIP) when events land.

## Colors

Cool gunmetal-and-stainless chrome with off-white thermal paper, carrying colour only as kitchen-display signal.

### Primary
- **Thermal Red** (thermal-red): the one ink colour. Needs-you asks, the red top edge on needs slips, needs-you counts, failure status, P1 severity, late timers, the receipt's ask block (10% tint on paper) and the server-down banner (12% tint).

### Secondary
- **Kitchen Timer Green** (timer-fresh) on **Fresh Tint** (tint-fresh): fresh age, working dot, passed/ok status, ok PR chips.
- **Kitchen Timer Amber** (timer-aging) on **Aging Tint** (tint-aging): aging age, waiting status, P2 severity, warn chips, and the hatched waiting notch.
- **Late** (timer-late) on **Late Tint** (tint-late): shares thermal red's value; late is the third timer step, not a separate hue.

Timer thresholds come from the data model: needs-you tickets go aging at 15 min and late at 60 min; all others at 30 and 120 min.

### Neutral
- **Gunmetal** (gunmetal): top bar, buttons on paper (Retry, message actions), selected-ring flash.
- **Light Steel** (on-gunmetal): text on gunmetal, selected segment fill.
- **Stainless Ground** (stainless-ground): page background.
- **Steel Panel** (steel-panel): the Needs-you strip tray, list header row, and (at 50%) the station bodies.
- **Rail Steel** (rail-steel): the rail bar and the slip clips.
- **Print Ink** (print-ink): all text on paper and ground. Muted text is ink mixed 72% into its surface (`color-mix(in oklch, ink 72%, paper)`), never a new grey.
- **Thermal Paper** (thermal-paper): every slip, the receipt panel, the list table, empty/error message slips, the gate popover.
- **Scrollbar Steel** (scrollbar-steel): scrollbar thumbs.

### Named Rules
**The Thermal Red Rule.** Red means a human is needed or something went wrong: needs-you, failure, late, P1. Never decorative, never brand, never chrome, never a hover.

**The Signal-Only Colour Rule.** Hue appears only in timers, status lines, counts, severity and PR chips, progress notches and the live dot. Surfaces, headers and type tags stay ink, steel and paper.

**The One Paper Rule.** Every printed surface is thermal paper. No per-type, per-repo or per-station slip colours.

## Typography

**Chrome Font:** system-ui (with -apple-system, Segoe UI, sans-serif)
**Data Font:** ui-monospace (with SF Mono, Menlo, Consolas, monospace)

**Character:** Plain system sans for everything the interface says; mono for everything the printer prints. Tabular numerals globally so timers do not jitter. There is no display face; the largest type is the mono ticket id on the receipt.

### Hierarchy
- **Receipt id** (700, 1.75rem, 1.1, mono): ticket id at the top of the receipt only.
- **Title** (600, 1.1875rem, 1.25, sans): empty/error message headings; mono at the same size for receipt figures (At station, Lead time).
- **Heading** (600, 1rem, 1.2, sans): wordmark, Needs-you strip heading; receipt ticket title at 500/1.35.
- **Slip id** (700, 0.9375rem, mono): ticket id on slips; 0.875rem underlined in the list.
- **Body** (400, 0.875rem, 1.4, sans): base.
- **Body small** (400, 0.8125rem, 1.35, sans): slip titles (clamped to 2 lines), findings, table cells.
- **Ask** (600, 0.8125rem, 1.35, sans, thermal red): the exact ask, clamped to 2 lines.
- **Label** (600, 0.75rem, 0.06em, uppercase, sans): station names, collapsed vertical station labels, type tags (0.04-0.05em).
- **Data** (500-600, 0.75rem, mono): timers, counts, status heads (uppercase, 0.02em), repo names, paths, receipt stage lines (0.8125rem), kbd hint.

### Named Rules
**The Printer Rule.** Mono only for printed data: ids, times, counts, paths, repos, status heads, stage lines. Headings, buttons, labels and prose are sans.

## Layout

A sticky 52px gunmetal top bar, then a 16px-gutter main column: the Needs-you strip (horizontal row of 264px slips in a steel tray), then the work area switched by Rail/List tabs.

The rail is a CSS grid: row 1 is the steel bar with station headers, row 2 the station bodies. Populated stations are 176px columns (`--col`); empty stations collapse to a narrow column with a vertical label and a zero count. Slips stack with 10px gaps. The rail scrolls horizontally inside an 8px-radius frame.

The receipt is a 440px right-side panel under the top bar (400px below 1100px; full-height sheet above the bar below 720px). The list is a sticky-header table (min 1040px) on a paper sheet.

Spacing runs on a 2px step: 2, 4, 6, 8, 10, 12, 16, 20; 8-12 dominate.

Responsive: below 1100px the rail snaps by column (proximity). Below 720px the top bar unsticks and reflows (brand, live, tabs; search and demo badge; filters scrolling on their own row), columns become 80vw with mandatory snap, Needs-you slips 78vw.

## Elevation & Depth

Hybrid but low: slips are lifted paper with a soft two-layer ambient shadow; everything else is flat tonal layering (ground, steel tray, paper). Depth is the paper sitting on steel, not cards floating.

### Shadow Vocabulary
- **Slip rest** (`0 1px 1px rgb(0 0 0 / .06), 0 3px 8px rgb(0 0 0 / .08)`): slips, list sheet.
- **Slip lift** (`0 2px 2px rgb(0 0 0 / .08), 0 6px 14px rgb(0 0 0 / .13)`): slip hover with 1px rise; message slips.
- **Receipt** (`-6px 0 24px rgb(0 0 0 / .18)`): receipt panel edge; removed on mobile sheet.
- **Popover** (`0 4px 18px rgb(0 0 0 / .28)`): station gate help.
- **Rail highlight** (`inset 0 1px 0 rgb(255 255 255 / .18)`): the only treatment on the flat rail bar.

### Named Rules
**The Flat Steel Rule.** The rail bar and clips are flat colour. No gradients, bevels or metallic sheen.

## Shapes

Slips are nearly square-cornered (3px), controls 4px, fields 6px, trays and frames 8px, counts/timers/chips fully round. Perforation is a 1px dashed ink line (30%) inset 6px from a slip's bottom edge; the same dashed rule separates list rows, findings, log lines and the receipt's tear line. Receipt stage lines use a 2px dotted leader between stage name and time. Clips are 22x8px rail-steel rounded rects centred on the slip top.

## Components

### Top bar
Gunmetal, sticky, wrapping flex with 8px/14px gaps. Wordmark (rail-and-slips SVG + sans 600 1rem), live dot (green live, amber pending/offline with amber text), search field (translucent white 8% fill, 22% border, 6px radius, `/` kbd hint), filters, demo badge (pale yellow pill), Rail/List tabs pushed right. Focus outlines invert to light steel.

### Segmented filters
Translucent tray (white 8%, 4px padding, 6px radius) of 26px buttons, 500 weight. Hover white 10%; selected inverts to light steel fill with gunmetal text. The Needs-you segment carries a red count.

### Needs-you strip slip
A thermal slip, 264px, 3px red top edge. Prints id + timer, then the ask (red, 2 lines), then the station in muted small text. No clip; it is the expo shelf, not the rail.

### Rail bar, station header, collapsed station
One flat rail-steel bar across all columns, 8px top radius. Headers: uppercase white label (underlined when it is the active station filter), count pill, `?` icon button opening the gate popover; a hot station gets a white 13% wash. Bodies are steel at 50% with a 1px left hairline. Empty stations collapse to a count and a vertical rotated label.

### Rail slip
Thermal paper, 3px radius, slip-rest shadow, flat dark clip on top, dashed perforation at the bottom. Lines: id (mono bold) + timer chip; title (2 lines); status line (14px SVG icon + uppercase mono head, then a 2-line detail; red when needs-you); foot (uppercase type label + mono repo, muted). Needs-you slips add the 3px red top edge and keep the clip above it. Selected: 2px ink outline. Changed: 1.2s dark ring flash.

### Timer chips and PR chips
Round pills, mono 600 0.75rem. Timers: fresh/aging/late tint+ink pairs; neutral ink 8% otherwise. PR chips: same pairs as ok/warn/bad with a 13px SVG icon. Severity tags (P1 red, P2 amber) are 3px-radius mono.

### Receipt panel
Paper slide-in (220ms ease-out). Mono receipt id (no focus box), close button, title, meta row (outlined type tag, repo, links with external SVG), mono figures, red-tinted ask block, dashed tear line, then stage lines: status icon, mono stage name, dotted leader, right-aligned time; detail indented 24px beneath. Current stage bold, future muted, needs red. Then sections: findings, PR, staging, collapsible log.

### Findings rows
Dashed-separated rows: severity tag, mono path:line, muted source; finding text; muted "Fix:" line.

### List table
Paper sheet with sticky steel header row, sortable sans headers with a 12px chevron. Rows dashed-separated, hover ink 4.5%, selected 9%. Cells: underlined mono id, outlined uppercase type tag, station name over progress notches, status line, mono timers.

**Progress notches:** one 7x9px rect per stage, 9px pitch. Done stages solid ink (skipped ink 35%); current stage green (working), amber hatch (waiting), red (needs/fail); future stages outlined ink 40%.

### Empty, error and skeleton states
Empty/error states are a paper message slip (4px radius, lift shadow, dashed perforation) centred over the rail with a sans title, prose and a gunmetal button. Server-down is a red-tinted banner with a code snippet and Retry. Skeleton slips are shadowless paper with 10px ink-10% bars pulsing at 1.4s.

### Motion
Slips FLIP to their new position over 420ms `cubic-bezier(.2,.8,.2,1)`; new slips drop in 8px over 180ms ease-out; hover rise 120ms ease-out. All of it is off under reduced motion.

## Do's and Don'ts

### Do:
- **Do** print every slip, receipt and sheet on thermal paper (#fbfbf8) with print ink.
- **Do** carry ticket age in the timer chip only, stepping fresh to aging to late at the data model's thresholds.
- **Do** hang rail slips flush from the rail bar with the flat rail-steel clip, and end every slip with the dashed perforation.
- **Do** FLIP moved slips to their new station (420ms) and respect reduced motion.
- **Do** use inline 16px SVG icons (1.5 stroke, round caps, currentColor) for every status mark.
- **Do** derive muted text by mixing ink 72% into its surface.

### Don't:
- **Don't** use thermal red for anything that is not needs-you, failure, late or P1.
- **Don't** colour slips, column headers, or type tags by type, repo or station.
- **Don't** set headings, buttons or prose in mono, or ids, times and paths in sans.
- **Don't** add gradients, bevels or sheen to the rail bar or clips.
- **Don't** build the neutral kanban: white cards on grey with an indigo accent.
- **Don't** use glyph or emoji icons for status.
