#!/usr/bin/env bash
# Poll GitHub check runs on a commit until the staging deploy check (published by Jenkins) finishes.
# Usage: wait-staging.sh <commit-sha> [--timeout MINUTES]
# Env: STAGING_CHECK  case-insensitive regex for the deploy check name (default: staging|deploy)
# Exit: 0 deployed (prints the check's details URL), 1 deploy failed, 2 timeout or no matching check.
# With TICKET set, records staging events for the dashboard.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
ev() { [ -z "${TICKET:-}" ] || "$here/event.sh" "$TICKET" staging "$@"; }

sha=${1:?usage: wait-staging.sh <commit-sha> [--timeout MINUTES]}
timeout=60
[ "${2:-}" = --timeout ] && timeout=${3:?minutes}
re=${STAGING_CHECK:-staging|deploy}
interval=${POLL_SECONDS:-60}
repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
deadline=$(( $(date +%s) + timeout * 60 ))
ev wait "Waiting for a check matching /$re/i on ${sha:0:7}"

while :; do
  read -r status url <<< "$(gh api "repos/$repo/commits/$sha/check-runs?per_page=100" --jq '
    [ .check_runs[] | select(.name | test("'"$re"'"; "i")) ]
    | if length == 0 then "missing -"
      elif any(.[]; .status == "completed" and (.conclusion | test("failure|cancelled|timed_out|action_required"))) then "failed \(first(.[] | select(.status == "completed" and (.conclusion | test("failure|cancelled|timed_out|action_required")))).details_url)"
      elif all(.[]; .status == "completed") then "deployed \(.[0].details_url)"
      else "pending \(.[0].details_url)" end')"

  echo "$(date '+%H:%M:%S') staging=$status" >&2
  case $status in
    deployed) ev ok "Deployed to staging" "link=$url"; echo "$url"; exit 0 ;;
    failed) ev fail "Staging deploy failed" "link=$url"; echo "$url"; exit 1 ;;
  esac
  [ "$(date +%s)" -ge "$deadline" ] && {
    echo "Timed out after ${timeout}m (last: $status). No check matching /$re/i? Set STAGING_CHECK." >&2
    ev needs "No deploy check matching /$re/i after ${timeout}m (last: $status)"
    exit 2
  }
  sleep "$interval"
done
