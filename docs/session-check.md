# Real-session check (plan T0.10)

The T0.10 acceptance list, and the open facts V1–V3 (design §14), can only be checked
in a real Claude Code session. This takes about 15 minutes, plus an optional 35-minute
wait for step 7. Note what happens at each step, especially anything marked **note**,
and report back. It doesn't need to be neat.

## Setup

1. In this repo: `npm run sandbox`. It makes a throwaway git repo with a copy of the skill
   as a project skill (nothing is installed for your other projects) and prints its
   folder.
2. Run the `cd … && claude --permission-mode manual` line it prints. Claude Code has to
   start *inside* the sandbox folder: the skill is installed only there, so started
   anywhere else, `/vision-ide` isn't found. Manual mode matters: in auto mode Claude Code
   approves commands by itself, so V1 and V2 can't show. Claude Code asks whether to trust
   the folder. "No, exit" is preselected and "Yes, I trust this folder" is below it; in a
   short terminal panel only the first one may show. Press **↓**, then Enter. A taller
   terminal (or a maximized panel) also helps with the rest of the check.

## Steps

| # | Do | Expect | Note |
|---|---|---|---|
| 1 | Type `/vision-ide` | One question box with three questions: set up here, let vision-ide's commands run without asking (adds a rule and a hook to `.claude/settings.local.json`), add a CLAUDE.md line | — |
| 2 | Answer: yes, yes, no | It runs `init --settings` and shows what it wrote; `serve` opens the page; it arms a Monitor; it greets you **in the page** with a few questions | **V1:** did anything ask for permission, `init` included? (Expected: nothing, from here to the end.) |
| 3 | Answer the questions in the page's chat | Status "working", a reply in the page, then "waiting". The answers become the project profile through a patch written in YAML | **V1:** any prompt, especially for the `patch` command? |
| 4 | Type "thanks" in the **terminal**, wait for the answer, then send another message from the page | Same as step 3 | **V1:** any prompt now? (This is where the last run started asking.) |
| 5 | In the page, ask: "create a folder named demo in the repo". When the terminal asks for permission, **don't touch the terminal**: click into the browser and wait about 10 seconds | The page shows "Claude Code needs you in the terminal". Then approve in the terminal; the banner goes away with the next reply | **V2:** did the banner appear? (Claude Code only sends it after about 6 s without typing, and only when you seem away from the terminal.) |
| 6 | Type `/clear` in the terminal, then send a message from the page | The Monitor keeps running: the cleared session loads the skill by itself (without asking: `init --settings` allows it), may run `chat` to catch up, and answers in the page | **V3:** was the message handled exactly once? Any prompt? Then type `/vision-ide`: it should resume without setup and without a second Monitor |
| 7 | Optional: leave it idle for 35 minutes, then send a page message | The Monitor expires after 30 minutes; the agent re-arms it by itself and answers | **V3:** did it re-arm? Did the page show "offline" for a moment? |
| 8 | Optional: type `/compact`, then send a page message | Still answered | **V3:** anything odd after compaction? |
| 9 | Optional, if you use the VS Code extension: open the sandbox folder in VS Code and repeat steps 1–5 there | Same | **V2:** does the banner appear from the extension too? |

If a prompt offers "Yes, and don't ask again for: node \*", choose plain "Yes" instead: that
rule would allow every `node` command, not just vision-ide's.

## Clean up

The sandbox script printed the commands: stop the server, then delete the folder.
