# Dashboard

A local view of every ticket's stage, with what needs you first, plus Clear and dated archives.

```sh
npm run dashboard          # node dashboard/server.mjs, then open http://127.0.0.1:4477
npm run demo               # same UI with clearly fake sample tickets; one ticket advances every 12 s
npm run dashboard -- --port 8080   # any port; PORT=8080 works too (default 4477)
```

- **Needs you**: tickets waiting on you, longest-waiting first, each with the exact ask ("Attach 3 screenshots to PR #418", "Approval is stale").
- **Rail**: one column per stage, from Classify through Done. Each ticket slip shows its time at that stage, coloured green, then amber, then red as it ages, like a kitchen display. Slips slide to the next stage as events land. The `?` on each stage explains its gate.
- **List**: a sortable table with a progress strip and reported token usage per ticket. Unavailable usage differs from zero.
- **Releases**: the third tab groups tickets by repository and target release. Untagged features and bugs appear under **Unassigned**; spikes and investigations are excluded. Each group shows how many tickets are ready (for example `0/3 ready`) and lists each ticket's blockers, such as merge or staging not recorded, acceptance proof missing or failed, or needs attention. **Copy summary** copies the group's status. See [Delivery planning](#delivery-planning).
- **Filters and search**: the top bar filters by status (All, Needs you, Blocked, Failed, Active, Done), work type and repository, and searches by ID, title, PR, branch or detail. Press `/` to jump to search. Click a stage label on the rail to show only that station; click the station chip in the top bar to clear it.
- **Recent updates**: tickets that changed since the page opened appear in a list above Needs you, newest first, each with an **Open card** link.
- **Cycle times and usage**: expand the section above the board for median and p90 stage durations across live tickets and archives. Active and skipped stages are excluded; sample counts are shown. Archives include token totals and reporting coverage.
- **Receipt**: click any slip (or open `#PAY-412`) for the full record: every stage with elapsed time and detail, cross-review findings, PR gate state, the staging link, and the raw event log.
- **Clear**: confirms how many tickets will be archived; Cancel changes nothing. Confirm moves current `.jsonl` event files into a dated directory under `~/.koutei/archives/` (or `$KOUTEI_HOME/archives/`) and empties the live board without reloading. New events, even for the same ticket ID, start fresh histories. Clear shares the workflow's per-ticket locks; if a ticket is syncing, nothing moves and you can retry after sync finishes. If a filesystem error interrupts Clear, completed moves remain available in Archives; inspect both views before retrying.
- **Archives**: browse each dated archive and open tickets in the same receipt, with stages, findings, PR, staging, event log and raw events. Archived details are read-only. In demo mode, Clear and archives affect memory only and reset when the demo server restarts.
- **Local write protection**: `POST /api/clear` requires a matching Origin and Host on the loopback server and rejects cross-site requests. No CORS access is enabled; static and archive paths remain constrained. The dashboard does not approve, merge or release tickets.
- **Bell**: switch on **Bell off → Bell on** in the top bar and a kitchen service bell rings for requests, failures and staging completion (at most once every 1.5 s, never on page load); enable **Bell for routine changes** to include other stage/status transitions. The sound is synthesized in the browser with Web Audio, so there is no audio file or license. Browsers only allow sound after a click, so the button plays one ding to confirm. The setting is remembered.

![Dashboard rail with the Needs you strip and a slip per ticket at each stage](images/dashboard-rail.png)

![Receipt panel for PAY-398: the stale-approval ask, resume prompt and where the time went](images/dashboard-receipt.png)

![List view with station progress, status, token usage and PR for each ticket](images/dashboard-list.png)

![Releases view: readiness per repository and release, with each ticket's blockers](images/dashboard-releases.png)

![Cycle times and usage: samples, median and p90 for each station](images/dashboard-stats.png)

![Archives after Clear: a dated history listing every archived ticket](images/dashboard-archives.png)

How it gets its data: the skill and scripts append one JSON line per transition to `~/.koutei/events/<ticket>.jsonl` (`KOUTEI_HOME` moves it). The server watches that folder and pushes updates over Server-Sent Events; nothing is polled from GitHub. Record an event by hand with:

```sh
skills/ticket/scripts/event.sh PAY-412 evidence needs "Attach 3 screenshots to PR #418"
```

Stages are `classify workspace implement review evidence pr ask merge staging done`. Statuses are `start` (agent working), `wait` (external system), `needs` (you), `ok`, `fail` (agent retrying) and `skip`. `crossreview.sh`, `wait-pr.sh` and `wait-staging.sh` record their own events when `TICKET` is set.

Agents can also emit independent answer or approval requests using the special `request` stage. Use `needs` with a nonempty action in `detail`, a stable nonempty string `data.id`, and `data.kind` of `answer` or `approval`. Emit `ok` with the same ID after the answer or approval is handled (including rejection or cancellation):

```sh
skills/ticket/scripts/event.sh PAY-412 request needs "Which region should we use?" 'data={"id":"region-1","kind":"answer"}'
skills/ticket/scripts/event.sh PAY-412 request needs "Approve the migration plan" 'data={"id":"plan-1","kind":"approval"}'
skills/ticket/scripts/event.sh PAY-412 request ok "Answer received" 'data={"id":"region-1"}'
skills/ticket/scripts/event.sh PAY-412 request ok "Approval handled" 'data={"id":"plan-1"}'
```

Request events do not move the workflow or close its current stage. Pending requests appear in Needs you with their action text; each ticket is counted once even with multiple requests or an existing workflow `needs` reason. Resolving one ID leaves other reasons intact. Repeating a pending ID updates its action; use a new ID for each new request. Malformed request events are ignored. Requests remain read-only in the dashboard: the agent handles the answer or approval in its host and emits the resolution event. No answers, approval decisions, or secrets need to be stored in the event log.

The server binds to `127.0.0.1` only and serves a fixed list of app files plus `/reports/<ticket>.html` or `.md` from the shared home's reports folder. Report HTML is sandboxed; Markdown is served as plain text. Ticket text is rendered as text. To run it in Docker, set `HOST=0.0.0.0`, publish the port to localhost only (`-p 127.0.0.1:4477:4477`), and mount the shared home to preserve events and reports.

## Ticket token usage and reasoning

Ticket details show the active session's reasoning level and reported token totals across ticket sessions. `event.sh` accepts `TICKET_AGENT_REASONING` and `TICKET_AGENT_USAGE` alongside the existing model, harness and original session ID metadata. Claude Code effort falls back to `CLAUDE_EFFORT`, then `CLAUDE_CODE_EFFORT_LEVEL`. Usage must be a cumulative snapshot scoped to this ticket in that session, rather than all work previously done in the conversation:

```sh
## Codex
export TICKET_AGENT_HARNESS=Codex TICKET_AGENT_REASONING=high
export TICKET_AGENT_USAGE='{"input_tokens":1000,"cached_input_tokens":400,"output_tokens":200}'
# Claude Code: also export TICKET_AGENT_SESSION_ID from the original runtime ID
export TICKET_AGENT_HARNESS="Claude Code"
export TICKET_AGENT_USAGE='{"input_tokens":100,"cache_read_input_tokens":400,"cache_creation_input_tokens":500,"output_tokens":200}'
```

Both examples produce 1,200 total tokens. Cached reads and cache writes are included in displayed input, never added twice. Refresh the snapshot before recording an event. Repeated snapshots replace the current session's counts; resumed sessions add their own counts. Unknown usage displays Unavailable. Runtime usage must be supplied by the agent or host; the dashboard does not scan private transcripts or infer reasoning settings from the model name. See [Codex JSON output](https://developers.openai.com/codex/noninteractive) and [Claude programmatic output](https://code.claude.com/docs/en/headless).

## Delivery planning

Ticket event data can record full acceptance snapshots, an optional token budget, and a target release. Criteria start pending; a pass requires explicit test/result or artifact evidence, never an issue checkbox or generic successful stage. Invalid optional metadata is diagnosed and ignored without stopping event recording. Live tickets can have a localStorage budget override keyed by repository, issue ID and creation time; it does not rewrite history or apply to archives. Budget alerts are based on recorded token usage and do not estimate unavailable usage.

Release groups use the recorded repository and release; untagged features and bugs appear under **Unassigned**, while spikes and investigations are excluded. Readiness requires recorded merge and staging success, proved criteria, and no current unresolved request, dependency or failure. Missing proof or a missing gate is shown as a blocker. Needs you ranks tickets by unique transitive downstream count, then oldest wait; cycles and self references do not count, and completion does not promise that every downstream ticket is immediately unblocked. Repeated failures group matching review findings or CI/stage failures across distinct recorded attempts; repeated polling within one attempt does not count again, and a failure clears only on explicit later pass or fresh review results. These summaries use event history only. The dashboard does not contact GitHub or perform remote operations.

## Recovery, alerts, search and timing

- **Resume:** live receipts offer Copy resume prompt and a selectable fallback. It includes the recorded worktree, branch, session, issue/PR, last completed step and next action. Older events without a worktree say it is unavailable.
- **Agent health:** `node skills/ticket/scripts/heartbeat.mjs <ticket> <agent-pid>` runs as a background helper with the original `TICKET_AGENT_SESSION_ID` or `CODEX_SESSION_ID`. It pulses every 30 seconds; after 90 seconds the receipt and slip say Heartbeat overdue. Process exit records Agent disconnected. Completion, session replacement or Clear stops the helper. Legacy tickets say Heartbeat unavailable. This measures process liveness, not productive work.
- **Alerts:** Bell and Desktop are independently opt-in. Requests (including independent answers/approvals), failures and staging completion alert by default; routine bell transitions have a separate checkbox. Desktop requires browser permission; clicking a notification opens the ticket. Initial history and unchanged reloads stay quiet.
- **Search:** open Archives to search current tickets and all dated histories together by ID, title, PR, branch or detail. The status, type and repo filters apply there too, including Blocked (human or external wait), Failed and Done. Duplicate ticket IDs retain separate dated receipts.
- **Where time goes:** each receipt summarizes implementation, cross-review, human/review wait, deployment and other recorded intervals. Retries and status changes count once; completed-step gaps are excluded. Archived timing freezes at archive time. These are elapsed workflow intervals, not billed hours or token usage.
