# Agent tasks

`scripts/agent-task.mjs`, installed as `~/.agents/tools/agent-task.mjs`, records
delegated T3 work: ownership, partial edits and provider/model quota failures.
It records evidence; T3 controls dispatch and completion.

## Shared workflow policy

### Delivery owner

The originating thread owns integration, verification and the authorized endpoint.
Record its identifier in the existing handoff and builder briefs. Workers return
changes, checks and blockers there; the coordinator verifies the combined result.

When its provider is unavailable, continue in that thread on an already authorized
provider/model using the host's supported switch. Preserve session identity,
handoff path, workspace, receipts and pending work; record new provider runtime
sessions separately. Existing scope, model/options, review and publication
authorization still apply. If switching is unavailable, checkpoint the blocker
and observed reset information there.

Thread transfer requires an explicit handoff naming the successor, revision and
changes, verified checks, blockers and active worker IDs. The successor acknowledges
acceptance in its own session record, referencing the outgoing handoff. End outgoing
integration before successor integration starts; route outstanding worker results
to the successor. Keep one active integration owner and each session's own handoff.

### Parallel opinions and bounded builders

When delegation is requested or authorized by the active workflow, use parallel
opinions for ideas and high-risk decisions. Reconcile alternatives before building.
Opinions and reviews stay read-only; the coordinator records their evidence.

A builder brief names ownership (files/module), deliverable, acceptance checks,
dependencies, base revision and workspace. Assign shared files one writer at a time,
with integration order across worktrees. Tell workers to preserve other sessions'
changes. Inspect child results against the deliverable before declaring completion.

### Evidence in the existing handoff

Use `agent-session.mjs` and its guide to update only the session's explicit handoff.
Keep one current-state section, updated at the actual stopping point, including
after merge:

- Done: implemented scope and commit or identified uncommitted changes.
- Verified: completed commands, outcomes, tested revision/snapshot and result paths;
  distinguish passing, failed, skipped and unavailable checks.
- Remaining: unfinished scope, active task/run IDs, blocker causes and unblock
  actions; write "none" when clear.
- Exact resume commands: executable next actions in the recorded worktree.

Check files and evidence before accepting worker claims as Done or Verified.

### Quota and context recovery

On quota failure, preserve partial edits and task/run IDs. Obtain the observed
reset timestamp and timezone from the matching failed run before recording the
terminal receipt; see `record` below for timestamp inputs. Missing, ambiguous or
invalid resets stay unknown; capacity errors alone supply no reset time.

Before retrying, inspect receipts and active work. Follow T3's returned `next` and
completion mechanism, preserving application-owned resumes without duplicate
dispatch. Before reset, continue independent work or checkpoint and end the turn.
After reset, attempt one recovery at a time with a new request ID and the same
session. Retain the failed receipt and verify the recovery result. Unknown resets
stay blocked; use an already authorized available alternative or report the blocker.

On context rejection, transfer only accepted scope, revision, owned files, completed
checks, unresolved findings and next action. If rejected again, shorten further or
start an authorized fresh scoped child. Send evidence paths instead of transcript
replay; record the failure if a minimal transfer still cannot start.

### Review provenance

Before another review, inspect and record the prior review's actual provider
instance, executed model, base/head SHAs and scope in the existing handoff. Include
HEAD and hashes of reviewed dirty/untracked files for uncommitted work. Keep
requested and executed model distinct; OCR supplies file selection and rules.
Recover unavailable identity from the matching task/run when exposed; otherwise
mark identity and reviewer independence unknown.

Reuse reviews only for matching snapshots and scope. Justify reruns with changes
or unresolved findings; use a different actual reviewer when an independent opinion
is intended and authorized. New review responses carry execution identity and
snapshot. The coordinator records them under the read-only rule above.

## Commands

Run from the worktree root. `--session` is the stable coordinating-session UUID;
`--id` is the stable `clientRequestId` for one dispatch, reused on transport retries.

```sh
node ~/.agents/tools/agent-task.mjs begin  --session UUID --id ID --provider P --model M --paths a.js,docs/b.md [--handoff ABS.md]
node ~/.agents/tools/agent-task.mjs record --session UUID --id ID [--provider P --model M] [--handoff ABS.md] [--trace ABS.json] [--reset-at ISO_TIMESTAMP] < result.json
node ~/.agents/tools/agent-task.mjs show   --session UUID [--id ID]
```

Dispatch only after `begin` succeeds. The coordinator calls `record` on the initial
`delegate_task` result and pushed completion or permitted status read. Output is one bounded JSON
line: exit `0` success, `1` error (stderr), `3` unavailable.

### begin

Snapshots branch, HEAD and owned-path hashes (`null` for absent files). Paths must
be repo-relative; existing paths must be regular files, not symlinks. Same-ID retries reuse the original
snapshot; different provider/model, paths, handoff or worktree context is rejected.

A provider/model quota block with a future or unknown reset returns `unavailable`
and `resetAt` (null if unknown), creating no receipt. Expired blocks permit new
attempts while retaining history. `show` lists currently blocked keys. The caller
chooses any authorized fallback; the helper does not substitute providers.

### record

Accepts MCP result JSON on stdin (1 MiB, text only), selecting `structuredContent`
when present. Statuses: `queued`/`running`/`waiting` (require `taskId`) or terminal
`failed`/`completed`/`cancelled`/`interrupted`. Task IDs are opaque, including
percent-encoded segments; they are stored as values, never filenames.

Records task ID, provider/model/options, a bounded summary and changed owned-path
hashes, including partial edits after failure without a handoff. Options accept
T3's `[{id, value}]` or a flat map; later omission preserves prior options.
Provider/model must match `begin`. Terminal results are immutable and identical
records idempotent, including concurrent recording.

Only failed results with `failure.class: "usage_limit"` or observed Codex/Claude
quota/capacity phrases create a block. A timezone-qualified ISO timestamp from
`--reset-at`, `failure.resetAt` or `resetAt` sets its expiry. Missing/malformed values
remain blocked; text such as "try later" supplies no expiry. Other failures and
quota text on non-failed results leave availability unchanged.
Concurrent failures retain the stronger active block: the later known reset wins,
and an unknown reset stays blocked.

`--handoff` binds an explicit existing absolute file once. Attach it at `begin`,
`record`, or a repeated terminal `record` when it becomes available, even after
failure/interruption. The helper hashes it without writing it or choosing by recency;
a missing bound file becomes `after: null`. Repeated terminal records can refresh
that hash. `--trace` writes a sanitized payload to a new absolute path, omitting
long strings/base64; an existing destination fails.

## Storage

`<git-dir>/agent-tasks/<session>/{tasks/<id>.json, quota/<hash(provider,model)>.json, locks/}`;
outside Git, `~/.agents/agent-tasks/<session>/`. State is worktree-specific, not shared
across worktrees. Writes are atomic, with per-task and per-quota-key locks.

Only the creating process removes a held lock. Timeout (default 10 s;
`AGENT_TASK_LOCK_WAIT_MS` override) fails naming the retained lock. After a crash,
verify no agent-task process remains before manually removing that exact lock.
