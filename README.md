# vision-ide

A visual IDE for agentic development, built as an agent skill. Nested system map and
roadmap, automatic grilling, and proactive engineering concerns.

> **Status: pre-alpha.** The page, the planning loop with your agent and the concern
> suggestions, reading an existing project, carrying out planned work on branches and working
> while you are away are built and tested, but young. The vision is in [VISION.md](VISION.md), the
> design in [docs/design.md](docs/design.md), and the build plan in
> [docs/plan.md](docs/plan.md).

## What this does on your machine

Users should be able to trust this skill at a glance (VISION.md §2, principle 15). This
section describes the behaviour v1 is built to have. Each point gets a test as the
feature lands.

- **Writes** only to `.vision-ide/` in your repo until work on a node starts. At setup it also
  adds one line each to `.gitignore` and `.gitattributes`, shown to you first; or, if you want
  the plan only on this computer, one line to git's own exclude list. It adds a one-line pointer to
  CLAUDE.md/AGENTS.md only if you agree.
- **Runs** a small local server bound to `127.0.0.1` on a random port, protected by a
  fresh token each time it starts. The server makes **no outbound network calls**.
  Research goes through your agent's own web tools.
- **Hooks and permissions:** nothing is installed globally. Only if you agree, setup adds
  to this repo's `.claude/settings.local.json` (your own settings, kept out of git): two
  rules that let vision-ide's commands and skill run without asking, a hook that
  shows a banner in the page when Claude Code is waiting for you, and the main-branch guard.
  You still approve every permission prompt in your terminal.
- **Your code** is changed only on a branch of its own, in a separate copy under
  `.vision-ide/runtime/worktrees/`. The agent never works on your main branch: `vision-ide guard`
  adds a hook that refuses its commits, merges and pushes there, and merging a pull request. The
  hook reads the command text, so it stops mistakes, not malice; protect the branch on GitHub too.
- **GitHub:** open issues are read, and branches pushed and pull requests opened, with your own
  `gh` and `git`, by commands your agent runs or the "Check for new issues" button. It never
  writes to an issue. Your agent's research searches the web with general terms only.
- **Status line**, only if you agree: Claude Code then tells vision-ide how much of your usage
  limit is left, so it can pause in time. Your own status line keeps showing.
- **Installs** nothing outside your repo and the skill's own folder. There are no
  runtime dependencies. Two vendored libraries ship inside the skill with their
  licences: [elkjs](skills/vision-ide/assets/vendor/elkjs/VENDORED.md) and
  [yaml](skills/vision-ide/assets/vendor/yaml/VENDORED.md).
- **Uninstall:** delete the skill folder and `.vision-ide/`.

## Development

- Node 22 or newer.
- `npm test` runs the tests (`node:test`; no install needed).
- `npm install` once, then `npm run typecheck`. TypeScript is a dev-only dependency and
  never ships with the skill.
- `npm run dev-link` symlinks `~/.claude/skills/vision-ide` to `skills/vision-ide`, so
  Claude Code uses your working copy. `sh scripts/dev-link.sh unlink` removes the link.
- Repo layout: [docs/design.md §2](docs/design.md#2-repository-layout-g23).

## Licence

MIT. The vendored libraries keep their own licences: elkjs is `EPL-2.0 OR
GPL-3.0-or-later` (shipped unmodified), and yaml is ISC.
