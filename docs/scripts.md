# Scripts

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
