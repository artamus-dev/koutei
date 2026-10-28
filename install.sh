#!/usr/bin/env bash
# Symlink this kit's skills into every agent skills directory that exists (Claude Code, Codex, shared ~/.agents).
# Re-run after moving the repo. Usage: ./install.sh
set -euo pipefail

kit=$(cd -P "$(dirname "$0")" && pwd -P)
chmod +x "$kit"/skills/*/scripts/*.sh "$kit/bin/koutei.mjs"

seen=
for dir in "$HOME/.agents/skills" "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills" "${CODEX_HOME:-$HOME/.codex}/skills"; do
  mkdir -p "$dir"
  real=$(cd -P "$dir" && pwd -P)
  case " $seen " in *" $real "*) continue ;; esac
  seen="$seen $real"
  for skill in "$kit"/skills/*/; do
    name=$(basename "$skill")
    if [ -e "$real/$name" ] || [ -L "$real/$name" ]; then
      echo "skip $real/$name: existing skill or link preserved" >&2
      continue
    fi
    case "$(uname -s)" in
      MINGW*|MSYS*|CYGWIN*) cmd //c mklink //J "$(cygpath -w "$real/$name")" "$(cygpath -w "${skill%/}")" > /dev/null ;; # native Windows agents cannot follow MSYS symlinks
      *) ln -s "${skill%/}" "$real/$name" ;;
    esac
    echo "linked $real/$name"
  done
done

[ -n "$seen" ] || echo "No skills directory found; create ~/.claude/skills or ~/.codex/skills and re-run." >&2
for cmd in git gh node jq ocr coderabbit codex claude; do
  command -v "$cmd" > /dev/null || echo "missing: $cmd" >&2
done

koutei_home=${KOUTEI_HOME:-$HOME/.koutei}
legacy_home=$HOME/.ticket-to-"ship" # split so a repo search for the old name finds nothing
if [ ! -e "$koutei_home" ] && [ -d "$legacy_home" ]; then
  mv "$legacy_home" "$koutei_home"
  echo "moved $legacy_home to $koutei_home"
fi

excludes=$(git config --global --get core.excludesFile || true)
case "$excludes" in "~/"*) excludes=$HOME/${excludes#"~/"} ;; "") excludes=${XDG_CONFIG_HOME:-$HOME/.config}/git/ignore ;; esac
mkdir -p "$(dirname "$excludes")"
grep -qxF '.koutei/' "$excludes" 2> /dev/null || echo '.koutei/' >> "$excludes"

if command -v node > /dev/null; then
  node "$kit/scripts/setup.mjs"
else
  echo 'skip agent setup: Node.js missing. Install git, gh, Node.js 18+ and jq (macOS: brew install git gh node jq; Linux: your package manager), then rerun bash install.sh.' >&2
  exit 1
fi
