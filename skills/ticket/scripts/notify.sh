#!/usr/bin/env bash
# Headless fallback notifier for runs where the agent has no Slack tool.
# Usage: notify.sh "<message>"
# Posts to $SLACK_WEBHOOK_URL when set, otherwise shows a macOS notification, otherwise prints.
set -euo pipefail

msg=${1:?usage: notify.sh "<message>"}
if [ -n "${SLACK_WEBHOOK_URL:-}" ]; then
  node -e 'process.stdout.write(JSON.stringify({text: process.argv[1]}))' "$msg" \
    | curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$SLACK_WEBHOOK_URL" > /dev/null
elif command -v osascript > /dev/null; then
  osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "ticket-to-ship"' -e 'end run' "$msg"
fi
echo "$msg"
