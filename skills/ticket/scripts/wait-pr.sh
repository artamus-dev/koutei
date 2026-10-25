#!/usr/bin/env bash
# Poll a PR until CI checks (Jenkins via GitHub Checks) are green and a reviewer approved; optionally squash-merge.
# Usage: wait-pr.sh <pr-number|url> [--merge] [--no-approval] [--timeout MINUTES]
# Exit: 0 ready (or merged with --merge), 1 needs work (failed check, changes requested, conflict, closed), 2 timeout.
# Prints the merge commit SHA on the last line after a merge. With TICKET set, records merge events for the dashboard.
set -euo pipefail

open_pr() {
  [ "${KOUTEI_NO_BROWSER:-0}" != 1 ] || return 0
  case $(uname -s) in
    Darwin) open "$url" ;;
    Linux) xdg-open "$url" ;;
    MINGW*|MSYS*|CYGWIN*) MSYS2_ARG_CONV_EXCL='*' cmd.exe /c start "" "$url" ;;
    *) return 1 ;;
  esac >/dev/null 2>&1
}

here=$(cd "$(dirname "$0")" && pwd)
last=
ev() { # status detail: records only when the state changes
  [ -n "${TICKET:-}" ] && [ "$1 $2" != "$last" ] || return 0
  last="$1 $2"
  "$here/event.sh" "$TICKET" merge "$1" "$2" "pr=$url"     "data={\"ci\":\"${ci:-}\",\"review\":\"${review:-}\",\"mergeable\":\"${mergeable:-}\",\"draft\":\"${draft:-}\"${3:-}}"
}

merged() {
  ev ok "$1"
  if [ -n "${TICKET:-}" ]; then
    if [ "$("$here/completion.sh")" = merge ]; then
      "$here/event.sh" "$TICKET" done ok "Merged ${sha:0:7}; ticket complete at merge" "pr=$url" completion=merge
    else
      "$here/event.sh" "$TICKET" staging needs "detail=Start staging verification: TICKET=$TICKET bash '$here/wait-staging.sh' $sha" "pr=$url"
    fi
  fi
  echo "$sha"
}

pr=${1:?usage: wait-pr.sh <pr> [--merge] [--no-approval] [--timeout MINUTES]}
shift
merge=0 approval=1 timeout=120 interval=${POLL_SECONDS:-60}
required=$(node "$here/settings.mjs" requireApproval)
while [ $# -gt 0 ]; do
  case $1 in
    --merge) merge=1 ;;
    --no-approval) approval=0 ;;
    --timeout) timeout=$2; shift ;;
    *) echo "unknown option: $1" >&2; exit 64 ;;
  esac
  shift
done

# A PR cannot introduce its own approval waiver; it must already exist on the base.
if [ "$approval" = 1 ] && [ "$required" = false ]; then
  base=$(gh pr view "$pr" --json baseRefOid --jq .baseRefOid)
  git cat-file -e "$base^{commit}" 2>/dev/null || git fetch --quiet origin "$base"
  required=$(node "$here/settings.mjs" requireApproval "$base")
  [ "$required" != false ] || approval=0
fi

url=$(gh pr view "$pr" --json url --jq .url)
path=${url#https://*/}
repo=${path%/pull/*}
deadline=$(( $(date +%s) + timeout * 60 ))

while :; do
  # An empty rollup means CI has not reported yet: never treat it as green.
  IFS=$'\x1f' read -r state draft ci mergeable head failure_fields <<< "$(gh pr view "$url" \
    --json state,isDraft,statusCheckRollup,mergeable,headRefOid --jq '
    (.statusCheckRollup | [ .[] | select((.conclusion // .state // "") | test("FAILURE|ERROR|CANCELLED|TIMED_OUT|ACTION_REQUIRED|STARTUP_FAILURE"))
      | [(.name // .context // ""), (.conclusion // .state // "")] ] | sort) as $failed
    | [ .state, (.isDraft | tostring),
      ( .statusCheckRollup
        | if length == 0 then "pending"
          elif any(.[]; (.conclusion // .state // "") | test("FAILURE|ERROR|CANCELLED|TIMED_OUT|ACTION_REQUIRED|STARTUP_FAILURE")) then "failed"
          elif any(.[]; (.conclusion // .state // "") | test("^SUCCESS$")) and all(.[]; (.conclusion // .state // "") | test("^(SUCCESS|NEUTRAL|SKIPPED)$")) then "green"
          else "pending" end ),
      .mergeable, .headRefOid,
      (if ($failed | length) > 0 then
        {fingerprint: ($failed | tojson), summary: ("Failed checks: " + ($failed | map(.[0] | if . == "" then "Unknown check" else . end) | unique | join(", "))), head: .headRefOid}
        | tojson | "," + .[1:-1]
      else "" end) ] | join("\u001f")')"

  # Without branch protection GitHub keeps approvals after new pushes, so only an approval of the current head counts.
  review=$(gh api --paginate --slurp "repos/$repo/pulls/${path##*/}/reviews?per_page=100" --jq '
    [ .[][] | select(.state == "APPROVED" or .state == "CHANGES_REQUESTED" or .state == "DISMISSED") ]
    | group_by(.user.login) | map(max_by(.submitted_at))
    | if any(.[]; .state == "CHANGES_REQUESTED") then "changes"
      elif any(.[]; .state == "APPROVED" and .commit_id == "'"$head"'") then "approved"
      elif any(.[]; .state == "APPROVED") then "stale"
      else "none" end')

  if [ "$approval" = 0 ] && [ "$review" != changes ]; then review=not_required; fi

  echo "$(date '+%H:%M:%S') state=$state draft=$draft ci=$ci review=$review mergeable=$mergeable" >&2

  case $state in
    MERGED) sha=$(gh pr view "$url" --json mergeCommit --jq .mergeCommit.oid); merged "Merged ${sha:0:7}"; exit 0 ;;
    CLOSED) echo "PR closed without merge" >&2; ev needs "PR closed without merge"; exit 1 ;;
  esac
  if [ "$ci" = failed ]; then
    retry=0
    node "$here/retry-checks.mjs" "$repo" "$head" || retry=$?
    if { [ "$retry" = 0 ] || [ "$retry" = 3 ]; } && [ "$(date +%s)" -lt "$deadline" ]; then
      ev wait "Re-requested failed Jenkins checks once for ${head:0:7}"
      sleep "$interval"
      continue
    fi
    gh pr checks "$url" >&2 || true
    ev fail "A required check failed; automatic retry unavailable or already used" "$failure_fields"
    exit 1
  fi
  [ "$review" = changes ] && { echo "Changes requested" >&2; ev fail "Reviewer requested changes"; exit 1; }
  [ "$mergeable" = CONFLICTING ] && { echo "Merge conflict with base" >&2; ev fail "Merge conflict with base"; exit 1; }

  ready=0
  if [ "$ci" = green ] && [ "$draft" = false ] && [ "$mergeable" = MERGEABLE ] \
    && { [ "$approval" = 0 ] || [ "$review" = approved ]; }; then ready=1
  elif [ "$draft" = true ]; then ev needs "PR is a draft: attach media, then mark it ready"
  elif [ "$ci" != green ]; then ev wait "Waiting for checks"
  elif [ "$approval" = 1 ] && [ "$review" = stale ]; then ev needs "Approval is stale: re-approve the current head"
  elif [ "$approval" = 1 ] && [ "$review" = none ]; then ev needs "Waiting for an approving review"
  else ev wait "Waiting for GitHub to report mergeable"
  fi

  if [ "$ready" = 1 ]; then
    if [ "$merge" = 0 ]; then
      echo "Ready to merge: $url" >&2
      ev needs "Ready to merge: you merge this one"
      open_pr || echo "Browser opener unavailable or failed; open the PR URL above." >&2
      exit 0
    fi
    # Run outside any checkout so gh deletes only the remote branch and never switches local branches.
    # --match-head-commit refuses the merge if someone pushed after the checks we just read.
    (cd / && gh pr merge "$url" -R "$repo" --squash --delete-branch --match-head-commit "$head") \
      || { ev fail "Merge refused: the PR head changed or GitHub rejected the merge"; exit 1; }
    sha=$(gh pr view "$url" --json mergeCommit --jq .mergeCommit.oid)
    merged "Squash-merged ${sha:0:7}, branch deleted"
    exit 0
  fi

  [ "$(date +%s)" -ge "$deadline" ] && { echo "Timed out after ${timeout}m" >&2; ev wait "Waiter timed out after ${timeout}m; restart it"; exit 2; }
  sleep "$interval"
done
