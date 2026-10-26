# FAQ

## What do I need installed?

Install `gh`, `node`, `git`, `jq`, the Codex CLI, Claude Code, OpenCodeReview (`ocr`), `playwright-cli` and the CodeRabbit CLI, and log in to each. `npm run doctor` checks them all and prints a fix for each failure. See [Setup](setup.md).

## Does it work on Windows?

Yes, through Git Bash. `install.sh` links skills as directory junctions, and background waiters use Git Bash; set `KOUTEI_BASH` to override its path. On macOS the scripts run on the stock bash 3.2. See [Setup on Windows](setup.md#windows).

## Does it work on Linux?

Yes. The scripts use portable bash and Node, and CI runs the full suite on Linux. Install the tools with your package manager; notifications use `notify-send`, and systemd user timers replace launchd. See [Setup on Linux](setup.md#linux).

## Do I need both Claude Code and Codex?

Either one can implement the ticket. Cross-review always runs Codex read-only (`codex exec -s read-only`) as the independent reviewer, so the Codex CLI must be installed and logged in. See [How it works](how-it-works.md).

## Can I skip CodeRabbit?

Yes. Set `SKIP_CODERABBIT=1`. OCR and Codex still review, and doctor stops requiring CodeRabbit. See [Configuration](configuration.md).

## What happens when Codex hits its usage limit?

`crossreview.sh` exits with code 2 and the ticket waits in Needs you. The workflow never swaps in a different reviewer, so resume after the limit resets. See [Troubleshooting](troubleshooting.md).

## I work alone. How do I merge without an approval?

Set `"requireApproval": false` in `.koutei/settings.json`, and make sure it is also in the PR's base commit. For a one-off, tell the agent to waive approval (`wait-pr.sh --no-approval`). Checks must still be green, and requested changes still block. See [Configuration](configuration.md).

## What if my project has no staging environment?

Set `"completion": "merge"` in `.koutei/settings.json`, or set `COMPLETION=merge`. Feature and bug tickets then finish after a confirmed merge. See [Configuration](configuration.md).

## Does the dashboard contact GitHub or change anything?

No. It reads the event files in `~/.koutei/events/`, binds to `127.0.0.1`, and its only write is Clear, which moves event files into a dated archive. It never approves, merges or releases. See [Dashboard](dashboard.md).

## How can I try the dashboard without real tickets?

Run `npm run demo`. It serves the same UI with fake tickets, and one ticket advances every 12 seconds. Clear and archives stay in memory and reset when the demo server restarts. See [Dashboard](dashboard.md).

## Where does koutei keep its data?

In `~/.koutei`: events, archives, spike reports, review-duty state and an optional `.env`. Set `KOUTEI_HOME` to move it, and `install.sh` moves an older `~/.ticket-to-ship` home there. See [Configuration](configuration.md).

## Will review duty approve PRs for me?

It approves only trivial, clean PRs: 50 lines or fewer across 5 files or fewer, no sensitive paths, zero P1/P2 findings, green CI and an unchanged head. Every review is labelled as AI-generated, and `AUTO_APPROVE=0` turns approvals off. See [Review duty](review-duty.md).

## Can I use Microsoft Teams instead of Slack?

Yes. Set `CHAT_PROVIDER=teams` and a Teams Workflows `TEAMS_WEBHOOK_URL`. Teams posts are new channel messages, not thread replies. See [Chat](chat.md).

## Why does the PR stay in draft and ask me to attach media?

`gh` cannot upload images, so the agent gives you the screenshot paths to attach. To upload automatically instead, opt in with `KOUTEI_EVIDENCE_UPLOAD=1`, which commits images to an orphan `koutei-evidence` branch. See [Usage](usage.md#dependencies-reverts-and-evidence).

## Which CI systems work?

Any CI that publishes GitHub Checks works. Jenkins needs the GitHub Checks plugin and a check published after the staging deploy whose name matches `STAGING_CHECK` (default `staging|deploy`). See [Setup](setup.md).

## How do I resume background waiting after a reboot?

Run `node skills/ticket/scripts/waiters.mjs status` to list jobs, then use the `resume` subcommand to restart pending ones. See [Troubleshooting](troubleshooting.md).

## Are the token numbers my bill?

No. They are usage totals the agent reports for each ticket. "Unavailable" means none were reported, which is not the same as zero. Timing shows elapsed workflow intervals, not billed hours. See [Dashboard](dashboard.md#ticket-token-usage-and-reasoning).
