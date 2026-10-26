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
- **Setup and doctor**: `install.sh` links skills into fresh agent homes, preserves existing links and configuration on rerun, moves a legacy `~/.ticket-to-ship` home, and adds `.koutei/` to the global Git ignore once. Doctor reports healthy setups without changing them and fails, with a fix, for a missing CLI, a missing login or a missing skill.
- **Delivery planning**: acceptance snapshots need explicit proof for a pass and fresh proof after criteria change; token budgets validate; Needs you ranks by unique downstream tickets; repeated failures group distinct attempts and ignore polling.
- **Dashboard model**: stage statistics, usage rollups, Clear and archives (including cross-site refusal and in-memory demo archives), staging on descendant commits, Jenkins retries and dependency checks.
- **Conventions and lint**: commit, branch, PR title and body rules, and syntax checks of every tracked script.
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

## Documentation site

The docs are Markdown files in `docs/`. `docs/index.html` renders them as a site with [docsify](https://docsify.js.org); there is no build step and nothing to install. `docs/_sidebar.md` is the navigation.

Preview locally from the repo root:

```sh
npx -y serve docs          # then open the printed URL
```

Links to code (`../skills/...`) open on GitHub from the site and resolve in the repo on GitHub.

Screenshots come from `npm run demo` (fake data only) at 1440x900 and live in `docs/images/`.

Publishing is not set up. The repository is private; GitHub Pages on a private repository needs a paid plan and publishes the site publicly unless your plan supports private Pages.
