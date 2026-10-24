#!/usr/bin/env bash
# Prints where feature and bug tickets finish: "staging" (default) or "merge".
# Usage: completion.sh (COMPLETION overrides .koutei/settings.json, then legacy AGENTS.md)
set -euo pipefail

mode=${COMPLETION:-}
if [ -z "$mode" ]; then
  here=$(cd "$(dirname "$0")" && pwd)
  mode=$(node "$here/settings.mjs" completion)
fi
case ${mode:-staging} in
  staging|merge) echo "${mode:-staging}" ;;
  *) echo "completion.sh: unknown completion '$mode' (use merge or staging)" >&2; exit 64 ;;
esac
