---
name: review-duty
description: Review pull requests on the user's behalf when they are asked to review (GitHub review request or a Slack message tagging them), post an AI-labelled GitHub review, and report back in the PR's Slack thread. Auto-approves only trivial PRs that pass a deterministic gate. Use when the user says "/review-duty", "review PRs assigned to me", "set up review duty", or pastes a PR they were asked to review.
---

`scripts/review-duty.mjs` does the work in one pass, so it runs the same from launchd, cron, a terminal or an agent. It needs `gh` (logged in as the user), `git`, `node` 18+, and the reviewers used by `../ticket/scripts/crossreview.sh` (`ocr`, `coderabbit`, `codex`). It imports `../ticket/scripts/chat.mjs`, so install both skills together.

## What one pass does

1. **Find requests.**
   - GitHub: `REVIEW_QUERY`, default `is:pr is:open archived:false user-review-requested:@me` (direct requests only; use `review-requested:@me` to include team requests).
   - Slack (`CHAT_PROVIDER=slack` and `SLACK_USER_ID` set): new messages in `SLACK_CHANNEL_ID` that tag `<@SLACK_USER_ID>` and link a PR on an allowed host (`REVIEW_HOSTS`, default `github.com`; optionally a `REVIEW_REPOS` regex). Each request is remembered until it is reviewed.
2. **Skip** closed PRs, drafts (until ready), the user's own PRs, and any head commit it has already handled. State lives in `~/.koutei/review-duty/state.json`.
3. **Review, read-only.** It checks out the PR head into a detached worktree under `~/.koutei/review-duty/`, runs `crossreview.sh <base>` with `CROSSREVIEW_P3=1`, and removes the worktree. It never builds, installs or runs PR code. A reviewer failure (exit 2) posts nothing. After 3 failed passes it gives up and sends a desktop notification.
4. **Decide.** Auto-approve needs every condition below. The LLM verdict is only one of them and is not injection-proof; the other checks are code that bound what a manipulated review could approve:
   - At most `TRIVIAL_MAX_LINES` (50) changed lines and `TRIVIAL_MAX_FILES` (5) files.
   - No path, old or new name of a rename, matching `SENSITIVE_PATHS`: CI, Docker, CODEOWNERS, Makefile, `scripts/`, shell scripts, `package.json`/`go.mod`, lockfiles, migrations, SQL/Terraform, keys, `AGENTS.md`/`CLAUDE.md`/reviewer configs (the reviewers read them from the PR), and auth/security/payment/billing code.
   - Every reviewer completed, verdict pass, and zero P1/P2 findings.
   - CI green on the reviewed commit. Pending CI waits up to `REVIEW_CI_WAIT_MIN` (120) minutes; no checks at all means no auto-approval.
   - The head is unchanged just before approving. The approval is pinned to the reviewed commit (`commit_id`).
   - `AUTO_APPROVE` is not `0`.
   Otherwise it posts a COMMENT review. It never requests changes. If it auto-approved an earlier commit and the new head fails the gate, it dismisses that approval (this needs permission to dismiss reviews; otherwise it logs that you must).
5. **Post on GitHub.**
   - One review: a `[!NOTE]` disclaimer naming the model (read from the Codex run log) and the user, a findings table sorted P1 → P3, and the gate's blockers.
   - Inline comments on diff lines. Findings outside the diff go in the review body; if GitHub rejects the inline comments, they all move into the body.
   - LLM text is scrubbed so it cannot @-mention anyone.
6. **Report in chat.**
   - Slack (`CHAT_PROVIDER=slack`): replies in the thread of the Slack request message. When the request came from GitHub, it replies in the newest channel message (last 14 days) that links the PR, or posts a new message if none does.
   - The reply carries the disclaimer, CI and findings status, the decision ("Approved automatically" or "Final approval: please check with <you>"), and the top findings by priority.
   - Teams and webhook providers can only post a new message.

## Run it

```sh
node <skill>/scripts/review-duty.mjs --dry-run           # one pass; print the reviews and replies instead of posting
node <skill>/scripts/review-duty.mjs                     # one pass, for real
node <skill>/scripts/review-duty.mjs --pr <url>          # just this PR
```

When the user asks you to run it in a session that has a Slack or Teams connector tool and no `CHAT_PROVIDER` token, run with `CHAT_PROVIDER=stdout`. Then post the printed reply yourself with the connector, in the thread for that PR (search the review channel for the PR URL). Keep the disclaimer text unchanged.

## Schedule it (macOS)

launchd runs one pass every 5 minutes; a lock skips overlapping passes. Put secrets in the plist's environment (file mode 600) or a wrapper script that reads the macOS Keychain. Never commit them.

```xml
<!-- ~/Library/LaunchAgents/dev.koutei.review-duty.plist -->
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>dev.koutei.review-duty</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/YOU/.agents/skills/review-duty/scripts/review-duty.mjs</string>
  </array>
  <key>StartInterval</key><integer>300</integer>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>CHAT_PROVIDER</key><string>slack</string>
    <key>SLACK_BOT_TOKEN</key><string>xoxb-...</string>
    <key>SLACK_CHANNEL_ID</key><string>C0123456789</string>
    <key>SLACK_USER_ID</key><string>U0123456789</string>
  </dict>
  <key>StandardErrorPath</key><string>/tmp/review-duty.log</string>
</dict></plist>
```

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.koutei.review-duty.plist
launchctl kickstart -k gui/$(id -u)/dev.koutei.review-duty   # run now
```

## Schedule it (Linux)

A systemd user timer runs one pass every 5 minutes. Keep secrets in an `EnvironmentFile` with mode 600 (`chmod 600 ~/.config/koutei/review-duty.env`), one `KEY=value` per line (`CHAT_PROVIDER`, `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID`, `SLACK_USER_ID`). Never commit it.

```ini
# ~/.config/systemd/user/koutei-review-duty.service
[Unit]
Description=koutei review duty pass

[Service]
Type=oneshot
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
EnvironmentFile=%h/.config/koutei/review-duty.env
ExecStart=/usr/bin/env node %h/.agents/skills/review-duty/scripts/review-duty.mjs
```

```ini
# ~/.config/systemd/user/koutei-review-duty.timer
[Unit]
Description=Run koutei review duty every 5 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now koutei-review-duty.timer
systemctl --user start koutei-review-duty.service   # run now
journalctl --user -u koutei-review-duty -f          # logs
loginctl enable-linger "$USER"                      # keep running while logged out
```

Add the directories holding `gh`, `git`, `ocr`, `coderabbit` and `codex` to `PATH` (for example `~/.nvm/versions/node/<version>/bin`); systemd does not load shell startup files. Use `crontab -e` with `*/5 * * * *` instead if systemd is unavailable.

The Slack app needs the bot scopes `channels:history` (or `groups:history` for a private channel) and `chat:write`, and must be invited to the channel. `gh` must be logged in for the user that runs the schedule (`gh auth status`).
