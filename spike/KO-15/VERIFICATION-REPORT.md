# Claude and Codex hook verification

**Date:** 24 October 2026, Asia/Manila. **Platform:** Windows, Node 24.16.0.
**CLIs:** Claude Code 2.1.309; Codex 0.164.0.
**Scope:** verify the four supplied acceptance-criteria groups; no production implementation or enablement.

## Decision

**The hook primitives are feasible, but the complete dashboard workflow is not ready to enable.**

Codex has fresh passing proofs for lifecycle logging, explicit allow and deny,
PostToolUse, Stop-based reply continuation, and delivery of a queued message to
a running interactive session. The allow/PostToolUse proof requires the
full-access profile in this Windows environment; workspace-write rejects the
shell command before execution. This is not a sandboxed allow-path pass.

Claude has earlier captures for the same hook primitives, and direct tests of
the shared proof handlers pass. Fresh Claude runs capture SessionStart and
UserPromptSubmit, then fail with HTTP 429 `usage_limit_reached`. The CLI reports
reset at **4:30 AM Asia/Manila**. Fresh Claude tool execution and Stop continuation
are therefore **blocked**, not verified passes and not demonstrated product defects.

The actual hook-to-stage adapter and dashboard control endpoints do not exist.
Session-bound tokens, reply bounds, and Host/Origin enforcement are missing.
The security assessment is **do not enable the proof as a production gate**.

## Provider verification

| Capability | Claude | Codex |
| --- | --- | --- |
| SessionStart and UserPromptSubmit | Fresh captures pass before quota failure | Fresh clean run passes |
| Stop lifecycle | Earlier capture; fresh run blocked by quota | Fresh pass |
| Explicit PreToolUse allow | Earlier proof; fresh run blocked | Fresh pass with full access; workspace-write shell blocked by policy |
| Successful shell PostToolUse | Earlier event capture; fresh run blocked | Fresh full-access pass, shell exit 0 and exact marker output |
| Explicit PreToolUse deny | Earlier proof; shared handler direct test passes; fresh run blocked | Fresh pass with both workspace-write and full access |
| Reply delivered as Stop block reason | Shared handler direct test passes; earlier `PONG` continuation; fresh run blocked | Fresh exact `KO15_REPLY_RECEIVED` response and two Stop events |
| Queue to running interactive session | No Codex-style `queue --thread` subcommand in installed CLI; Claude transport parity not proven | Passed earlier in this session: queued before first Stop, delivered as next turn |
| Queue to running `codex exec` | Not applicable | Accepted after rollout persistence, but **not delivered before process exit** |

Claude's prior evidence is in [claude-events.jsonl](evidence/claude-events.jsonl),
[allow](evidence/claude-gate-allow.txt), [deny](evidence/claude-gate-deny.txt), and
[reply](evidence/claude-stop-reply.txt). These are retained historical captures,
not newly successful live tests. The new quota response and hook events are in
[claude-clean.txt](evidence/both-verification/claude-clean.txt) and its adjacent
event file. All four new Claude attempts returned the same quota error.

Fresh Codex evidence:

- [Initial isolated runs](evidence/both-verification/results.json): clean, deny,
  and reply pass; workspace-write allow cannot execute the shell.
- [Full-access allow capture](evidence/both-verification/codex-allow-danger-full-access.txt)
  and [event log](evidence/both-verification/codex-allow-danger-full-access-events.jsonl):
  PreToolUse, successful shell command, PostToolUse, and Stop.
- [Full-access deny](evidence/both-verification/codex-deny-danger-full-access.txt):
  explicit `dashboard reply: deny` engine rejection, no shell PostToolUse.
- [Reply capture](evidence/both-verification/codex-reply.txt): actual model message
  `KO15_REPLY_RECEIVED`, not merely an echoed prompt or hook reason.
- [Interactive queue transcript proof](evidence/codex-queue-delivery.json):
  user message followed by exact assistant response; two complete turns.
- [Persisted exec queue attempt](evidence/both-verification/exec-queue.json):
  queue sent before first Stop while process is running; queue exits 0; target
  exits 0 with one UserPromptSubmit/Stop pair and no queued response. A queue
  acknowledgement alone is insufficient proof of delivery. Resume behavior
  after that exit was not tested.

## Acceptance criteria: Claude tracking adapter

| Criterion | Result | Evidence |
| --- | --- | --- |
| SessionStart, UserPromptSubmit, PostToolUse matching PR/workspace, and Stop post to event.sh | **Not implemented** | Native hook events exist, but no adapter maps them to event.sh. The spike logger only appends its own diagnostic JSONL. |
| Ticket ID derived from cwd | **Not implemented** | event.sh takes an explicit ticket argument; proof handlers ignore cwd. |
| No-op outside ticket worktrees | **Not implemented** | Direct handler calls outside ticket cwd still accept decisions and consume replies. This does not demonstrate a scoped adapter. |
| Tests for every mapped stage | **Absent** | Existing tests cover event writing and dashboard folding, not a Claude hook-stage adapter. No PR/workspace matching path exists to exercise. |

Reusable production pieces are [event.sh](../../skills/ticket/scripts/event.sh)
for event storage and [fold.js](../../dashboard/fold.js) for stage interpretation.
They do not by themselves satisfy the adapter criteria for either provider.

## Acceptance criteria: dashboard approve/deny gate

| Criterion | Result | Evidence |
| --- | --- | --- |
| PreToolUse reads a dashboard-written decision | **File proof only** | Shared handler reads allow/deny from DECISION_FILE; no dashboard writer or end-to-end control flow exists. |
| Loopback only | **Default only; not enforced** | server.mjs defaults to 127.0.0.1, but HOST can override it. Verification server was explicitly pinned to loopback. |
| Host and Origin checks | **Missing** | GET /api/events returned 200 with a hostile Host, hostile Origin, and both together. |
| Per-session token file with 0600 permissions | **Missing** | No control token creation or validation exists; there is no token artifact whose permissions can pass this check. Windows ACL equivalence was not tested. |
| Deny blocks the tool call | **Primitive proven** | Claude prior capture; Codex fresh denial in both profiles; direct handler test. |
| Tests using the existing gate proof | **Primitive tests added** | Direct allow/deny/invalid/missing decision tests and fresh CLI harness. No dashboard endpoint exists to test end to end. |

[server.mjs](../../dashboard/server.mjs) accepts only GET/HEAD. POST requests to
/api/approve, /api/deny, and /api/reply return 405, confirming that the current
server exposes no mutation flow. The Host/Origin finding concerns missing
defence before a control endpoint is added; a 200 response does not establish
browser cross-origin readability. No permissive CORS response was observed.

The proof also accepts the same decision for synthetic session B after it was
written for session A. The handler does not bind the decision to session, tool,
request, or cwd. Missing and invalid decision values become `ask`.
Codex's [hook reference](https://learn.chatgpt.com/docs/hooks) says PreToolUse
`ask` is unsupported and does not block the tool. Therefore that default is not
a fail-closed approval gate. The missing-decision behavior was checked directly;
its documented Codex consequence was not separately exercised live.

## Acceptance criteria: dashboard free-text reply

| Criterion | Result | Evidence |
| --- | --- | --- |
| Stop delivers reply as block reason | **File primitive proven** | Direct output has decision:block; earlier Claude and fresh Codex continuation proofs. No dashboard writer exists. |
| Bounded length | **Fails** | A 100,001-character synthetic reply was accepted and produced a 100,040-character reason. |
| Untrusted-text labelling | **Passes in proof** | Exact prefix: `Dashboard reply (untrusted user text):`. |
| Security review before enabling | **Not ready to enable** | This assessment found unbounded input and absent session/authentication/HTTP controls. Production integration remains disabled. |

The direct test also verifies one-time consumption: the file is renamed to
.consumed and the next invocation has no reply. This is not a concurrency or
replay-security guarantee. Another synthetic session outside ticket cwd can
consume the reply. The label alone does not isolate the text from model
instructions or provide authorisation.

All 13 direct boundary observations are saved in
[boundaries.json](evidence/both-verification/boundaries.json). Passing the
observation script means its measurements matched current behavior; it does
**not** mean the missing security acceptance criteria passed.

## Acceptance criteria: Codex rerun and failed hooks

The clean logger captures exactly SessionStart, UserPromptSubmit, and Stop with
no Failed hooks. An isolated child-process config directory excludes unrelated
user hooks. Existing authentication is linked temporarily, not copied into the
repo; auth links are removed after each run.

The global monitor configuration references a missing
`<home>/Documents/Claude-Code-Agent-Monitor/scripts/codex-hook-handler.js`.
A targeted Node invocation reproduces exit 1 and MODULE_NOT_FOUND; see
[diagnosis](evidence/codex-hook-diagnosis.json). This explains a failure on each
event mapped to that handler. Other installed-hook failures cannot be attributed
from the available captures; per-hook stderr was not recovered. No global hook
configuration was edited.

Queue delivery is verified for a running interactive Codex session. The earlier
immediate exec attempt failed before persistence with `no rollout found`.
The new test waits for UserPromptSubmit and an existing rollout, then receives
a successful queue acknowledgement, but the exec process still exits without
processing that message. Treat interactive and exec delivery as distinct modes.

## Checks and reproducibility

- Repository suite, run through Git Bash: **68 passed, 0 failed, 0 skipped**.
- Fresh provider matrix: Claude's four runs quota-blocked; Codex clean/deny/reply
  pass; workspace-write allow blocked by policy. Targeted full-access allow and
  deny subsequently pass.
- Direct proof/server boundary checks: **13 observations asserted**.
- New verification scripts pass `node --check`; whitespace checks pass.
- Captures contain synthetic data. No real PR creation, repository write from
  the model, dashboard control enablement, deployment, or global-config fix ran.

From the worktree root:

```powershell
# Live matrix; requires available Claude and Codex quota.
node spike/KO-15/verify-hooks.mjs C:/nvm4w/nodejs/node_modules/@openai/codex/bin/codex.js C:/Users/kryoware/.local/bin/claude.exe
# Targeted Windows proof: only a harmless echo command; model sandbox is disabled.
node spike/KO-15/verify-hooks.mjs C:/nvm4w/nodejs/node_modules/@openai/codex/bin/codex.js C:/Users/kryoware/.local/bin/claude.exe Codex allow danger-full-access
node spike/KO-15/verify-hooks.mjs C:/nvm4w/nodejs/node_modules/@openai/codex/bin/codex.js C:/Users/kryoware/.local/bin/claude.exe Codex deny danger-full-access
node spike/KO-15/verify-boundaries.mjs
node spike/KO-15/verify-exec-queue.mjs C:/nvm4w/nodejs/node_modules/@openai/codex/bin/codex.js
& 'C:\Program Files\Git\bin\bash.exe' -lc 'node --test'
```

The verification scripts reuse the three existing spike handlers. They save
evidence rather than installing adapters. Live harness nonzero exits and raw
`passed:false` entries must be interpreted with the captured cause: quota,
sandbox policy, and a hook defect are different outcomes. Temporary config
directories may produce PATH-helper warnings, which are not hook failures.

Protocol references: [Claude hooks](https://code.claude.com/docs/en/hooks),
[Claude CLI](https://code.claude.com/docs/en/cli-reference),
[Codex hooks](https://learn.chatgpt.com/docs/hooks), and
[Codex queue](https://learn.chatgpt.com/docs/cli/reference).

## Remaining verification

Fresh Claude allow/deny, PostToolUse and Stop continuation require quota reset.
Neither provider has a verified dashboard UI round trip, cwd-based ticket
adapter, PR/workspace stage matching, authenticated control endpoint, interactive
PermissionRequest flow, concurrency/replay test, or cross-platform run. These
are explicit gaps; the existing passing repository suite does not cover them.
