#!/usr/bin/env bash
# Prints where feature and bug tickets finish: "staging" (default) or "merge".
# Usage: completion.sh   (reads COMPLETION, else the `Completion:` line in the repo's AGENTS.md)
set -euo pipefail

mode=${COMPLETION:-}
if [ -z "$mode" ]; then
  root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
  mode=$(sed -n 's/^Completion:[[:space:]]*//p' "$root/AGENTS.md" 2>/dev/null | head -1 | tr -d '[:space:]' || true)
fi
case ${mode:-staging} in
  staging|merge) echo "${mode:-staging}" ;;
  *) echo "completion.sh: unknown completion '$mode' (use merge or staging)" >&2; exit 64 ;;
esac
