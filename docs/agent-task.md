# agent-task

`scripts/agent-task.mjs` records receipts for delegated T3 tasks: what a child owned, what it left behind, and which provider/model hit a quota. It is node-only and self-contained, so it installs flat as `~/.agents/tools/agent-task.mjs`.

It does not call T3, poll, or mutate app state. T3's native completion callback cannot be intercepted; the skill that delegates must call `begin` before and `record` after each `delegate_task` (and after each `task_status` / pushed completion).

## Commands

Run from the worktree root. `--session` is the stable root thread UUID, `--id` the stable `clientRequestId` (retries reuse it).

```sh
node ~/.agents/tools/agent-task.mjs begin  --session UUID --id ID --provider P --model M --paths a.js,docs/b.md [--handoff ABS.md]
node ~/.agents/tools/agent-task.mjs record --session UUID --id ID [--provider P --model M] [--handoff ABS.md] [--trace ABS.json] < result.json
node ~/.agents/tools/agent-task.mjs show   --session UUID [--id ID]
```

Output is one bounded JSON line. Exit `0` ok, `1` error (JSON on stderr), `3` unavailable.

### begin

Validates identifiers, rejects `..`, absolute, drive, `.git`, symlink and non-file `--paths`, and a cwd that is not the worktree root. Snapshots branch, HEAD and the SHA-256 of each owned path (`null` if absent). A repeated `--id` with the same context returns the original snapshot (`reused:true`); a different provider/model/paths/handoff is rejected.

If the session already has a terminal quota failure for this provider/model, `begin` prints `{"ok":false,"status":"unavailable",...}` and exits `3` without creating a receipt. There is no automatic substitution: the caller picks a pre-authorized fallback and calls `begin` again with a new `--id`.

### record

Reads the MCP result JSON from stdin (1 MiB cap, binary rejected), using `structuredContent` once when present. Accepts open `queued`/`running`/`waiting` (need `taskId`) and terminal `failed`/`completed`/`cancelled`/`interrupted`. `taskId` is an opaque T3 id (percent-encoded segments allowed, up to 4096 characters, no control characters); it is stored as a value and never used as a filename. Stores status, `taskId`, provider/model, model `options` flattened to a small map (T3's `[{id, value}]` array or a flat object; a later result without options keeps the prior ones), a 500-char summary, and before/after hashes of every owned path that changed. This happens even for `failed` with no handoff, so partial edits are not lost. A terminal receipt is immutable; the identical record is idempotent, including when several processes record the same id in parallel.

Provider/model given on the CLI or in the result must match `begin`. Only a `failed` result containing `You’ve hit your usage limit`, `Selected model is at capacity` or `insufficient_quota` marks that provider/model unavailable for the session; every other failure is ordinary.

`--handoff` is an explicit existing absolute file, optional at both commands. Omit it at `begin` (the child has not written one yet) and pass it to `record`, or to a repeat of the same terminal `record` after the file appears, even on a `failed`/`interrupted` receipt. It binds once; a different path is then rejected. It is hashed, never selected by recency, never written, never overwritten; a bound file that later disappears is recorded as `after: null` rather than aborting the record. `--trace` writes the sanitized payload (long strings and base64 elided) to a new absolute path; it fails if the file exists.

The parent calls `record`, so a child review stays read-only.

## Storage

`<git-dir>/agent-tasks/<session>/{tasks/<id>.json, quota/<hash(provider,model)>.json, locks/}`, using the worktree's own Git metadata directory (so receipts are not shared across worktrees); outside Git, `~/.agents/agent-tasks/<session>/`. Receipts and quota files are written atomically; per-task and per-quota-key `mkdir` locks serialize parallel `begin`/`record`. Quota is one file per key, so different keys never contend. A lock is only ever removed by the process that created it. If another holder keeps it past the bounded wait (10 s, `AGENT_TASK_LOCK_WAIT_MS` overrides), the command exits `1` naming the exact lock path and leaves it; after a crash, delete that directory by hand once no agent-task process is running.

## Code-mode pattern

```js
// 1. before delegating
const b = await run(`agent-task.mjs begin --session ${root} --id ${reqId} --provider ${p} --model ${m} --paths ${paths}`);
if (b.exitCode === 3) { /* choose a pre-authorized fallback, new reqId */ }
// 2. delegate
const r = await tools.mcp__t3_code__delegate_task({ ...args, clientRequestId: reqId });
await run(`agent-task.mjs record --session ${root} --id ${reqId}`, { stdin: JSON.stringify(r) });
// 3. on task_status or pushed completion
const s = await tools.mcp__t3_code__task_status({ taskId });
await run(`agent-task.mjs record --session ${root} --id ${reqId}`, { stdin: JSON.stringify(s) });
```
