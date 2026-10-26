# Troubleshooting

- **`crossreview.sh` exit 2, `codex.log` says usage limit.** Codex is out of quota. Wait for the reset; the workflow will not swap in another reviewer.
- **CodeRabbit reports 0 findings with "No fresh detailed file review".** It skipped an unchanged diff. The script then appends the stored findings from `coderabbit review findings`, so nothing is lost.
- **CodeRabbit says it couldn't recognize the Git remote.** Install the CodeRabbit GitHub app on the repo's org, or accept the free CLI allowance.
- **`wait-pr.sh` sits at `ci=pending` forever.** Jenkins isn't publishing checks for the PR head. Check the GitHub Checks plugin and the multibranch job.
- **`wait-staging.sh` exits 2 with `missing`.** No check run on the merge commit matches `STAGING_CHECK`. Run `gh api repos/<owner>/<repo>/commits/<sha>/check-runs --jq '.check_runs[].name'` to see the actual names.
- **`review=none` and you work alone.** Set `requireApproval: false` in `.koutei/settings.json`, or tell the agent to waive approval once with `--no-approval`. Requested changes still block merging.
- **Tag builds.** A pre-release tag starts any Jenkins job that builds tags, and any remaining GitHub workflow that triggers on `v*` tags.
- **Review duty did nothing.** Run with `--dry-run` and read stderr. Common causes: the request was to a team (use `REVIEW_QUERY` with `review-requested:@me`), the PR is a draft, or the same head was already handled (see `~/.koutei/review-duty/state.json`).
- **Slack `not_in_channel` or `missing_scope`.** Invite the bot to the channel, and add `channels:history` (`groups:history` for private channels) and `chat:write`.
- **Background monitoring.** `node skills/ticket/scripts/waiters.mjs start <id> pr <pr-url> --merge` persists and detaches monitoring. `status` shows jobs; `resume` restarts pending jobs after reboot. See [launchd/systemd setup and recovery](../skills/ticket/background.md). Staging accepts successful deploy checks on descendants, including batched deploys. Jenkins failures are re-requested once per head when permissions and Jenkins support it; other failures still need attention.
