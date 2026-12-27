#!/bin/sh
# Development helper: point ~/.claude/skills/vision-ide at this repo's skill folder, so
# Claude Code always uses the working copy. `sh scripts/dev-link.sh unlink` removes the
# link again (only if it points here). Set CLAUDE_SKILLS_DIR to use another skills folder.
set -eu

repo_skill="$(cd "$(dirname "$0")/.." && pwd)/skills/vision-ide"
skills_dir="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}"
link="$skills_dir/vision-ide"

if [ "${1:-}" = "unlink" ]; then
  if [ -L "$link" ] && [ "$(readlink "$link")" = "$repo_skill" ]; then
    rm "$link"
    echo "unlinked: $link"
  else
    echo "nothing to do: $link is not a link to $repo_skill"
  fi
  exit 0
fi

mkdir -p "$skills_dir"
if [ -L "$link" ]; then
  current="$(readlink "$link")"
  if [ "$current" = "$repo_skill" ]; then
    echo "already linked: $link -> $repo_skill"
    exit 0
  fi
  echo "replacing link $link (was -> $current)"
  rm "$link"
elif [ -e "$link" ]; then
  echo "refusing: $link exists and is not a symlink; move it away first" >&2
  exit 1
fi
ln -s "$repo_skill" "$link"
echo "linked: $link -> $repo_skill"
