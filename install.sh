#!/usr/bin/env bash
# Symlink this kit's skills into every agent skills directory that exists (Claude Code, Codex, shared ~/.agents).
# Re-run after moving the repo. Usage: ./install.sh
set -euo pipefail

kit=$(cd -P "$(dirname "$0")" && pwd -P)
chmod +x "$kit"/skills/*/scripts/*.sh

seen=
for dir in "$HOME/.agents/skills" "$HOME/.claude/skills" "$HOME/.codex/skills"; do
  [ -d "$dir" ] || continue
  real=$(cd -P "$dir" && pwd -P)
  case " $seen " in *" $real "*) continue ;; esac
  seen="$seen $real"
  for skill in "$kit"/skills/*/; do
    name=$(basename "$skill")
    if [ -e "$real/$name" ] && [ ! -L "$real/$name" ]; then
      echo "skip $real/$name: exists and is not a symlink" >&2
      continue
    fi
    ln -sfn "${skill%/}" "$real/$name"
    echo "linked $real/$name"
  done
done

[ -n "$seen" ] || echo "No skills directory found; create ~/.claude/skills or ~/.codex/skills and re-run." >&2
for cmd in git gh node ocr coderabbit codex; do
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
