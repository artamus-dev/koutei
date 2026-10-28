#!/usr/bin/env bash
# Headless fallback notifier for runs where the agent has no Slack/Teams connector tool.
# Usage: notify.sh "<message>"
# Posts through chat.mjs (CHAT_PROVIDER, or the first configured of Slack bot, Slack webhook, Teams webhook),
# otherwise shows a desktop notification (macOS osascript, Linux notify-send), otherwise only prints.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
msg=${1:?usage: notify.sh "<message>"}
rc=0
node "$here/chat.mjs" notify "$msg" || rc=$?
if [ "$rc" != 0 ] && command -v osascript > /dev/null; then
  osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "koutei"' -e 'end run' "$msg"
elif [ "$rc" != 0 ] && command -v notify-send > /dev/null; then
  notify-send koutei "$msg" || true # fails without a desktop session (SSH, CI)
fi
[ "${CHAT_PROVIDER:-}" = stdout ] || echo "$msg"
