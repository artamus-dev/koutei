---
version: 1
slug: "dashboard-index-html"
primary_target: "dashboard/index.html"
related_targets: []
---

## Scope

Local dashboard for ticket-to-ship (`dashboard/index.html`, served by `dashboard/server.mjs`). Mode: Operate. Audience: one developer glancing from a terminal-side browser tab. Job: see every ticket's stage, spot what needs them, drill into why. Read-only; data from `~/.ticket-to-ship/events/*.jsonl`.

## Direction contract

THESIS: Tickets hang on a kitchen ticket rail at their current station; the expo end shows what is waiting on the human. Refuses the neutral kanban of white cards on grey with an indigo accent.

OWN-WORLD: Gunmetal top bar, stainless ground, white thermal slips printed in mono ink with one thermal red. Kitchen-display timer colours (green, amber, red) carry ticket age. Steel rail bar with dark clips; perforated slip edges. System sans for chrome, system mono for slip data.

STORY: The developer sees the Needs-you strip first (exact ask, how long it has waited), scans the rail for flow, clicks a slip for the long receipt: stage lines with elapsed times, review findings, PR gate state, staging link.

FIRST VIEWPORT: Top bar (wordmark, live dot, search, status filter tabs, type and repo selects). Below, the red-edged Needs-you strip of compact slips with their asks. Then the rail: ten station columns under one steel bar, station name, count and gate help on the bar, slips clipped beneath. Rail and List tabs switch the work area. Clicking a slip opens a right-side receipt panel; on mobile it becomes a full-height sheet.

FORM: Kitchen Ticket Rail, position 1 on my ordered list (chosen by the user as the pick card), seed key 8c5a35af. Signature move: slips slide along the rail to their new station when events land (FLIP), and printed ticket time ages green to amber to red like a kitchen display.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
