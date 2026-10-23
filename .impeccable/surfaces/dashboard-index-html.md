---
version: 1
slug: "dashboard-index-html"
primary_target: "dashboard/index.html"
related_targets: []
---

## Scope

Local dashboard for koutei (`dashboard/index.html`, served by `dashboard/server.mjs`). Mode: Operate. Audience: one developer glancing from a terminal-side browser tab. Job: see every ticket's stage, spot what needs them, drill into why. Read-only; data from `~/.koutei/events/*.jsonl`.

## Direction contract

THESIS: Every ticket is cloth taking indigo, one dip per stage, deeper with every dip: 工程, the steps of the work. Position on the pipeline reads from colour before any label; only what waits on the human breaks the indigo, in ochre.

OWN-WORLD: User-chosen Koutei brand (docs/brand/koutei.html, docs/brand/koutei-board.png). Kinari cloth ground, ai indigo chrome, paper slips and receipt. A ten-dip aizome ramp (d1 palest at classify to d10 at done) dyes station heads, slip bands and progress notches. Oudo ochre marks needs-you; red is failure, late and P1 only. Zen Kaku Gothic New for wordmark and text, Zen Old Mincho for the 工程 kanji, IBM Plex Mono for ids and data; 13px type floor for Windows legibility.

STORY: The developer sees the Needs-you tray first (ochre band, exact ask, how long it has waited), reads the dyed rail for where everything stands, and opens a slip into the receipt: urgency-weighted status stamp, stage lines with the current row tinted, findings, PR gate state, staging.

FIRST VIEWPORT: Ai top bar (stacked-steps mark, koutei 工程 wordmark, live dot, search, status filters with an ochre needs count, type and repo selects, Rail/List tabs). Below, the Needs-you tray of ochre-banded slips. Then the rail: ten station heads dyed d1 to d10 over wall bodies, paper slips hanging beneath with a 3px band in their station's dip. Clicking a slip opens a right-side receipt over a black scrim; on mobile it becomes a full-height sheet.

FORM: Koutei, chosen by the user from docs/brand/koutei.* (replaces the earlier Kitchen Ticket Rail world). Signature move: a slip slides to its new station (420ms FLIP) while its top band crossfades from the old dip to the new, deeper one (700ms, 200ms delay), and its status stamp presses in when it changes.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
