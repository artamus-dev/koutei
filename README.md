# ticket-to-ship

Paste a ticket into Claude Code (or Codex) and get from implementation to a merged PR and a "ready to test in staging" ping, with Codex as an independent reviewer. A second command cuts a GitHub pre-release with a changelog.

Nothing here depends on GitHub Actions or a specific agent app. CI is Jenkins, read through the GitHub Checks it publishes. Everything else is `git`, `gh`, and small bash scripts that run on macOS's stock bash 3.2.

- [How it works](#how-it-works)
- [Setup (macOS)](#setup-macos)
- [Usage](#usage)
- [Jira tickets](#jira-tickets)
- [Dashboard](#dashboard)
- [Tests](#tests)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Troubleshooting](#troubleshooting)
- [Examples: features, bugfixes, spikes, investigations](docs/examples.md)

## How it works

```mermaid
flowchart TD
    T[Paste ticket] --> C{Classify}
    C -->|investigate| I[Read-only report:<br/>answer, evidence, follow-up tickets]
    C -->|spike| S[Throwaway branch] --> SP[Draft PR with findings] --> SL1[Slack: review findings]
    C -->|feature / bug| W[git worktree on new branch]
    W --> IM[Implement<br/>bug: failing test first]
    IM --> R[crossreview.sh<br/>OCR + CodeRabbit on host<br/>Codex reviews read-only]
    R -->|fix findings, max 3 rounds| IM
    R -->|pass| E[Evidence: screenshots/video<br/>skipped when not user-visible]
    E --> PR[Draft PR, body from pr skill]
    PR --> RD[Ready for review] --> SL2[Slack: review request]
    SL2 --> WP[wait-pr.sh --merge<br/>checks green + approved]
    WP -->|failed check / changes requested| IM
    WP -->|squash merge, delete branch| WS[wait-staging.sh<br/>Jenkins deploy check on merge SHA]
    WS --> N[Slack: ready to test in staging]
```

| Stage | What runs | Gate |
|---|---|---|
| Classify | `ticket` skill reads the ticket and picks feature, bug, spike or investigate | Asks one question only when the acceptance criteria are too vague to act on |
| Workspace | `git worktree add ../<repo>-<id> -b <branch> origin/<base>` | Your main checkout is never touched |
| Implement | The agent, with the `tdd` skill when available | Tests and typecheck pass locally |
| Cross-review | `crossreview.sh`: OCR picks files and rules, CodeRabbit reviews, then `codex exec -s read-only` verifies both and adds its own findings | Codex verdict `pass`. Any reviewer failure stops the run; it never falls back to a different reviewer |
| Evidence | `playwright-cli` (web) or `adb` (Android), fake data, saved in `<git-dir>/evidence/` | Skipped for backend-only changes |
| PR | `pr` skill template (Summary, Evidence, Merge Danger) plus ticket, media and review lines | Stays draft until media is attached |
| Review request | Slack connector posts to `#code-review` | Falls back to `notify.sh` |
| Merge | `wait-pr.sh --merge` polls `gh pr view` | Every check green, not draft, no conflict, current head commit approved, no changes requested, head unchanged since the checks were read |
| Staging | `wait-staging.sh` polls check runs on the merge commit | A check named like `staging` or `deploy` completes successfully |
| Pre-release | `prerelease` skill + `prerelease.sh` | No failed checks on the remote default branch head; you confirm before anything is created |

Why the review is split like that: Codex's read-only sandbox blocks the network calls and cache writes that OCR and CodeRabbit need. So the script runs those two on the host, writes their output to files, and Codex reads the files while reviewing the diff itself. Codex never edits code; the implementing agent fixes the findings.

## Setup (macOS)

1. Install the tools:

   ```sh
   brew install gh node git
   npm i -g @openai/codex @alibaba-group/open-code-review
   curl -fsSL https://cli.coderabbit.ai/install.sh | sh
   ```

2. Log in to each one:

   ```sh
   gh auth login
   codex login
   coderabbit auth login
   ```

3. Install the `pr` and `tdd` skills from [mattpocock/skills](https://github.com/mattpocock/skills) with your skills installer, and the `playwright-cli` skill if you need web evidence.

4. Clone this repo and link the skills:

   ```sh
   git clone <this repo> ~/projects/ticket-to-ship
   bash ~/projects/ticket-to-ship/install.sh
   ```

   It symlinks `ticket` and `prerelease` into `~/.claude/skills`, `~/.codex/skills` and `~/.agents/skills`, whichever exist, and lists any missing CLIs.

5. Connect Slack. In Claude Code, run `/mcp` and authorize the Slack connector, and invite it to `#code-review`. For headless runs or other agents, also create a Slack incoming webhook and export `SLACK_WEBHOOK_URL`.

6. Make Jenkins report to GitHub. Install the Jenkins *GitHub Checks* plugin so PR builds show up in `gh pr checks`. Then publish a dedicated check after the staging deploy, on the commit that was deployed:

   ```groovy
   stage('Deploy staging') {
     when { branch 'master' }
     steps {
       sh './deploy-staging.sh'
       publishChecks name: 'deploy-staging', title: 'Staging deploy',
                     summary: "Deployed ${env.GIT_COMMIT}", detailsURL: env.STAGING_URL
     }
     post {
       failure { publishChecks name: 'deploy-staging', conclusion: 'FAILURE', title: 'Staging deploy failed' }
     }
   }
   ```

   The name only has to match `STAGING_CHECK` (default regex `staging|deploy`).

7. GitHub repo settings: allow squash merging. Turning on "Automatically delete head branches" is optional; `wait-pr.sh` deletes the branch either way.

## Usage

### Start from a ticket

Paste the ticket into the agent. Adding `/ticket` first makes the skill load explicitly:

```text
/ticket
PAY-412 Show pending transfers on the dashboard
As a user I want to see transfers that haven't settled yet...
Acceptance criteria:
- Pending transfers appear above settled ones with a "Pending" chip
- Empty state when there are none
```

Or give just the Jira key or URL: `/ticket PAY-412`. The skill fetches the issue through `jira.mjs` (see [Jira tickets](#jira-tickets)). Force a work type with a prefix: `/ticket bug: ...`, `/ticket spike: ...`, `/ticket investigate: ...`. Without one, the skill infers it from the issue type, labels and wording.

The agent then runs the stages above and stops for you at these points:

- vague acceptance criteria (one question)
- a cross-review that still fails after 3 rounds, or a reviewer that could not run
- media to attach to the PR (`gh` cannot upload images; it gives you the file paths)
- approval on the PR (GitHub does not let you approve your own PR, so a teammate approves)
- a failed check or requested changes (it fixes them, re-reviews and resumes)

### Cut a pre-release

```text
/prerelease
```

It shows the next tag (for example `v0.12.0-rc.1`), the target commit and the release notes, then waits for your yes. Add `--bump minor` (or patch/major) in your message to override the inferred bump.

### Run pieces by hand

Every script also works from a terminal inside the repo:

```sh
S=~/projects/ticket-to-ship/skills/ticket/scripts
$S/crossreview.sh master                    # review the current branch against master
$S/wait-pr.sh 412 --merge                   # merge when green and approved
sha=$($S/wait-pr.sh 412 --merge | tail -1) && \
  url=$($S/wait-staging.sh "$sha") && \
  $S/notify.sh "Ready to test in staging: $url"
~/projects/ticket-to-ship/skills/prerelease/scripts/prerelease.sh        # dry run
```

## Jira tickets

`skills/ticket/scripts/jira.mjs` turns a Jira issue into the one shape the skill works from:

```sh
node skills/ticket/scripts/jira.mjs PAY-412
```

```json
{ "id": "PAY-412", "title": "Show pending transfers on the dashboard", "type": "feature",
  "url": "https://acme.atlassian.net/browse/PAY-412", "status": "To Do", "priority": "Medium",
  "labels": [], "description": "...", "acceptance": ["Pending transfers appear above ...", "..."],
  "source": "jira-mock" }
```

- `type` comes from labels first (`spike`, `investigation`), then the issue type (`Bug` -> bug, `Spike` -> spike, `Investigation`/`Research` -> investigate, anything else -> feature).
- `acceptance` is the list under an "Acceptance criteria" heading or paragraph in the description, in Atlassian Document Format or plain text.

Where the issue comes from is one switch, `JIRA_PROVIDER`:

| Provider | How | When |
|---|---|---|
| `mock` (default) | Reads `tests/fixtures/jira/issues.json` (or `$JIRA_FIXTURES`), which holds raw Jira REST v3 issues | Now, and in tests |
| `rest` | `GET $JIRA_BASE_URL/rest/api/3/issue/<KEY>` with `JIRA_EMAIL` + `JIRA_API_TOKEN` (an [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens)) | Going live from any agent or terminal |
| Atlassian MCP | The agent fetches the issue with the Atlassian MCP server's get-issue tool, then pipes the raw JSON into `jira.mjs --normalize` | When the Claude Atlassian connector is authorized (`/mcp`) |

To go live, set `JIRA_PROVIDER=rest` and the three variables. Nothing else changes: the mock fixtures use the real REST v3 response shape, so the same normalizer handles both. The MCP route is convenient inside Claude but only works in an agent session. The REST provider also works from a terminal, from cron, and in Codex, which is why it is the default live path.

With `JIRA_PROVIDER=rest`, `event.sh` also syncs workflow checkpoints to Jira using supported transitions resolved by destination status name:

| Event | Jira status |
|---|---|
| `classify wait` (queued before work) | To Do |
| `classify start`, `workspace start`, `implement start` | In Progress |
| `ask ok` (submitted for human review) | In Review |
| `staging ok` | Done |
| `done ok` with recorded `type=spike` or `type=investigate` | Done |

Include `type=` on the first event, as the ticket skill requires. A feature/bug `done ok` never substitutes for successful staging. Other events, including failed staging, do not transition Jira. The mock provider records events without changing Jira.

Repeated checkpoints check the live status before transitioning. Concurrent syncs sharing an events directory are serialized per ticket. Jira errors are printed to stderr with the ticket, checkpoint, and recovery advice; the local event is retained and `event.sh` still exits successfully. Retry the same event after fixing the error. Requests time out after 15 seconds; waiting for another sync times out after 60 seconds. If a process is killed while syncing, remove the named `.jira-lock` directory only after confirming no sync is running. Use a shared events directory for agents working on the same ticket.

## Dashboard

A local, read-only view of every ticket's stage, with what needs you first.

```sh
npm run dashboard          # node dashboard/server.mjs, then open http://127.0.0.1:4477
npm run demo               # same UI with clearly fake sample tickets; one ticket advances every 12 s
```

- **Needs you**: tickets waiting on you, longest-waiting first, each with the exact ask ("Attach 3 screenshots to PR #418", "Approval is stale").
- **Rail**: one column per stage, from Classify through Done. Each ticket slip shows its time at that stage, coloured green, then amber, then red as it ages, like a kitchen display. Slips slide to the next stage as events land. The `?` on each stage explains its gate.
- **List**: a sortable table with a progress strip per ticket.
- **Receipt**: click any slip (or open `#PAY-412`) for the full record: every stage with elapsed time and detail, cross-review findings, PR gate state, the staging link, and the raw event log.

How it gets its data: the skill and scripts append one JSON line per transition to `~/.ticket-to-ship/events/<ticket>.jsonl` (`TICKET_TO_SHIP_HOME` moves it). The server watches that folder and pushes updates over Server-Sent Events; nothing is polled from GitHub or Jira. Record an event by hand with:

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

Request events do not move the workflow or close its current stage. Pending requests appear in Needs you with their action text; each ticket is counted once even with multiple requests or an existing workflow `needs` reason. Resolving one ID leaves other reasons intact. Repeating a pending ID updates its action; use a new ID for each new request. Malformed request events are ignored. The dashboard remains read-only: the agent handles the answer or approval in its host and emits the resolution event. No answers, approval decisions, or secrets need to be stored in the event log.

The server binds to `127.0.0.1` only and serves a fixed list of files. Ticket text is rendered as text, never as HTML. To run it in Docker, set `HOST=0.0.0.0`, publish the port to localhost only (`-p 127.0.0.1:4477:4477`), and mount the events folder.

## Tests

```sh
npm test                   # node --test tests/
```

The end-to-end suite (38 tests, about 35 s) needs `bash`, `git`, `jq` and Node 20+, and makes no network calls. It drives the real scripts against a temporary git origin, a fake `gh` (`tests/fakes/gh.mjs`, scripted per test) and the Jira mock:

- **Jira**: tickets are fetched through the mock; a local fake Jira HTTP server covers checkpoint transitions, serial/concurrent repeats, failed staging, findings delivery, denied/missing transitions, and retry/config errors.
- **Feature ticket**: goes from Jira through a worktree, commit, PR, gated merge (a stale approval is refused until the current head is approved) and staging, and ends done in the dashboard model.
- **Merge gate**: refuses failed checks, conflicts, requested changes, drafts, stale approvals, missing checks and a head that moves before the merge.
- **Staging**: covers a failed deploy, a missing deploy check, and a custom `STAGING_CHECK`.
- **Spike and investigation**: both take their shorter paths.
- **Dashboard server**: serves events, pushes live updates, refuses path traversal, and serves demo data.
- **Pre-release**: version inference, dry run versus `--yes`, the red-check refusal, and nothing to release.
- **UI smoke** (when `playwright-cli` is installed): the page loads, shows the demo tickets and logs no console errors.
- **Plumbing**: `event.sh` fields and file naming, `notify.sh` with and without a webhook, and a guard that the fake `gh` saw no unsupported calls.

The Codex cross-review is not exercised; the suite records it as skipped. `KEEP_E2E=1 npm test` keeps the temporary repos for inspection.

## Configuration

All optional, set as environment variables (for example in `~/.zshrc`):

| Variable | Default | Used by | Purpose |
|---|---|---|---|
| `JIRA_PROVIDER` | `mock` | `jira.mjs` | `mock` or `rest` |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | unset | `jira.mjs` (rest) | Jira Cloud site and API token |
| `JIRA_FIXTURES` | `tests/fixtures/jira/issues.json` | `jira.mjs` (mock) | Alternative fixture file |
| `TICKET_TO_SHIP_HOME` | `~/.ticket-to-ship` | `event.sh`, dashboard | Where events are written and read |
| `TICKET` | unset | `crossreview.sh`, `wait-pr.sh`, `wait-staging.sh` | Ticket id to record dashboard events for |
| `PORT`, `HOST` | `4477`, `127.0.0.1` | dashboard server | Where the dashboard listens |
| `REVIEW_SLACK_CHANNEL` | `#code-review` | ticket skill | Where review requests and staging pings go. A `Review channel: #x` line in a repo's AGENTS.md overrides it per repo |
| `SLACK_WEBHOOK_URL` | unset | `notify.sh` | Slack incoming webhook for headless runs |
| `STAGING_CHECK` | `staging\|deploy` | `wait-staging.sh` | Case-insensitive regex for the Jenkins deploy check name |
| `CODEX_REVIEW_EFFORT` | `high` | `crossreview.sh` | Codex reasoning effort for reviews |
| `POLL_SECONDS` | `60` | both waiters | Poll interval |

## Scripts

| Script | Exit codes | Output |
|---|---|---|
| `crossreview.sh <base> [outdir]` | 0 pass, 1 fixes needed, 2 review incomplete | Codex JSON (`verdict`, `findings[]`, `notes`); artifacts in `<git-dir>/crossreview/` |
| `wait-pr.sh <pr> [--merge] [--no-approval] [--timeout MIN]` | 0 ready or merged, 1 needs work, 2 timeout | Merge commit SHA on the last line after merging. Logs `review=stale` while the only approval is on an older commit |
| `wait-staging.sh <sha> [--timeout MIN]` | 0 deployed, 1 failed, 2 timeout or no matching check | The deploy check's details URL (your Jenkins build) |
| `event.sh <ticket> <stage> <status> [detail] [key=value ...]` | 0 (never fails the caller) | Appends one dashboard event |
| `jira.mjs <KEY>` or `jira.mjs --normalize < raw.json` | 0 ok, 1 unknown issue or bad config | Normalized ticket JSON |
| `notify.sh "<msg>"` | 0 | Posts to the webhook, else a macOS notification, and echoes the message |
| `prerelease.sh [--yes] [--bump patch\|minor\|major]` | 0 ok, 1 refused | Plan and notes; creates the release only with `--yes` |

`wait-pr.sh` never treats "no checks reported yet" as green, and merges from outside the checkout so `gh` deletes only the remote branch and never switches your local branch.

## Troubleshooting

- **`crossreview.sh` exit 2, `codex.log` says usage limit.** Codex is out of quota. Wait for the reset; the workflow will not swap in another reviewer.
- **CodeRabbit reports 0 findings with "No fresh detailed file review".** It skipped an unchanged diff. The script then appends the stored findings from `coderabbit review findings`, so nothing is lost.
- **CodeRabbit says it couldn't recognize the Git remote.** Install the CodeRabbit GitHub app on the repo's org, or accept the free CLI allowance.
- **`wait-pr.sh` sits at `ci=pending` forever.** Jenkins isn't publishing checks for the PR head. Check the GitHub Checks plugin and the multibranch job.
- **`wait-staging.sh` exits 2 with `missing`.** No check run on the merge commit matches `STAGING_CHECK`. Run `gh api repos/<owner>/<repo>/commits/<sha>/check-runs --jq '.check_runs[].name'` to see the actual names.
- **`review=none` and you work alone.** Tell the agent the PR may merge on green CI alone; it passes `--no-approval`.
- **Tag builds.** A pre-release tag starts any Jenkins job that builds tags, and any remaining GitHub workflow that triggers on `v*` tags.
- **Known limits.** The waiters run only while the agent session or terminal stays open; unattended monitoring needs `nohup` or a launchd job. If Jenkins batches several merges into one staging build, the deploy check lands on the newest commit, so `wait-staging.sh` on an earlier merge SHA times out: pass the newer SHA.
