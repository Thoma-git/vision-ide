#!/bin/sh
# Make a throwaway git repo for trying vision-ide in a real Claude Code session
# (docs/session-check.md). The skill is copied in as a *project* skill
# (<sandbox>/.claude/skills/vision-ide), so nothing is installed for your other projects.
# It is a copy, not a link: Claude Code resolves links, and would then see the skill's
# files as outside the sandbox and ask before reading them. Run the script again on the
# same folder to refresh the copy after changing the skill.
# Usage: sh scripts/sandbox.sh [folder]
set -eu

repo_skill="$(cd "$(dirname "$0")/.." && pwd)/skills/vision-ide"
dir="${1:-$(mktemp -d "${TMPDIR:-/tmp}/vision-ide-sandbox-XXXXXX")}"
mkdir -p "$dir/.claude/skills"
[ -e "$dir/.git" ] || git -C "$dir" init -q
[ -e "$dir/README.md" ] || printf '# Sandbox\n\nA throwaway repo for trying vision-ide.\n' > "$dir/README.md"
rm -rf "$dir/.claude/skills/vision-ide"
cp -R "$repo_skill" "$dir/.claude/skills/vision-ide"

cat <<END

Sandbox ready: $dir
The skill is installed only in that folder, so Claude Code must start there.

1. Copy and run this line (manual mode, so that permission prompts show):

   cd "$dir" && claude --permission-mode manual

2. Claude Code asks whether to trust the folder. Press the down arrow to
   "Yes, I trust this folder" (a short terminal can hide it), then Enter.
3. Type /vision-ide

When you are done, stop the server and delete the folder:

   node "$repo_skill/scripts/vision-ide.mjs" stop --dir "$dir"; rm -rf "$dir"
END
