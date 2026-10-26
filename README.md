# koutei

Paste a ticket into Claude Code (or Codex) and get from implementation to a merged PR and a "ready to test in staging" ping, with Codex as an independent reviewer. A second command cuts a GitHub pre-release with a changelog.

The ticket workflow works with CI providers such as Jenkins through the GitHub Checks they publish. This repository uses GitHub Actions for its own tests and manual pre-releases. Everything else is `git`, `gh`, and small bash scripts that run on Linux and on macOS's stock bash 3.2.

It also works the other side of review: **review duty** watches for PRs you are asked to review, reviews them for you, and reports back in Slack. It approves only trivial, clean PRs.

![The koutei rail: paste a ticket, then classify, implement, cross-review, evidence, pull request, ask review, merge, staging](docs/images/how-it-works.png)

- [How it works](#how-it-works)
- [Setup (macOS, Linux)](#setup)
- [Usage](#usage)
- [Review duty](#review-duty)
- [Chat: Slack, Teams](#chat-slack-teams)
- [Conventions](#conventions)
- [GitHub Issues](#github-issues)
- [Dashboard](#dashboard)
- [Tests](#tests)
- [CI/CD](#cicd)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Troubleshooting](#troubleshooting)
- [Examples: features, bugfixes, spikes, investigations](docs/examples.md)

## How it works

```mermaid
flowchart TD
    T[Paste ticket] --> C{Classify}
    C -->|investigate| I[Read-only report:<br/>answer, evidence, follow-up tickets]
    C -->|spike| S[Local throwaway worktree] --> SP[Offline HTML or Markdown report] --> SD[Done and clean up]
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
| PR | `pr` skill, else the repo's own PR template, else the bundled [`pull_request_template.md`](skills/ticket/templates/pull_request_template.md); plus ticket, media and review lines | Stays draft until media is attached |
| Review request | The agent's chat connector (Slack in Claude or Codex, or Teams) posts to `#code-review` | Falls back to `chat.mjs`, then `notify.sh` ([Chat](#chat-slack-teams)) |
| Merge | `wait-pr.sh --merge` polls `gh pr view` | Every check green, not draft, no conflict, current head commit approved, no changes requested, head unchanged since the checks were read |
| Staging | `wait-staging.sh` polls check runs on the merge commit | A check named like `staging` or `deploy` completes successfully |
| Pre-release | `prerelease` skill + `prerelease.sh` | No failed checks on the remote default branch head; you confirm before anything is created |

Why the review is split like that: Codex's read-only sandbox blocks the network calls and cache writes that OCR and CodeRabbit need. So the script runs those two on the host, writes their output to files, and Codex reads the files while reviewing the diff itself. Codex never edits code; the implementing agent fixes the findings.

## Setup

Works on macOS and Linux (Windows through Git Bash).

1. Install the tools. On macOS:

   ```sh
   brew install gh node git jq
   ```

   On Linux, use your package manager for `git`, `jq`, Node.js 18+ and [`gh`](https://github.com/cli/cli/blob/trunk/docs/install_linux.md). For example on Debian or Ubuntu (older releases need GitHub's apt repository for `gh`, and NodeSource or `nvm` when the distro's Node.js is older than 18):

   ```sh
   sudo apt install git jq nodejs npm gh
   ```

   Then, on either system (on Linux, use `nvm` or set `npm config set prefix ~/.local` if global installs need root):

   ```sh
   npm i -g @openai/codex @anthropic-ai/claude-code @alibaba-group/open-code-review @playwright/cli
   curl -fsSL https://cli.coderabbit.ai/install.sh | sh
   ```

2. Log in to each one:

   ```sh
   gh auth login
   codex login
   claude auth login
   coderabbit auth login
   ```

3. Clone this repo and run setup:

   ```sh
   gh repo clone kryoware/koutei ~/projects/koutei
   bash ~/projects/koutei/install.sh
   ```

   Setup creates agent skill directories, links Koutei's `ticket`, `prerelease` and `review-duty`, and installs missing `pr`, `tdd`, `playwright-cli` and `impeccable` skills for both agents. It downloads complete skill folders from `mattpocock/skills`, `microsoft/playwright-cli` and `pbakaus/impeccable` using Git. Existing skills and links are preserved, including broken links (repair those manually using the reported path).

   Setup preserves existing agent configuration. `CLAUDE_CONFIG_DIR` and `CODEX_HOME` override agent homes. Issue access uses your existing `gh auth login` credentials.

4. Verify setup:

   ```sh
   SKIP_CODERABBIT=1 node ~/projects/koutei/scripts/doctor.mjs
   ```

5. Connect chat (see [Chat](#chat-slack-teams)). In Claude, authorize the Slack connector (`/mcp`, or claude.ai connector settings). In Codex, enable the Slack app under connectors. Invite it to `#code-review`. For headless runs (review duty, launchd or systemd), also create a Slack app with a bot token, or a Teams Workflows webhook.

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

Check your setup from a terminal with `node scripts/doctor.mjs` or `npm run doctor`.
Doctor reports each CLI, login, skill installation, Slack connector or webhook, with fixes for failures.
`/ticket` runs it before fetching or classifying work and stops on any required
failure. CodeRabbit and its login are required by default, matching standalone
`crossreview.sh`. Use `SKIP_CODERABBIT=1 npm run doctor` when skipping its review;
`/ticket` passes this flag while its CodeRabbit review is skipped.
Slack is optional because standalone commands cannot inspect agent-owned app
connectors. An undetected Slack connection prints a fix; verify it in your agent
or configure `SLACK_WEBHOOK_URL` before requesting review.

Doctor does not install tools, edit configuration, or log you in. It runs status
commands and MCP health handshakes (which can contact configured servers), never
ticket or chat writes. Claude Code must be installed for its `claude mcp get`
health check. Codex MCP checks support stdio and Streamable HTTP; HTTP servers
must have usable configured headers or a bearer-token environment variable.
For Codex-managed OAuth, doctor accepts the CLI's authenticated `o_auth` status;
this confirms saved authorization rather than a live server handshake. If tools
fail inside Codex, reauthorize with `codex mcp login <name>`.
Skills are checked in each agent's skills directory, with shared `~/.agents/skills`
also accepted for Codex. `CODEX_HOME` and `CLAUDE_CONFIG_DIR` are respected.
All four external skills, including `impeccable`, are required by doctor. UI tickets
invoke impeccable before interface work; non-UI tickets never invoke it.
Classification events and PR bodies record the UI decision and reason.

### Start from a ticket

![Start with one line: paste a ticket, the agent works the rail, you review and test](docs/images/paste-a-ticket.png)

Paste the ticket into the agent. Adding `/ticket` first makes the skill load explicitly:

```text
/ticket
PAY-412 Show pending transfers on the dashboard
As a user I want to see transfers that haven't settled yet...
Acceptance criteria:
- Pending transfers appear above settled ones with a "Pending" chip
- Empty state when there are none
```

Or give a GitHub issue number or URL: `/ticket 412`. Force a work type with `/ticket bug: ...`, `/ticket spike: ...` or `/ticket investigate: ...`; otherwise infer it from labels and wording.

Spikes deliver a standalone HTML report at `~/.koutei/reports/<ticket>.html` (or `.md` when requested), then mark Done and remove the local prototype worktree and branch. They never push or request a PR review. The report covers the question, answer, evidence, options and tradeoffs, recommendation, and follow-up tickets. Its link appears in the dashboard's Done stage and event log. `KOUTEI_HOME` moves both events and reports.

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
S=~/projects/koutei/skills/ticket/scripts
$S/crossreview.sh master                    # review the current branch against master
$S/wait-pr.sh 412 --merge                   # merge when green and approved
sha=$($S/wait-pr.sh 412 --merge | tail -1) && \
  url=$($S/wait-staging.sh "$sha") && \
  $S/notify.sh "Ready to test in staging: $url"
~/projects/koutei/skills/prerelease/scripts/prerelease.sh        # dry run
```

## Review duty

![Review duty: a GitHub review request or Slack mention leads to a read-only AI review, then auto-approve for trivial clean PRs or a comment that asks you](docs/images/review-duty.png)

`skills/review-duty/scripts/review-duty.mjs` covers the PRs other people ask you to review. Each pass:

1. Finds requests. On GitHub these are PRs with you as a requested reviewer. In Slack they are messages in the review channel that tag you and link a PR.
2. Reviews the PR head read-only with the same `crossreview.sh` (OCR + CodeRabbit + Codex, plus P3 "worth knowing" items). It never builds or runs the PR's code.
3. Posts **one GitHub review** that starts with a disclaimer:

   ```markdown
   > [!NOTE]
   > **AI-generated review.** Posted automatically on behalf of @you by an LLM (`gpt-6-luna`, with OpenCodeReview and CodeRabbit). It can be wrong.
   > This is not an approval. @you gives the final approval.
   ```

   The review also carries a findings table sorted P1 → P3, an inline comment on each diff line it flags, and the reasons it did not auto-approve. The model name comes from the actual Codex run.
4. **Replies in Slack**, in the request's thread. When the request came from GitHub, it replies in the channel thread that links the PR. The reply gives the PR's status, the findings by priority and either "Approved automatically" or "Final approval: please check with @you".

It **approves only when every condition below holds**:

- 50 lines or fewer, across 5 files or fewer.
- No sensitive paths, renames included: CI, Docker, build scripts, dependency manifests, lockfiles, migrations, agent and reviewer rule files, auth, payment and similar.
- All reviewers completed with zero P1/P2 findings.
- CI is green.
- The head is unchanged since the review. The approval is pinned to the reviewed commit.

The model's verdict is only one of these conditions. A PR that tricks the model into reporting nothing still has to be small, avoid sensitive paths (including `AGENTS.md`, `CLAUDE.md` and reviewer configs, which the reviewers read), and pass CI. If a later commit is not approvable, review duty dismisses its own earlier approval. Everything else gets a comment review and waits for you.

```sh
node skills/review-duty/scripts/review-duty.mjs --dry-run      # print what it would post
node skills/review-duty/scripts/review-duty.mjs --pr <url>     # one PR
```

Run it every 5 minutes with launchd (macOS) or a systemd user timer (Linux); both units and the Slack app scopes are in [`skills/review-duty/SKILL.md`](skills/review-duty/SKILL.md). Thresholds and paths are configurable (see [Configuration](#configuration)), and `AUTO_APPROVE=0` turns approvals off.

## Chat: Slack, Teams

Agents use a chat **connector tool** when they have one. Scripts use `chat.mjs`, so the provider is one environment variable:

| Route | Who uses it | Post | Reply in a thread / find a PR's thread |
|---|---|---|---|
| Slack connector in Claude (claude.ai connector or Slack MCP plugin) | Agent in a Claude session | yes | yes |
| Slack app in Codex (`apps` connectors) | Agent in a Codex session | yes | yes, if the app exposes search |
| `CHAT_PROVIDER=slack`: Slack Web API with `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID` | Scripts, launchd, systemd, any agent | yes | yes (`conversations.history` + `chat.postMessage`) |
| `CHAT_PROVIDER=slack-webhook`: `SLACK_WEBHOOK_URL` | Scripts | yes | no |
| `CHAT_PROVIDER=teams`: `TEAMS_WEBHOOK_URL` (Teams **Workflows** webhook, Adaptive Card) | Scripts | yes | no: threads need the Microsoft Graph API |
| `CHAT_PROVIDER=stdout` | An agent that will post the text with its own connector | prints | the agent does it |

Unset `CHAT_PROVIDER` picks the first one configured, in the order of the table. To swap Slack for Teams, set `CHAT_PROVIDER=teams` and `TEAMS_WEBHOOK_URL`. In Teams, create the webhook with the *Post to a channel when a webhook request is received* workflow; the old Office 365 connector webhooks are retired. Review-duty replies in Teams are new channel posts, not thread replies.

```sh
node skills/ticket/scripts/chat.mjs provider                       # which provider is active
node skills/ticket/scripts/chat.mjs notify "Ready to test in staging: PAY-412"
node skills/ticket/scripts/chat.mjs reply <pr-url> "Status update"    # threads on Slack
```

### Get a Slack bot token

Only needed for headless runs (review duty, launchd, systemd, scripts) and thread replies outside an agent session. Agent sessions can use their Slack connector instead.

1. Open <https://api.slack.com/apps>, **Create New App**, **From scratch**, pick the workspace.
2. **OAuth & Permissions**, **Bot Token Scopes**: add `chat:write` and `channels:history` (`groups:history` for a private channel).
3. **Install to Workspace**, then copy the **Bot User OAuth Token** (`xoxb-...`).
4. In the review channel run `/invite @your-app`.
5. Get the channel ID: channel name, **View channel details**, bottom of the **About** tab. It is also the last URL segment, e.g. `C0CBSSUEUHJ` in `.../archives/C0CBSSUEUHJ`.
6. Keep the token in the environment of whatever runs the scripts (shell profile, the launchd plist, or a mode-600 systemd `EnvironmentFile`), never in the repo or a file. Put the non-secret settings in `~/.koutei/.env` (`$KOUTEI_HOME/.env`; start from [`.env.example`](.env.example)). `chat.mjs` and review duty load it; real environment variables win:

```sh
# ~/.koutei/.env
SLACK_CHANNEL_ID=C0CBSSUEUHJ
SLACK_USER_ID=U0123ABCD
```

```sh
export SLACK_BOT_TOKEN=xoxb-...
node skills/ticket/scripts/chat.mjs provider   # prints: slack
```

`SLACK_USER_ID` is your member ID (profile, **...**, **Copy member ID**); review duty needs it.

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

To bring these conventions into another repository, run `koutei init` there (link the command once with `npm link` from this repo or `ln -s ~/projects/koutei/bin/koutei.mjs ~/.local/bin/koutei`, or call `node ~/projects/koutei/bin/koutei.mjs init`):

```sh
cd ~/projects/acme-app
koutei init --channel '#code-review'
```

It adds `.github/pull_request_template.md`, `scripts/check-conventions.mjs`, `.github/workflows/conventions.yml` (on `ubuntu-latest`), a sample `.koutei/settings.json`, an `AGENTS.md` with the review channel and conventions, and a `CLAUDE.md` that imports it with `@AGENTS.md`. Existing files are kept: an existing `AGENTS.md` gets the Conventions section appended once, and an existing `CLAUDE.md` gets the import line if it does not mention `AGENTS.md`. Rerunning is safe.

The review request goes to the channel named by `Review channel:` in `AGENTS.md` (here `C0CBSSUEUHJ`), through the agent's Slack connector first, then `chat.mjs`.

## GitHub Issues

Fetch an issue from the target repository with authenticated GitHub CLI:

```sh
node <kit>/skills/ticket/scripts/issue.mjs 412
node <kit>/skills/ticket/scripts/issue.mjs https://github.com/acme/app/issues/412
```

The helper returns `{id, title, type, url, status, labels, description, acceptance, source}`. IDs include the repository (`acme/app#412`) to distinguish issues across repositories. Labels `bug`, `spike`, `investigate` or `investigation` select the work type; other issues default to feature. Acceptance criteria are Markdown list items under an Acceptance criteria heading.

Dashboard events record workflow progress locally. After verified staging, delivery of a spike/investigation report, or a merge in a repo set to `Completion: merge`, run the helper with `--close`; it verifies the resulting closed state. Failed or skipped staging leaves feature/bug issues open unless the repo completes at merge. Use `Refs <issue-url>` in PR bodies to preserve this staging gate. See [issue completion](skills/ticket/SKILL.md#github-issue-completion) for resume and failure handling.


## Dashboard

A local view of every ticket's stage, with what needs you first, plus Clear and dated archives.

```sh
npm run dashboard          # node dashboard/server.mjs, then open http://127.0.0.1:4477
npm run demo               # same UI with clearly fake sample tickets; one ticket advances every 12 s
```

- **Needs you**: tickets waiting on you, longest-waiting first, each with the exact ask ("Attach 3 screenshots to PR #418", "Approval is stale").
- **Rail**: one column per stage, from Classify through Done. Each ticket slip shows its time at that stage, coloured green, then amber, then red as it ages, like a kitchen display. Slips slide to the next stage as events land. The `?` on each stage explains its gate.
- **List**: a sortable table with a progress strip and reported token usage per ticket. Unavailable usage differs from zero.
- **Cycle times and usage**: expand the section above the board for median and p90 stage durations across live tickets and archives. Active and skipped stages are excluded; sample counts are shown. Archives include token totals and reporting coverage.
- **Receipt**: click any slip (or open `#PAY-412`) for the full record: every stage with elapsed time and detail, cross-review findings, PR gate state, the staging link, and the raw event log.
- **Clear**: confirms how many tickets will be archived; Cancel changes nothing. Confirm moves current `.jsonl` event files into a dated directory under `~/.koutei/archives/` (or `$KOUTEI_HOME/archives/`) and empties the live board without reloading. New events, even for the same ticket ID, start fresh histories. Clear shares the workflow's per-ticket locks; if a ticket is syncing, nothing moves and you can retry after sync finishes. If a filesystem error interrupts Clear, completed moves remain available in Archives; inspect both views before retrying.
- **Archives**: browse each dated archive and open tickets in the same receipt, with stages, findings, PR, staging, event log and raw events. Archived details are read-only. In demo mode, Clear and archives affect memory only and reset when the demo server restarts.
- **Local write protection**: `POST /api/clear` requires a matching Origin and Host on the loopback server and rejects cross-site requests. No CORS access is enabled; static and archive paths remain constrained. The dashboard does not approve, merge or release tickets.
- **Bell**: switch on **Bell off → Bell on** in the top bar and a kitchen service bell rings for requests, failures and staging completion (at most once every 1.5 s, never on page load); enable **Bell for routine changes** to include other stage/status transitions. The sound is synthesized in the browser with Web Audio, so there is no audio file or license. Browsers only allow sound after a click, so the button plays one ding to confirm. The setting is remembered.

![Dashboard rail with the Needs you strip and a slip per ticket at each stage](docs/images/dashboard-rail.png)

![Receipt panel for PAY-398: every stage with elapsed time, and the stale-approval ask](docs/images/dashboard-receipt.png)

![List view with a progress strip per ticket](docs/images/dashboard-list.png)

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

## Tests

```sh
npm run lint               # syntax-check tracked JS/MJS and shell scripts
npm test                   # node --test tests/
```

The end-to-end suite needs `bash`, `git`, `jq` and Node 20+, and makes no network calls. It drives the real scripts against a temporary git origin, a fake `gh` (`tests/fakes/gh.mjs`, scripted per test) and local issue fixtures:

- **GitHub Issues**: normalization, work types, acceptance criteria, verified closure, repeated closure, invalid inputs and CLI failures.
- **Feature ticket**: goes from a GitHub issue through a worktree, commit, PR, gated merge (a stale approval is refused until the current head is approved) and staging, and ends done in the dashboard model.
- **Merge gate**: refuses failed checks, conflicts, requested changes, drafts, stale approvals, missing checks and a head that moves before the merge.
- **Staging**: covers a failed deploy, a missing deploy check, and a custom `STAGING_CHECK`.
- **Spike and investigation**: both take their shorter paths.
- **Dashboard server**: serves events, pushes live updates, refuses path traversal, and serves demo data.
- **Pre-release**: version inference, dry run versus `--yes`, the red-check refusal, and nothing to release.
- **UI smoke** (when `playwright-cli` is installed): the page loads, shows the demo tickets and logs no console errors.
- **Review duty**: an AI-labelled comment review with inline and out-of-diff findings and a reply in the right Slack thread. Also: auto-approval of a trivial clean PR pinned to the reviewed commit; no approval with P1/P2 findings, sensitive paths, failing CI, `AUTO_APPROVE=0` or a moved head; waiting for pending CI; giving up after reviewer failures; Slack mentions as requests; the 422 fallback; drafts, own PRs and `--dry-run`; renames out of sensitive paths; withdrawing an earlier approval; foreign Slack links; a corrupt state file. A local fake Slack/Teams server stands in for the chat APIs.
- **Plumbing**: `event.sh` fields and file naming, `notify.sh` through Slack and Teams webhooks with a desktop fallback, and a guard that the fake `gh` saw no unsupported calls.

The Codex cross-review is not exercised; the suite records it as skipped. `KEEP_E2E=1 npm test` keeps the temporary repos for inspection.

## CI/CD

The repository's GitHub Actions workflows use a self-hosted **Linux** runner with `bash`, `git`, `jq` and `gh` installed; `setup-node` selects Node 24. There are no npm dependencies to install or build artifacts to compile.

- **CI (`check`)** runs on pull requests and pushes to `main`: it verifies test prerequisites, runs `npm run lint` to check every tracked JavaScript and shell script for syntax errors, then runs `npm test`. Missing `jq` fails the job instead of silently skipping the end-to-end suite. The optional browser smoke test still requires `playwright-cli` and its browser on the runner.
- **Conventions (`conventions`)** validates commits, branch names, PR titles and bodies. Require both `check` and `conventions` in the branch rules for `main` to enforce these gates before merging.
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

All optional, set as environment variables (for example in `~/.zshrc` or `~/.bashrc`):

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
| `notify.sh "<msg>"` | 0 | Posts through `chat.mjs`, else a desktop notification (`osascript` on macOS, `notify-send` on Linux), and echoes the message |
| `chat.mjs notify|reply|provider` | 0 posted, 3 no provider, 1 error | Posts to Slack or Teams; `reply` threads under the Slack message that links the PR |
| `review-duty.mjs [--pr <url>] [--dry-run]` | 0 ok, 1 a PR failed this pass | One review-duty pass; logs to stderr, state in `~/.koutei/review-duty/` |
| `prerelease.sh [--yes] [--bump patch\|minor\|major]` | 0 ok, 1 refused | Plan and notes; creates the release only with `--yes` |
| `koutei init [dir] [--channel <#name\|ID>]` | 0 ok, 1 error, 2 usage | Adds the PR template, conventions check and workflow, agent notes and settings to a repository; prints `wrote`, `updated` or `skip` per file |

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
- **Background monitoring.** `node skills/ticket/scripts/waiters.mjs start <id> pr <pr-url> --merge` persists and detaches monitoring. `status` shows jobs; `resume` restarts pending jobs after reboot. See [launchd/systemd setup and recovery](skills/ticket/background.md). Staging accepts successful deploy checks on descendants, including batched deploys. Jenkins failures are re-requested once per head when permissions and Jenkins support it; other failures still need attention.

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

### Delivery planning

Ticket event data can record full acceptance snapshots, an optional token budget, and a target release. Criteria start pending; a pass requires explicit test/result or artifact evidence, never an issue checkbox or generic successful stage. Invalid optional metadata is diagnosed and ignored without stopping event recording. Live tickets can have a localStorage budget override keyed by repository, issue ID and creation time; it does not rewrite history or apply to archives. Budget alerts are based on recorded token usage and do not estimate unavailable usage.

Release groups use the recorded repository and release; untagged features and bugs appear under **Unassigned**, while spikes and investigations are excluded. Readiness requires recorded merge and staging success, proved criteria, and no current unresolved request, dependency or failure. Missing proof or a missing gate is shown as a blocker. Needs you ranks tickets by unique transitive downstream count, then oldest wait; cycles and self references do not count, and completion does not promise that every downstream ticket is immediately unblocked. Repeated failures group matching review findings or CI/stage failures across distinct recorded attempts; repeated polling within one attempt does not count again, and a failure clears only on explicit later pass or fresh review results. These summaries use event history only. The dashboard does not contact GitHub or perform remote operations.

### Dependencies, reverts and evidence

Put `Depends on #42` (or `owner/repo#42`, or a full issue URL) in an issue. The ticket workflow records blockers in Needs you and uses a single unambiguous same-repository dependency branch as the stack base. Dependencies must have merged PRs before review/merge proceeds; rebase and re-review against the final base afterward.

After staging failure, `/ticket revert <id>` creates a draft revert PR through `gh pr revert`, then follows the ordinary tests, review, CI and approval gates. Staging failure alone never authorizes a revert merge.

Opt in to evidence upload with `KOUTEI_EVIDENCE_UPLOAD=1 node skills/ticket/scripts/evidence.mjs <sanitized.png>`. Files are committed to the orphan `koutei-evidence` branch and Markdown links are printed. Public repositories also require `KOUTEI_PUBLIC_EVIDENCE=1`. Private links require repository access. Uploads remain in Git history; manual attachment remains the default.

Jenkins retries require Checks write permission and support for re-request webhooks ([GitHub API](https://docs.github.com/en/rest/checks/runs#rerequest-a-check-run)). Reverts use the installed [GitHub CLI command](https://cli.github.com/manual/gh_pr_revert).

### Recovery, alerts, search and timing

- **Resume:** live receipts offer Copy resume prompt and a selectable fallback. It includes the recorded worktree, branch, session, issue/PR, last completed step and next action. Older events without a worktree say it is unavailable.
- **Agent health:** `node skills/ticket/scripts/heartbeat.mjs <ticket> <agent-pid>` runs as a background helper with the original `TICKET_AGENT_SESSION_ID` or `CODEX_SESSION_ID`. It pulses every 30 seconds; after 90 seconds the receipt and slip say Heartbeat overdue. Process exit records Agent disconnected. Completion, session replacement or Clear stops the helper. Legacy tickets say Heartbeat unavailable. This measures process liveness, not productive work.
- **Alerts:** Bell and Desktop are independently opt-in. Requests (including independent answers/approvals), failures and staging completion alert by default; routine bell transitions have a separate checkbox. Desktop requires browser permission; clicking a notification opens the ticket. Initial history and unchanged reloads stay quiet.
- **Search:** open Archives to search current tickets and all dated histories together by ID, title, PR, branch or detail. The status, type and repo filters apply there too, including Blocked (human or external wait), Failed and Done. Duplicate ticket IDs retain separate dated receipts.
- **Where time goes:** each receipt summarizes implementation, cross-review, human/review wait, deployment and other recorded intervals. Retries and status changes count once; completed-step gaps are excluded. Archived timing freezes at archive time. These are elapsed workflow intervals, not billed hours or token usage.
