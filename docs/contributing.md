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

GitHub Actions uses Node 24 and `npm ci`. All jobs use self-hosted runners: Linux for the main checks and browser scenarios, Windows for Git Bash process checks. npm dependencies are development tools; the dashboard and ticket runtime remain dependency-free.

- **CI (`check`)** verifies test prerequisites, installs pinned dev tools, runs lint and Node tests. Missing `jq` fails the job instead of silently skipping end-to-end coverage. Local lint includes tracked and non-ignored untracked scripts, skips deleted paths, and checks undefined names and unnecessary escapes as well as JavaScript/shell syntax.
- **Windows (`windows`)** runs the real Git Bash process, waiter and doctor tests on `[self-hosted, Windows]`.
- **Browser (`browser`)** installs the pinned Chromium browser and runs the required browser scenarios on `[self-hosted, Linux, vultr]`; missing prerequisites fail the job. All test jobs use the same trusted-PR guard.
- **Conventions (`conventions`)** validates commits, branch names, PR titles and bodies. Require `check`, `windows`, `browser` and `conventions` in the branch rules for `main` to enforce the gates before merging.
- **Delivery (`prerelease`)** is manual: choose **Actions → ci → Run workflow**, select **main**, and choose `auto`, `patch`, `minor` or `major`. The workflow first runs CI, then reuses `prerelease.sh` to create a GitHub pre-release and generated notes for that tested commit. Dispatching another branch only runs checks. If `main` advances before the release script checks its head, the release fails; dispatch again to test the new head. Ordinary pushes and PRs never publish releases.

Actions are pinned to commit SHAs, test jobs have read-only repository permissions, and checkout credentials are removed before tests. Only the release job receives `contents: write`, using the automatic `GITHUB_TOKEN`; no personal token is needed. Superseded PR checks are cancelled; every push to `main` keeps its own run, and manual release runs are serialized. Fork PR code is excluded from self-hosted runners. These permission and pinning choices follow [GitHub's workflow security guidance](https://docs.github.com/en/actions/reference/security/secure-use).

For a local release tied to a previously tested commit, pass `--expected-sha <full-commit-SHA>` to `skills/prerelease/scripts/prerelease.sh` (dry run by default, `--yes` to publish). Without that option, the existing remote-default-branch behavior is unchanged. Releases made with `GITHUB_TOKEN` do not trigger further tag/release workflows; add any future delivery steps to this workflow explicitly.

The dashboard runs locally and this repository has no server deployment target. Jenkins staging checks described above belong to projects using the ticket workflow; they are not a deployment pipeline for Koutei itself.

### Self-hosted runner setup

Register runners through **Settings → Actions → Runners → New self-hosted runner**. Add the custom `vultr` label to the Linux runner and keep the default OS labels: `[self-hosted, Linux, vultr]` and `[self-hosted, Windows]`. A Windows job cannot run on the Linux machine; it queues until a matching Windows runner is online. Configure each runner as a service and ensure dependencies are visible to its service account (restart the service after PATH changes).

- **Linux:** install `bash`, `git`, `jq` and `gh`. The workflow selects Node 24 and runs `npm ci`. For browser checks, install Chromium's system libraries once from a checkout after `npm ci`:

  ```sh
  npm run playwright -- install-deps chromium
  ```

  This provisioning command needs root/sudo access. CI downloads the pinned browser as the runner service user, without installing system packages on each run. The runner needs outbound access to GitHub, npm and Playwright's browser downloads.
- **Windows:** install Git for Windows with Bash at `C:/Program Files/Git/bin/bash.exe`, and put Git on the runner service account's PATH. CI downloads a pinned, SHA-256-verified `jq` executable into its temporary directory and adds it to the job PATH. The workflow selects Node 24 and runs `npm ci`; it does not require Chocolatey or administrator privileges to install packages during CI.

The release job also needs `gh` on the Linux runner. One Linux runner can execute the check and browser jobs sequentially; additional runner services must use separate work directories.

## Documentation site

The docs are Markdown files in `docs/`. `docs/index.html` renders them as a site with [docsify](https://docsify.js.org); there is no build step and nothing to install. `docs/_sidebar.md` is the navigation.

Preview locally from the repo root:

```sh
npx -y serve docs          # then open the printed URL
```

Links to code (`../skills/...`) open on GitHub from the site and resolve in the repo on GitHub.

Screenshots come from `npm run demo` (fake data only) at 1440x900 and live in `docs/images/`.

Publishing is not set up. The repository is private; GitHub Pages on a private repository needs a paid plan and publishes the site publicly unless your plan supports private Pages.
