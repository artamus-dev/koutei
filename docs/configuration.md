# Configuration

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
| `PORT`, `HOST` | `4477`, `127.0.0.1` | dashboard server | Where the dashboard listens. `--port N` overrides `PORT` |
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
| `REVIEW_CMD` | `crossreview.sh` | review duty | Reviewer to run: a script path (run with bash) or a JSON argv array |
| `REVIEW_MODEL` | unset | review duty | Model name for the review disclaimer when the Codex log does not report one |
| `CROSSREVIEW_P3` | `0` | `crossreview.sh` | `1` also reports P3 items (review duty sets it) |
| `SKIP_CODERABBIT` | `0` | `crossreview.sh`, doctor | `1` skips the CodeRabbit review and doctor's CodeRabbit checks; OCR and Codex still run |
| `STAGING_CHECK` | `staging\|deploy` | `wait-staging.sh` | Case-insensitive regex for the Jenkins deploy check name |
| `CODEX_REVIEW_EFFORT` | `high` | `crossreview.sh` | Codex reasoning effort for reviews |
| `POLL_SECONDS` | `60` | both waiters | Poll interval |
| `KOUTEI_NO_BROWSER` | `0` | `wait-pr.sh` | Set to `1` to disable opening the ready PR in the default browser when running without `--merge`. Opening is best effort on macOS, Linux, and Windows Git Bash |
| `KOUTEI_BASH` | `C:/Program Files/Git/bin/bash.exe` on Windows, else `bash` | `waiters.mjs` | Bash used to run background waiters |
