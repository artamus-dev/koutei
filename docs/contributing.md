# Contributing


## Conventions

Rules for commits, branches and PRs are in the repo's `AGENTS.md`, which both Claude and Codex read. `scripts/check-conventions.mjs` enforces them, and `.github/workflows/conventions.yml` runs it on every PR (including title edits).

| Item | Rule | Example |
|---|---|---|
| Commit | `type(scope): subject`; no ticket in the scope | `fix(dashboard): clamp empty log` |
| Branch | `<type>/<slug>` | `feat/koutei-12-slack-channel` |
| PR title | commit style, no ticket | `feat(dashboard): add archive view` |
| PR body | `.github/pull_request_template.md`: filled Summary and a `Ticket:` line (`KO-14`, `owner/repo#14`, `#14` or a URL) | `Ticket: acme/app#14` |

Types: feat, fix, refactor, perf, docs, test, chore, ci, build, spike. Squash merge keeps the PR title and GitHub appends `(#PR)`; the ticket stays in the PR body. Check locally:

```sh
node scripts/check-conventions.mjs --title "feat(x): y" --branch feat/x --commits origin/main..HEAD
```

`--body-file <path>` also checks a PR body. In CI, the `PR_TITLE`, `PR_BRANCH` and `PR_BODY` environment variables stand in for the flags.

The review request goes to the channel named by `Review channel:` in `AGENTS.md` (here `C0CBSSUEUHJ`), through the agent's Slack connector first, then `chat.mjs`.

## Tests

```sh
npm ci                     # pinned development tools; use Node 24
npm run lint               # syntax + undefined-name/escape checks, including untracked scripts
npm test                   # Node tests, at most four test files concurrently
npm run playwright -- install chromium
npm run test:browser       # required browser scenarios; missing Chromium fails
```

Development checks use Node 24 with pinned ESLint and Playwright dev dependencies. The end-to-end suite also needs `bash`, `git` and `jq`, and makes no network calls. It drives the real scripts against a temporary git origin, a fake `gh` (`tests/fakes/gh.mjs`, scripted per test) and local issue fixtures:

- **GitHub Issues**: normalization, work types, acceptance criteria, verified closure, repeated closure, invalid inputs and CLI failures.
- **Feature ticket**: goes from a GitHub issue through a worktree, commit, PR, gated merge (a stale approval is refused until the current head is approved) and staging, and ends done in the dashboard model.
- **Merge gate**: refuses failed checks, conflicts, requested changes, drafts, stale approvals, missing checks and a head that moves before the merge.
- **Staging**: covers a failed deploy, a missing deploy check, and a custom `STAGING_CHECK`.
- **Spike and investigation**: both take their shorter paths.
- **Dashboard server**: serves events, pushes live updates, refuses path traversal, and serves demo data.
- **Pre-release**: version inference, dry run versus `--yes`, the red-check refusal, and nothing to release.
- **UI smoke** (when local Chromium is installed): the page loads, shows the demo tickets and logs no console errors. `npm run test:browser` runs archive, delivery, features, notifications and sidebar/session scenarios and fails when the package or browser is missing. `npm run playwright -- <args>` is the repository launcher; it needs no global CLI and never downloads a package implicitly.
- **Review duty**: an AI-labelled comment review with inline and out-of-diff findings and a reply in the right Slack thread. Also: auto-approval of a trivial clean PR pinned to the reviewed commit; no approval with P1/P2 findings, sensitive paths, failing CI, `AUTO_APPROVE=0` or a moved head; waiting for pending CI; giving up after reviewer failures; Slack mentions as requests; the 422 fallback; drafts, own PRs and `--dry-run`; renames out of sensitive paths; withdrawing an earlier approval; foreign Slack links; a corrupt state file. A local fake Slack/Teams server stands in for the chat APIs.
- **Setup and doctor**: `install.sh` links skills into fresh agent homes, preserves existing links and configuration on rerun, moves a legacy `~/.ticket-to-ship` home, and adds `.koutei/` to the global Git ignore once. Doctor reports healthy setups without changing them and fails, with a fix, for a missing CLI, a missing login or a missing skill.
- **Delivery planning**: acceptance snapshots need explicit proof for a pass and fresh proof after criteria change; token budgets validate; Needs you ranks by unique downstream tickets; repeated failures group distinct attempts and ignore polling.
- **Dashboard model**: stage statistics, usage rollups, Clear and archives (including cross-site refusal and in-memory demo archives), staging on descendant commits, Jenkins retries and dependency checks.
- **Conventions and lint**: commit, branch, PR title and body rules, and syntax, undefined-name and escape checks of tracked and non-ignored untracked scripts.
- **Plumbing**: `event.sh` fields and file naming, `notify.sh` through Slack and Teams webhooks with a desktop fallback, and a guard that the fake `gh` saw no unsupported calls.

The Codex cross-review is not exercised; the suite records it as skipped. `KEEP_E2E=1 npm test` keeps the temporary repos for inspection.

## CI/CD

Agent tooling is installed separately with `npm run install:agent-tools`. [Task receipts](agent-task.md) preserve partial edits and explicit handoff paths after delegated failures and cache provider/model quota failures for the root session. [CodeRabbit status](review-status.md) keeps authentication and stream completion distinct, with provisional findings separated from completed results. These tools and their logs stay in the local agent environment or Git metadata.

GitHub Actions uses Node 24 and `npm ci`. The main checks use a self-hosted Linux runner with `bash`, `git`, `jq` and `gh`; Windows process checks and browser checks use hosted runners. npm dependencies are development tools; the dashboard and ticket runtime remain dependency-free.

- **CI (`check`)** verifies test prerequisites, installs pinned dev tools, runs lint and Node tests. Missing `jq` fails the job instead of silently skipping end-to-end coverage. Local lint includes tracked and non-ignored untracked scripts, skips deleted paths, and checks undefined names and unnecessary escapes as well as JavaScript/shell syntax.
- **Windows (`windows`)** runs the real Git Bash process, waiter and doctor tests on `windows-latest`.
- **Browser (`browser`)** installs Chromium with its system dependencies and runs the required browser scenarios on `ubuntu-24.04`; missing prerequisites fail the job. This job uses the trusted-PR guard used by the main checks.
- **Conventions (`conventions`)** validates commits, branch names, PR titles and bodies. Require `check`, `windows`, `browser` and `conventions` in the branch rules for `main` to enforce the gates before merging.
- **Delivery (`prerelease`)** is manual: choose **Actions → ci → Run workflow**, select **main**, and choose `auto`, `patch`, `minor` or `major`. The workflow first runs CI, then reuses `prerelease.sh` to create a GitHub pre-release and generated notes for that tested commit. Dispatching another branch only runs checks. If `main` advances before the release script checks its head, the release fails; dispatch again to test the new head. Ordinary pushes and PRs never publish releases.

Actions are pinned to commit SHAs, test jobs have read-only repository permissions, and checkout credentials are removed before tests. Only the release job receives `contents: write`, using the automatic `GITHUB_TOKEN`; no personal token is needed. Superseded PR checks are cancelled; every push to `main` keeps its own run, and manual release runs are serialized. Fork PR code is excluded from self-hosted runners. These permission and pinning choices follow [GitHub's workflow security guidance](https://docs.github.com/en/actions/reference/security/secure-use).

For a local release tied to a previously tested commit, pass `--expected-sha <full-commit-SHA>` to `skills/prerelease/scripts/prerelease.sh` (dry run by default, `--yes` to publish). Without that option, the existing remote-default-branch behavior is unchanged. Releases made with `GITHUB_TOKEN` do not trigger further tag/release workflows; add any future delivery steps to this workflow explicitly.

The dashboard runs locally and this repository has no server deployment target. Jenkins staging checks described above belong to projects using the ticket workflow; they are not a deployment pipeline for Koutei itself.

## Configuration

Commit repository workflow policy in `.koutei/settings.json` at the Git root. For a solo repository that finishes at merge:

```json
{
  "completion": "merge",
  "requireApproval": false
}
```

The installer globally ignores `.koutei/`; use `git add -f .koutei/settings.json` to commit this policy file. Approval waivers take effect only when `requireApproval: false` is present in both the checkout and the PR's base commit. A PR that introduces the setting still needs approval or the user's explicit one-off waiver. The waiter fetches the base commit from `origin` if it is not available locally and stops if that fails.

`completion` accepts `staging` (default) or `merge`. `requireApproval` defaults to `true`; set it to `false` to merge without an approving review. Checks must still be green and nonempty, the PR must be ready and conflict-free, and requested changes still block it. Merges remain pinned to the checked head. The dashboard shows **Approval not required**, including when an older head was approved.

Missing settings keep the defaults. Invalid JSON or invalid values stop the waiter before any merge. `COMPLETION` overrides the completion setting; the old `Completion:` line in `AGENTS.md` remains a fallback when the JSON completion setting is absent. A user's explicit one-off waiver still uses `wait-pr.sh --no-approval` and does not change repository policy.

All optional, set as environment variables (for example in `~/.zshrc`):

| Variable | Default | Used by | Purpose |
|---|---|---|---|
| `KOUTEI_HOME` | `~/.koutei` | `event.sh`, dashboard | Where events are written and read |
| `TICKET` | unset | `crossreview.sh`, `wait-pr.sh`, `wait-staging.sh` | Ticket id to record dashboard events for |
| `COMPLETION` | unset | `completion.sh`, `wait-pr.sh` | `staging` (default) or `merge`. Overrides `.koutei/settings.json`, then legacy `Completion:` in AGENTS.md. `merge` finishes feature and bug tickets after a confirmed merge, with no staging gate |
| `PORT`, `HOST` | `4477`, `127.0.0.1` | dashboard server | Where the dashboard listens |
| `REVIEW_SLACK_CHANNEL` | `#code-review` | ticket skill | Where review requests and staging pings go. A `Review channel: #x` (or a channel ID like `C0CBSSUEUHJ`) line in a repo's AGENTS.md overrides it per repo |
| `CHAT_PROVIDER` | first configured | `chat.mjs`, `notify.sh`, review duty | `slack`, `slack-webhook`, `teams`, `stdout` or `none` |
| `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID` | unset | `chat.mjs` (slack) | Bot token (`channels:history`, `chat:write`) and the review channel's ID |
| `SLACK_USER_ID` | unset | review duty | Your Slack member ID; messages tagging it become review requests |
| `SLACK_WEBHOOK_URL` | unset | `chat.mjs` (slack-webhook) | Slack incoming webhook |
| `TEAMS_WEBHOOK_URL` | unset | `chat.mjs` (teams) | Teams Workflows webhook URL |
| `REVIEW_QUERY` | `is:pr is:open archived:false user-review-requested:@me` | review duty | GitHub search for PRs to review |
| `AUTO_APPROVE` | `1` | review duty | `0` never approves |
| `TRIVIAL_MAX_LINES`, `TRIVIAL_MAX_FILES` | `50`, `5` | review duty | Size limits for auto-approval |
| `SENSITIVE_PATHS` | CI, Docker, scripts, manifests, lockfiles, migrations, agent rules, auth, payments... | review duty | Regex of paths that are never auto-approved |
| `REVIEW_HOSTS`, `REVIEW_REPOS` | `github.com`, any | review duty | Hosts (comma list) and repo regex that Slack mentions may point at |
| `REVIEW_CI_WAIT_MIN` | `120` | review duty | How long a trivial PR waits for pending CI before it gets a comment |
| `CROSSREVIEW_P3` | `0` | `crossreview.sh` | `1` also reports P3 items (review duty sets it) |
| `STAGING_CHECK` | `staging\|deploy` | `wait-staging.sh` | Case-insensitive regex for the Jenkins deploy check name |
| `CODEX_REVIEW_EFFORT` | `high` | `crossreview.sh` | Codex reasoning effort for reviews |
| `POLL_SECONDS` | `60` | both waiters | Poll interval |
| `KOUTEI_NO_BROWSER` | `0` | `wait-pr.sh` | Set to `1` to disable opening the ready PR in the default browser when running without `--merge`. Opening is best effort on macOS, Linux, and Windows Git Bash |

## Scripts

| Script | Exit codes | Output |
|---|---|---|
| `crossreview.sh <base> [outdir]` | 0 pass, 1 fixes needed, 2 review incomplete | Codex JSON (`verdict`, `findings[]`, `notes`); artifacts in `<git-dir>/crossreview/` |
| `wait-pr.sh <pr> [--merge] [--no-approval] [--timeout MIN]` | 0 ready or merged, 1 needs work, 2 timeout | Merge commit SHA on the last line after merging. Logs `review=stale` while the only approval is on an older commit |
| `wait-staging.sh <sha> [--timeout MIN]` | 0 deployed, 1 failed, 2 timeout or no matching check | The deploy check's details URL (your Jenkins build) |
| `event.sh <ticket> <stage> <status> [detail] [key=value ...]` | 0 (never fails the caller) | Appends one dashboard event |
| `report.mjs <ticket> [--markdown] < findings.json` | 0 written, 1 invalid input or write failed | Absolute report path and dashboard-relative link as JSON; six text fields described in the ticket skill |
| `notify.sh "<msg>"` | 0 | Posts through `chat.mjs`, else a macOS notification, and echoes the message |
| `chat.mjs notify|reply|provider` | 0 posted, 3 no provider, 1 error | Posts to Slack or Teams; `reply` threads under the Slack message that links the PR |
| `review-duty.mjs [--pr <url>] [--dry-run]` | 0 ok, 1 a PR failed this pass | One review-duty pass; logs to stderr, state in `~/.koutei/review-duty/` |
| `prerelease.sh [--yes] [--bump patch\|minor\|major]` | 0 ok, 1 refused | Plan and notes; creates the release only with `--yes` |

`wait-pr.sh` never treats "no checks reported yet" as green, and merges from outside the checkout so `gh` deletes only the remote branch and never switches your local branch.

## Troubleshooting

- **`crossreview.sh` exit 2, `codex.log` says usage limit.** Codex is out of quota. Wait for the reset; the workflow will not swap in another reviewer.
- **CodeRabbit reports 0 findings with "No fresh detailed file review".** It skipped an unchanged diff. The script then appends the stored findings from `coderabbit review findings`, so nothing is lost.
- **CodeRabbit says it couldn't recognize the Git remote.** Install the CodeRabbit GitHub app on the repo's org, or accept the free CLI allowance.
- **`wait-pr.sh` sits at `ci=pending` forever.** Jenkins isn't publishing checks for the PR head. Check the GitHub Checks plugin and the multibranch job.
- **`wait-staging.sh` exits 2 with `missing`.** No check run on the merge commit matches `STAGING_CHECK`. Run `gh api repos/<owner>/<repo>/commits/<sha>/check-runs --jq '.check_runs[].name'` to see the actual names.
- **`review=none` and you work alone.** Set `requireApproval: false` in `.koutei/settings.json`, or tell the agent to waive approval once with `--no-approval`. Requested changes still block merging.
- **Tag builds.** A pre-release tag starts any Jenkins job that builds tags, and any remaining GitHub workflow that triggers on `v*` tags.
- **Review duty did nothing.** Run with `--dry-run` and read stderr. Common causes: the request was to a team (use `REVIEW_QUERY` with `review-requested:@me`), the PR is a draft, or the same head was already handled (see `~/.koutei/review-duty/state.json`).
- **Slack `not_in_channel` or `missing_scope`.** Invite the bot to the channel, and add `channels:history` (`groups:history` for private channels) and `chat:write`.
- **Background monitoring.** `node skills/ticket/scripts/waiters.mjs start <id> pr <pr-url> --merge` persists and detaches monitoring. `status` shows jobs; `resume` restarts pending jobs after reboot. See [launchd setup and recovery](skills/ticket/background.md). Staging accepts successful deploy checks on descendants, including batched deploys. Jenkins failures are re-requested once per head when permissions and Jenkins support it; other failures still need attention.

### Ticket token usage and reasoning

Ticket details show the active session's reasoning level and reported token totals across ticket sessions. `event.sh` accepts `TICKET_AGENT_REASONING` and `TICKET_AGENT_USAGE` alongside the existing model, harness and original session ID metadata. Claude Code effort falls back to `CLAUDE_EFFORT`, then `CLAUDE_CODE_EFFORT_LEVEL`. Usage must be a cumulative snapshot scoped to this ticket in that session, rather than all work previously done in the conversation:

```sh
# Codex
export TICKET_AGENT_HARNESS=Codex TICKET_AGENT_REASONING=high
export TICKET_AGENT_USAGE='{"input_tokens":1000,"cached_input_tokens":400,"output_tokens":200}'
# Claude Code: also export TICKET_AGENT_SESSION_ID from the original runtime ID
export TICKET_AGENT_HARNESS="Claude Code"
export TICKET_AGENT_USAGE='{"input_tokens":100,"cache_read_input_tokens":400,"cache_creation_input_tokens":500,"output_tokens":200}'
```

Both examples produce 1,200 total tokens. Cached reads and cache writes are included in displayed input, never added twice. Refresh the snapshot before recording an event. Repeated snapshots replace the current session's counts; resumed sessions add their own counts. Unknown usage displays Unavailable. Runtime usage must be supplied by the agent or host; the dashboard does not scan private transcripts or infer reasoning settings from the model name. See [Codex JSON output](https://developers.openai.com/codex/noninteractive) and [Claude programmatic output](https://code.claude.com/docs/en/headless).

#

## Documentation site

The docs are Markdown files in `docs/`. `docs/index.html` renders them as a site with [docsify](https://docsify.js.org); there is no build step and nothing to install. `docs/_sidebar.md` is the navigation.

Preview locally from the repo root:

```sh
npx -y serve docs          # then open the printed URL
```

Links to code (`../skills/...`) open on GitHub from the site and resolve in the repo on GitHub.

Screenshots come from `npm run demo` (fake data only) at 1440x900 and live in `docs/images/`.

Publishing is not set up. The repository is private; GitHub Pages on a private repository needs a paid plan and publishes the site publicly unless your plan supports private Pages.
