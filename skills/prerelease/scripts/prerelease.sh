#!/usr/bin/env bash
# Tag the remote default branch head as the next release candidate and create a GitHub pre-release.
# Without --yes it only prints the plan and the generated release notes.
# Usage: prerelease.sh [--yes] [--bump patch|minor|major] [--expected-sha SHA]
# Version: next semver after the latest stable vX.Y.Z tag, inferred from conventional commits
# (breaking -> major, or minor while 0.x; feat -> minor; else patch), tagged vX.Y.Z-rc.N.
set -euo pipefail

yes=0 bump= expected_sha=
while [ $# -gt 0 ]; do
  case $1 in
    --yes) yes=1 ;;
    --bump) bump=$2; shift ;;
    --expected-sha) expected_sha=${2:?--expected-sha requires a commit SHA}; shift ;;
    *) echo "unknown option: $1" >&2; exit 64 ;;
  esac
  shift
done

read -r repo branch <<< "$(gh repo view --json nameWithOwner,defaultBranchRef --jq '"\(.nameWithOwner) \(.defaultBranchRef.name)"')"
git fetch -q --tags origin "$branch"
sha=$(gh api "repos/$repo/commits/$branch" --jq .sha)
[ "$(git rev-parse "origin/$branch")" = "$sha" ] || { echo "origin/$branch is not $sha; fetch again" >&2; exit 1; }
[ -z "$expected_sha" ] || [ "$sha" = "$expected_sha" ] || { echo "Refusing: $branch moved from tested commit $expected_sha to $sha; rerun CI" >&2; exit 1; }

failed=$(gh api "repos/$repo/commits/$sha/check-runs?per_page=100" \
  --jq '[.check_runs[] | select(.conclusion != null and (.conclusion | test("failure|cancelled|timed_out|action_required")))] | map(.name) | join(", ")')
[ -z "$failed" ] || { echo "Refusing: failed checks on $branch@${sha:0:7}: $failed" >&2; exit 1; }

prev=$(git tag -l 'v[0-9]*' --sort=-v:refname | grep -v -- - | head -1 || true)
range=${prev:+$prev..}$sha
[ -n "$(git log --format=%H "$range")" ] || { echo "Nothing to release since $prev" >&2; exit 1; }

IFS=. read -r major minor patch <<< "${prev:-v0.0.0}"
major=${major#v}
if [ -z "$bump" ]; then
  log=$(git log --format='%s%n%b' "$range")
  if printf '%s\n' "$log" | grep -qE '^[a-z]+(\([^)]*\))?!:|^BREAKING[ -]CHANGE'; then
    bump=major; [ "$major" = 0 ] && bump=minor
  elif printf '%s\n' "$log" | grep -qE '^feat(\([^)]*\))?:'; then
    bump=minor
  else
    bump=patch
  fi
fi
case $bump in
  major) major=$((major + 1)) minor=0 patch=0 ;;
  minor) minor=$((minor + 1)) patch=0 ;;
  patch) patch=$((patch + 1)) ;;
  *) echo "bad --bump: $bump" >&2; exit 64 ;;
esac
version=v$major.$minor.$patch
last_rc=$(git tag -l "$version-rc.*" | sed 's/.*-rc\.//' | grep -E '^[0-9]+$' | sort -n | tail -1 || true)
rc=$(( ${last_rc:-0} + 1 ))
tag=$version-rc.$rc

echo "repo:     $repo"
echo "target:   $branch@$sha"
echo "previous: ${prev:-<none>}"
echo "tag:      $tag ($bump)"
echo "--- release notes ---"
gh api "repos/$repo/releases/generate-notes" -f tag_name="$tag" -f target_commitish="$sha" \
  ${prev:+-f previous_tag_name="$prev"} --jq .body

[ "$yes" = 1 ] || { echo "--- dry run; rerun with --yes to create $tag ---"; exit 0; }
gh release create "$tag" --repo "$repo" --target "$sha" --prerelease --title "$tag" \
  --generate-notes ${prev:+--notes-start-tag "$prev"}
