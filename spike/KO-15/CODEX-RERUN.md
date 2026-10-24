# KO-15 Codex rerun

**Follow-up:** [Claude and Codex verification report](VERIFICATION-REPORT.md)
contains newer full-access allow/PostToolUse proofs and the persisted exec
queue result. The earlier unresolved results below remain as historical captures.

2026-10-24 (Asia/Manila), Codex CLI 0.164.0, `gpt-6-luna`, low reasoning.

The original smoke test now returns `hi`; the usage-limit blocker is gone.
The existing hook implementations were reused without changing Claude configs.

## Requested rerun acceptance criteria

- **Clean lifecycle logger passed.** `codex-rerun-clean.txt` and its event log
  capture exactly SessionStart, UserPromptSubmit, and Stop, all completed with
  no Failed hooks. `codex-rerun-clean-results.json` records the assertion result.
  An isolated, child-process-only Codex config directory excludes installed
  user hooks. Authentication uses a temporary symlink to existing credentials;
  the runner removes the link in `finally`, without copying credentials.
- **Failed hooks diagnosed.** The global hook configuration references a missing
  `<home>/Documents/Claude-Code-Agent-Monitor/scripts/codex-hook-handler.js`
  for SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, and Stop.
  A targeted invocation exits 1 with `MODULE_NOT_FOUND`; see
  `codex-hook-diagnosis.json`. This accounts for a failure on each mapped event;
  it does not attribute every additional failure from other installed hooks.
  Global config was left unchanged.
- **Queue delivery passed in a running interactive session.** The queue command
  returned success before the first Stop. After that turn finished, another
  UserPromptSubmit/Stop pair ran; the persisted transcript contains the queued
  user message and exact assistant response `KO15_QUEUE_RECEIVED`.
  `codex-queue-tui.json` captures acceptance and pre-queue events;
  `codex-queue-delivery.json` contains the minimal transcript and event proof.
  Assertions verify both message roles, the exact response, two Stop events,
  and that no Stop had occurred when the queue request was made.

The [official queue reference](https://learn.chatgpt.com/docs/cli/reference)
documents `codex queue --thread <UUID> --message <TEXT>`. This run used:

```text
codex queue --thread 01a16a27-7878-7f63-ab73-5b43a125086d --message "Reply with exactly KO15_QUEUE_RECEIVED." -m gpt-6-luna
```

Both clients used the same isolated config directory. The target was started
with `codex --no-alt-screen --dangerously-bypass-hook-trust -s read-only -a never
-m gpt-6-luna -c model_reasoning_effort="low"` and a no-tools writing prompt
long enough to enqueue while its first turn was active. Hooks were configured
in that directory's `hooks.json`, using only the existing logger. This was a
real interactive terminal session, closed with `/exit` after delivery.

An earlier queue request immediately after `codex exec --json` emitted
`thread.started` failed with `no rollout found for thread id`; see
`codex-queue-exec.txt`. That attempt does not establish whether queue delivery
works later in an exec session. The proven workflow is the interactive session
above, with SessionStart/UserPromptSubmit observed before queueing. Queueing
did not interrupt or steer the active turn; it supplied the next turn.

Repeat the clean logger check with:

```powershell
node spike/KO-15/run-codex.mjs C:/nvm4w/nodejs/node_modules/@openai/codex/bin/codex.js clean
```

The temporary directory produces a CLI warning about PATH helper aliases;
this did not cause a hook failure. No credentials were retained in repository
artifacts. The manual queue experiment's auth link was removed after closing
the terminal. The isolated daemon stop check reported `notRunning`.

## Initial experiments with inherited hooks

| Experiment | Observed result |
| --- | --- |
| Event logging | SessionStart, UserPromptSubmit, PreToolUse, and Stop captured. PostToolUse was not reached because shell execution was blocked. |
| PreToolUse deny | Passed: tool rejected with `dashboard reply: deny` before execution. |
| PreToolUse allow | Inconclusive: hook ran, but Windows shell execution was rejected by a separate policy. No PostToolUse event. |
| PreToolUse ask | Inconclusive: shell rejected by policy, no interactive approval or PostToolUse observed. |
| Stop reply injection | Passed: reply file consumed once, turn continued, and model returned `KO15_REPLY_RECEIVED`. |

OpenAI's [hook reference](https://learn.chatgpt.com/docs/hooks) says PreToolUse
`ask` is currently unsupported and continues the tool call after reporting a hook
failure. Use PermissionRequest for approval decisions. This run does not prove
an interactive approval flow.

Run from the worktree root with the installed Codex JS entrypoint:

```powershell
node spike/KO-15/run-codex.mjs C:/nvm4w/nodejs/node_modules/@openai/codex/bin/codex.js
```

The runner uses a temporary working directory, read-only sandbox, ephemeral
sessions, and invocation-only hook configuration. It bypasses hook trust for
these inspected proof hooks. `--ignore-user-config` does not isolate user-level
hooks: existing global hooks also ran and some failed. `--ignore-rules` did not
resolve the shell policy rejection. No global config or hook files were changed.
Captures contain stdout followed by stderr, not an interleaved timeline.
Each mode has a capture and event log under `evidence/codex-rerun-*`;
`codex-rerun-results.json` records checks, including incomplete execution proofs
as `passed: false`; the runner exits nonzero if any requested mode fails its
acceptance check. It writes the captures and result file before setting that exit
status. Temporary decision/reply files remain outside the repository.

No dashboard UI round trip, interactive PermissionRequest, PostToolUse success,
or cross-platform run was verified. This remains a throwaway spike, not a
production integration or merge-ready change.

The Claude adapter, dashboard approval endpoint, and production free-text reply
integration are separate implementation items; they were not enabled by this
Codex spike.
