# Usage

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
Doctor requires all four external skills, including `impeccable`, plus Koutei's own `ticket` and `prerelease` skills. UI tickets
invoke impeccable before interface work; non-UI tickets never invoke it.
Classification events and PR bodies record the UI decision and reason.

## Start from a ticket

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

## Cut a pre-release

```text
/prerelease
```

It shows the next tag (for example `v0.12.0-rc.1`), the target commit and the release notes, then waits for your yes. Add `--bump minor` (or patch/major) in your message to override the inferred bump.

## Run pieces by hand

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

## GitHub Issues

Fetch an issue from the target repository with authenticated GitHub CLI:

```sh
node <kit>/skills/ticket/scripts/issue.mjs 412
node <kit>/skills/ticket/scripts/issue.mjs https://github.com/acme/app/issues/412
```

The helper returns `{id, title, type, url, status, labels, description, acceptance, source}`. IDs include the repository (`acme/app#412`) to distinguish issues across repositories. Labels `bug`, `spike`, `investigate` or `investigation` select the work type; other issues default to feature. Acceptance criteria are Markdown list items under an Acceptance criteria heading.

Dashboard events record workflow progress locally. After verified staging, delivery of a spike/investigation report, or a merge in a repo set to `Completion: merge`, run the helper with `--close`; it verifies the resulting closed state. Failed or skipped staging leaves feature/bug issues open unless the repo completes at merge. Use `Refs <issue-url>` in PR bodies to preserve this staging gate. See [issue completion](../skills/ticket/SKILL.md#github-issue-completion) for resume and failure handling.

## Dependencies, reverts and evidence

Put `Depends on #42` (or `owner/repo#42`, or a full issue URL) in an issue. The ticket workflow records blockers in Needs you and uses a single unambiguous same-repository dependency branch as the stack base. Dependencies must have merged PRs before review/merge proceeds; rebase and re-review against the final base afterward.

After staging failure, `/ticket revert <id>` creates a draft revert PR through `gh pr revert`, then follows the ordinary tests, review, CI and approval gates. Staging failure alone never authorizes a revert merge.

Opt in to evidence upload with `KOUTEI_EVIDENCE_UPLOAD=1 node skills/ticket/scripts/evidence.mjs <sanitized.png>`. Files are committed to the orphan `koutei-evidence` branch and Markdown links are printed. Public repositories also require `KOUTEI_PUBLIC_EVIDENCE=1`. Private links require repository access. Uploads remain in Git history; manual attachment remains the default.

Jenkins retries require Checks write permission and support for re-request webhooks ([GitHub API](https://docs.github.com/en/rest/checks/runs#rerequest-a-check-run)). Reverts use the installed [GitHub CLI command](https://cli.github.com/manual/gh_pr_revert).
