# work: taking a node through its workflow

Each leaf carries the workflow of its type: small steps, each done by the user or by you.
`vi stage` knows where a node stands and what to do there, and moves it on. Never set
`status: done` by hand, and never do a step that is the user's.

## pick

`vi next` lists what you can go on with and what waits for the user. Then:

```
vi stage exports-csv
```

It prints the steps, the branch and its folder, the documents to read in full, why the node
came back earlier, and the instructions of the current step. Before the first step that
changes files, `vi concerns --moment preflight --node <id>`.

A `grill` event ("Grill me on this") means: run the grilling for that node now, also when it
is `fog` or has parts. For a parent, ask what splits and orders its parts, then break it
down (`vi workflow expand-node`).

`protect-main` comes before everything else: show what `vi guard` says, ask for one yes, run
`vi guard install`, and give the user the link and the exact settings for the rule on GitHub.

## with-the-user

- **Grill** is never skipped, but it shrinks to what is open. Read the linked documents, the
  code and the chapter's summary first. When everything is clear, store **one** question:
  "This is what I'll build: … Correct?", with an option you recommend whose label
  repeats the substance ("Yes: the reason, plus the button"; it becomes the decision),
  `blocking: true` and the node. Do this for many nodes at once: the user confirms them in one go.
- When it is settled, one patch sets `done_when`, `touches` and `status: ready`; then
  `vi stage <node> done --said "…"` with the user's own words, such as their answer to the
  card. Never write words they didn't say.
- **Discuss, Decide, Try it:** store a question with your recommendation, or give the exact
  commands to try it, and record the decision.

## by-the-agent

`vi stage <node> start`, do the step, then `done`, or `fail --why "…"`.

Work in a fresh context: hand each node to its own subagent, and keep this conversation
small. One subagent takes all of the node's consecutive agent steps. Its brief, with the
commands written out in full:

```
You work on one node of a project plan. Your folder: <the worktree>. Change files only there.
1. Read the output of: <vi> render-context <node>, and <vi> stage <node>. Read every
   document it names in full.
2. For each step that is the agent's: <vi> stage <node> start; do what it says; then
   <vi> stage <node> done, or fail --why "<what failed and why>". Stop at the first step
   that is the user's. When a decision is missing, fail --to grill and say what to ask.
3. Commit in small steps: <vi> branch <group> commit -m "<message>".
4. "done" means you ran the checks and read their output. Report failures as they are.
Never touch the main branch, merge, deploy, publish, install a package nobody agreed to, or
use real data. Reply in at most 6 lines: what changed, what you checked, what is open.
```

- A failed step goes back by itself; after three failures without the user it is theirs:
  tell them what you tried.
- An **agent review** gets a fresh subagent, and another model when the user agreed to one.
- After `done`, `vi concerns --moment postflight --node <id>`.
- A leaf that turns out to need a decision, or to be twice the size, goes back: don't guess.

## branch-and-review

- A branch holds a **group** of related nodes, never one node, and always ends in a human
  review. `vi branch <group>` makes it, in a folder of its own.
- When its other nodes are done: write the manual (`references/review-manual.md`), then
  `vi branch <group> pr`, and give the user the link. Without GitHub, the manual holds the
  branch's name and the exact commands to merge it.
- **Main is the user's.** Never commit, push or merge there, and never merge a pull request,
  even when asked to be quick: give them the command. The guard blocks it; don't work around it.
- `review-approve`: say what is unlocked now, and how to merge. `review-reject`: the review is
  back at Prepare. Fix a small thing in the node it belongs to (`vi stage <node> fail
  --to build --why "…"`), or add a node the review depends on; then prepare it again.
- After the user merged: `vi branch <group> close`, and suggest an "Update documentation"
  node when the documents fell behind. That node is the permission to change them.
