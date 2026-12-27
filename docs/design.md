# vision-ide — design for v1

> **Who this is for:** the coding agent that implements vision-ide, and the owner as
> reviewer. It turns `VISION.md` (the what and why) and its decision log (§18, G1–G27)
> into concrete structures, protocols and rules. When this document and VISION.md §18
> disagree, §18 wins and this document gets fixed. Items still to verify in a real
> session are listed in §14.

**Scope of v1** (G1, G2): Claude Code only; Phases 0–2 (foundations, caring engine) plus
the Phase 1 UI, built in the order 0 → 2 (with an elkjs spike alongside) → 1. Phases 3–6
are designed only where a decision now would be hard to undo later (the worker contract,
§9.4; the execution state, §4.6).

---

## 1. Architecture at a glance

```
 ┌──────────────── user's terminal / VS Code ────────────────┐
 │ Claude Code session  = host agent (mode A, G6)            │
 │   ├─ Monitor: `vision-ide listen` ──┐  one line per batch  │
 │   ├─ Bash: vision-ide pending|ack|patch|say|concerns|…    │
 │   └─ subagents: research, leaf worker (worktree), visuals │
 └────────────────────────────────────┼──────────────────────┘
                                      │ HTTP + SSE (127.0.0.1, token)
 ┌────────────────────────────────────▼──────────────────────┐
 │ vision-ide server (detached, `serve`, G18)                │
 │   reads/watches .vision-ide/  ·  applies mechanical edits │
 │   appends events  ·  pushes state + chat to the page      │
 └────────────────────────────────────┬──────────────────────┘
                                      │ HTTP + SSE
 ┌────────────────────────────────────▼──────────────────────┐
 │ Browser page (pre-built static UI, G10)                   │
 │   graphs · node panel · inbox · chat · decisions          │
 └───────────────────────────────────────────────────────────┘
 Files: .vision-ide/ (committed, G13)  ·  .vision-ide/runtime/ (not committed)
```

There is one server per repo checkout. The host agent never edits `.vision-ide/` files
directly: every write goes through the `patch` library (CLI or server), which validates
before it writes. The page never writes files: it posts events to the server.

## 2. Repository layout (G23)

```
vision-ide/                      # this repo
  .claude-plugin/plugin.json     # plugin manifest (skills/ is picked up from the root)
  skills/vision-ide/             # the shipped skill: nothing else gets installed
    SKILL.md                     # ≤ ~250 lines: start, loop, rules, routing (G10)
    references/                  # read only when the matching workflow runs
      data-model.md  grill.md  init.md  expand-node.md  concern-check.md
      research.md  review.md  templates.md
    scripts/
      vision-ide.mjs             # single CLI entry point (all subcommands)
      commands/                  # one file per subcommand: options, output, exit code
      lib/                       # ids, schema, yaml-io, index, tree, refs, project, validate,
                                 # lock, patch, lint, archive, concerns/, detectors/, events,
                                 # server/ (app, events, runtime, watch), version, context
    assets/
      ui/                        # index.html, app.js, views/, templates/, style.css
      shared/                    # ES modules used by BOTH server and page:
                                 # graph.js, lift.js, chains.js, rollup.js, frontier.js
      vendor/elkjs/              # elk-api.js + elk-worker.min.js, LICENSE.md (EPL-2.0)
      vendor/yaml/               # yaml 2.9.1 ESM build (Node + browser), LICENSE (ISC)
                                 # each: VENDORED.md (source, integrity) + SHA256SUMS
    package.json                 # {"type": "module"} so the folder works installed alone
    concerns/*.yaml              # the shipped concern library (G22)
    templates/*.json             # question/visual template schemas (`templates` command)
    workflows/*.yaml             # default workflow recipes (G17)
  test/                          # node:test unit + integration tests, fixtures
  evals/                         # skill-creator evals (evals.json, fixtures/)
  scripts/dev-link.sh            # dev only: symlink the skill into ~/.claude/skills
  package.json, jsconfig.json    # dev only: test/typecheck scripts; devDependencies
                                 # typescript + @types/node (never shipped)
  docs/                          # VISION is at the root; design, plan, research here
```

The CLI is always called as `node "<skill-dir>/scripts/vision-ide.mjs" <cmd>`. Below it is
written `vi <cmd>`. The project root is the git top-level of the current directory.

## 3. Tech stack (G9)

- Node ≥ 22, plain ES modules, no build step, no runtime `node_modules`.
- Types: JSDoc, checked per file. Every file of ours starts with `// @ts-check`, which a
  test enforces. `checkJs` is off in `jsconfig.json`, because otherwise TypeScript also
  checks the vendored JS it reaches through imports. `npm run typecheck` (TypeScript 7,
  a dev-only dependency) is the developer check.
- Tests: `node --test`. No test framework.
- UI: plain HTML, vanilla JS modules, SVG. No React, no bundler.
- Vendored, each with its licence file: elkjs 0.12.2 (EPL-2.0 OR GPL-3.0-or-later; ship
  unmodified) and yaml 2.9.1 (ISC). Vendoring is the only way to add a library; adding one
  needs the owner's approval.

## 4. Data model

### 4.1 `.vision-ide/` tree

As in VISION.md §5, with the G12/G13 changes:

```
.vision-ide/
  README.md          # 5 lines: what this folder is, how to open the UI (P2 pointer)
  project.md         # profile (frontmatter) + vision prose
  glossary.md  playbook.md  toolbox.yaml
  workflows/*.yaml   # only project overrides; defaults ship with the skill
  concerns/*.yaml    # only project additions/overrides (G22)
  system/**/node.md  work/**/node.md
  decisions/  questions/  research/
  archive/           # archive/questions/, archive/research/: finished records (§5.5)
  signals.jsonl      # append-only; .gitattributes: `.vision-ide/signals.jsonl merge=union`
  runtime/           # .gitignored
```

`init` writes `.vision-ide/runtime/` into `.gitignore` and the `merge=union` line into
`.gitattributes`, and shows both changes to the user.

### 4.2 Ids (G12)

- Nodes: a stable slug (`backend-auth`), unique across both graphs, matching
  `^[a-z0-9][a-z0-9-]{1,47}$`, with no trailing or doubled hyphen. It must not have the
  shape of a record id, so the two can't be confused. The folder name starts equal to
  the id but may change on a move or rename; the id never does.
- Decisions, questions, research notes: `d-` / `q-` / `r-` + `yyyymmdd` (UTC) + `-` + 4 chars
  of Crockford base32 (random; no i, l, o or u). A clash with an id already in the
  checkout is retried. A clash across worktrees is very unlikely, and `validate` reports
  it as a duplicate id when the branches merge. Filename: `<id>-<slug>.md`, with the slug
  taken from the title (≤ 40 chars).
- Implemented in `scripts/lib/ids.js` (T0.2).
- Within one patch, new records can be referenced before they exist with `$name`
  placeholders (§5.2).

### 4.3 Node files (G11)

`node.md` = YAML frontmatter + markdown body. Frontmatter fields and canonical key order:

| Key | Graph | Required | Notes |
|---|---|---|---|
| `id` | both | yes | stable slug |
| `title` | both | yes | ≤ 80 chars |
| `graph` | both | yes | `system` \| `work` |
| `status` | both | yes | stored statuses only (§4.5) |
| `summary` | both | yes (except fog) | ≤ 2 sentences, ≤ 280 chars |
| `type` | work | yes | `research` \| `prototype` \| `decide` \| `task` (G5) |
| `mode` | work | yes | `afk` \| `hitl` (G5) |
| `tags` | both | no | concern/lens tags |
| `edges` | both | no | `[{to, kind}]`; kinds below |
| `touches` | work | leaves | system node ids |
| `done_when` | work | leaves from `ready` | ≤ 5 entries; each a string, or `{cmd: "…"}` for a runnable check |
| `code` | system | no | globs this node owns (reconcile) |
| `reconciled` | system | no | date it was last checked against its code; setting it clears a `code-drift` finding (§5.5) |
| `level` | system | no | `context` \| `container` \| `component` |
| `decisions` | both | no | decision ids |
| `questions` | both | no | question ids |
| `owner` | work | no | `human` \| `agent`: the assignee (G27); the live claim is runtime |
| `inferred` | both | no | `true` when created by adopt, until confirmed |

Edge kinds. System: `uses`, `reads-writes`, `emits`, `deploys-to`. Work: `depends-on`
(hard), `informs` (soft). Edges on a parent apply to all its descendants: if `backend`
depends on `design`, every leaf under `backend` waits until `design` has rolled up to done.

**Canonical serialization** (`scripts/lib/yaml-io.js`; schemas in `scripts/lib/schema.js`):
- **Keys:** in schema order. Keys the schema doesn't know follow, unchanged and in their
  original order. Keys starting with `x-` are allowed; any other unknown key is a
  validation error.
- **Empty values:** `null`, empty strings, empty lists and empty maps are omitted; `false`
  is kept.
- **Collections:** those marked `style: 'flow'` are written on one line without padding,
  e.g. `tags: [security, user-data]` and `- {to: auth-design, kind: depends-on}`.
  Everything else is block style.
- **Text:** lines are never wrapped, and multi-line strings become `|-` blocks.
- **Body and line endings:** LF only. The body follows the closing `---` after one blank
  line, and the file ends with one newline.
- **Comments:** comments in frontmatter are not kept.
- **Round trip:** reading a canonical file and writing it back is byte-identical. The
  fixtures in `test/fixtures/canonical/` (one per record type) are the reference for the
  format.

**Body.** Markdown, ≤ 4,000 chars (about one page). Replaced as a whole through `patch`
(`body`). There are no partial body edits in v1.

### 4.4 Other records

All are markdown with frontmatter. Timestamps are written by the server.

```yaml
# decisions/d-20261217-k3f9-use-postgres.md
id: d-20261217-k3f9
title: Use Postgres
status: accepted | declined | superseded
created: 2026-12-17T10:01:02Z      # server
source: q-20261217-x2pd | concern:unit-tests | chat
chosen: "Postgres 17 via managed service"
alternatives: ["SQLite", "MySQL"]
nodes: [backend-database]
concerns: [migrations]
research: [r-20261216-9cvb]
durable: true
revisit: { profile: { ambition: [product, production] }, date: 2027-03-01, node_done: backend-auth }
superseded_by: null
# body: why (≤ 2,500 chars)
```

```yaml
# questions/q-20261217-x2pd-session-storage.md
id: q-20261217-x2pd
node: backend-auth | null           # null = whole project
status: open | answered | withdrawn
created: 2026-12-17T09:58:00Z       # server
source: concern:unit-tests          # optional: concern suggestions, chat, …
round: 3                            # which grilling round asked it
importance: skim | check | decide-carefully | your-call
blocking: true
deps: [q-20261217-aa01]
template: text-options              # v1: text-options only (Phase 3 adds the rest)
prompt: "Where should sessions live?"    # ≤ 1,200 chars
options:
  - { key: A, label: "Signed cookies", detail: "…", ratings: { ux: 4, correctness: 4, risk: 2, cost: 1 } }
  - { key: B, label: "Redis", detail: "…", ratings: { ux: 4, correctness: 5, risk: 3, cost: 3 } }
recommended: A
reason: "…"
research: [r-20261216-9cvb]         # the notes behind the options; copied into the decision
answer: { option: A, note: "free text", at: 2026-12-17T10:05:00Z }   # written by the server
decision: d-20261217-k3f9          # written by the server when answered
```

A **suggestion** (from the concern engine) is a question with `source: concern:<id>`,
`options: [accept, decline]`, and the concern's `skip_risk`, severity and sources shown.
Every question accepts free text ("none of these") (VISION §4.6).

```yaml
# research/r-20261216-9cvb-react-animation-libraries.md
id: r-20261216-9cvb
question: "Which animation library for React in 2026?"
created: 2026-12-16T09:00:00Z
recheck_after: 2027-03-16           # default 90 days; 30 for fast-moving topics
sources: [{ url: "…", title: "…", accessed: 2026-12-16 }]
nodes: [frontend]
# body: summary ≤ 1,500 chars
```

Profile, in `project.md` frontmatter: `ambition` (throwaway \| prototype \| personal-tool \|
product \| production), `lifespan` (days \| months \| years), `audience` (me \| team \|
public), `team_size`, `parallel_agents`, `data_sensitivity` (none \| personal \|
regulated), `platforms[]`, `stack[]` (declared or detected; fills `<stack>` in hints),
`taste[]`, `constraints[]`. The body holds the vision in prose, ≤ ~40 lines.

### 4.5 Status model

Stored (committed): `fog → sketched → specified → ready → done`, plus `dropped` and
`out-of-scope` (G14). Runtime only: `in-progress`, `review`, plus the claim, worktree,
session id and live cost of a running leaf (`runtime/exec.json`). Computed when
displayed:

- **blocked**: an unfinished `depends-on` target (including inherited parent edges), or an
  open blocking question on the node or an ancestor.
- **Roll-up for parents**, in precedence order: all children terminal (`done`, `dropped`,
  `out-of-scope`) with at least one `done` → done; any child in-progress/review →
  in-progress; every non-terminal child blocked → blocked (nothing under it can move);
  otherwise the lowest status among the children that are neither terminal nor blocked.
  The UI also shows a stacked bar of the children's statuses.
  Children that are all terminal with none `done` → dropped, or out-of-scope when all
  are. A parent's own stored status counts only when it is `dropped` or `out-of-scope`:
  that ends everything under it.
- **Finished** (for `depends-on`): every leaf under the target is terminal. Dropped work
  counts, so what depended on it isn't stuck.
- **Executable leaf** (the ready frontier): stored `ready`, not claimed, not blocked, no
  ancestor in `fog`, and `done_when` present. `task` leaves also need `touches`.
- **Critical path**: the longest chain of unfinished leaves through `depends-on` edges,
  counted in leaves (weights later). Of equally long chains, the first in stored order.
- **Warnings** (lint and the UI): a leaf touching more than 4 system nodes; a leaf whose
  `done_when` has no runnable check; a fog-heavy subtree ("unfamiliar territory": plan
  first, run serially).

The logic for roll-up, frontier, critical path, edge lifting and chains lives in
`assets/shared/`, so the server, the CLI and the page all compute the same answers.

### 4.6 Runtime files (not committed)

| File | Writer | Content |
|---|---|---|
| `server.json` | server | pid, port, token, URL, started, skill version. Mode 0600: it holds the token itself, so a second `serve` can print the same URL. The token keeps other web pages out; programs running as the user can read the repo anyway |
| `server.log` | server | the background server's output, from its last start |
| `serve.lock` | serve | makes two `serve` commands started at once share one server |
| `events.jsonl` | server | every UI event, with the server's `result` and one-line `summary` (§6.1–6.2) |
| `agent.json` | server (`ack` when no server runs) | `handled` seq, listener count, the status `say --status` declared, the "needs you" banner, the derived status, when it last changed (§6.4) |
| `chat.jsonl` | server | `{ts, from: user\|agent, node?, text}` per line: user messages and `say` posts |
| `exec.json` | server/CLI | claims, in-progress/review, worktree, session id, live cost (G14) |
| `command-results.json` | `detect` | the last result of each approved command it ran (`{"<sha256>": {state, evidence, confidence, at}}`), which `concerns` uses instead of running the command again (§8.2) |
| `approvals.json` | server | approved commands (G21, §11): `{"approved": {"<sha256 of the exact text>": {cmd, concern, file, at}}}`. Only the server writes it, for the page's `approve-command`; delete an entry to take an approval back |
| `write.lock` | patch | lock file (§5.3) |

### 4.7 `signals.jsonl` (G13)

One JSON object per line, append-only, never rewritten:
`{"ts", "kind": "leaf-cost|rework|override|thumb|review-finding|activation", "node", "skill", "step", "value", "note"}`.
Stats are computed by reading the whole file. `merge=union` keeps parallel branches
conflict-free.

### 4.8 Text budgets (enforced by `validate`; VISION §2 p11)

| Item | Limit |
|---|---|
| `summary` | ≤ 2 sentences, ≤ 280 chars |
| node body | ≤ 4,000 chars |
| `done_when` | ≤ 5 entries, ≤ 200 chars each |
| decision body | ≤ 2,500 chars |
| question prompt | ≤ 1,200 chars |
| research summary | ≤ 1,500 chars |
| `render-context` output | warn above 24,000 chars (~6K tokens) |
| nodes per visible level | warn above 40: propose regrouping |
| SKILL.md / each reference | ≤ 250 / ≤ 300 lines (checked by a test, not `validate`) |

## 5. The write path

### 5.1 Validation (`vi validate`)

`scripts/lib/validate.js` checks a **ProjectIndex, not the disk**. That way `patch` can
validate the state a patch *would* produce before writing anything. The project is
found by walking up from the current folder (or `--dir`) to the nearest `.vision-ide/`,
stopping at the git root (`scripts/lib/project.js`).

**Errors** (each has a stable rule id; `test/validate.test.js` has one failing fixture per
rule, and a test fails if a rule has no case):
- **The index couldn't read it:** `parse-error`, `orphan-folder` (a folder without
  `node.md`), `missing-id`, `duplicate-id`.
- **Schema:**
  - `unknown-key`: keys of your own must start with `x-`.
  - `missing-field`, `wrong-type`, `bad-enum`.
  - `bad-format`: ids, dates, timestamps.
  - `too-long`, `too-many`, `out-of-range`, `body-too-long`.
  - `field-not-for-graph`: e.g. `code` on a work node.
  - `graph-mismatch`: `graph:` disagrees with the folder. The folder wins.
- **Nodes:**
  - `missing-summary` (every status except fog).
  - `summary-sentences` (more than 2; a sentence ends with `.!?` followed by a capital
    letter or the end).
  - `missing-type` (a work leaf that isn't fog, dropped or out-of-scope).
  - `missing-done-when` (a ready or done work leaf).
  - `missing-touches` (a ready `task` leaf).
- **References and edges:**
  - `dangling-ref`: covers every reference.
  - `self-edge`, `duplicate-edge`.
  - `edge-kind-graph`: a system edge kind on a work node, or the reverse.
  - `cross-graph-edge`: edges stay within one graph; `touches` links work to system.
  - `touches-not-system`.
  - `depends-on-lineage`: depending on one's own ancestor or descendant.
  - `work-cycle`: counting inherited parent edges. "A depends-on B" means every leaf
    under A waits for every leaf under B. The check runs in linear time on a two-layer
    graph, as described in the code.
- **Records:**
  - `filename-mismatch`: also covers workflow and concern files (`<id>.yaml`).
  - `wrong-folder`.
  - `answered-without-decision`.
  - `bad-recommended`: not one of the option keys.
  - `missing-superseded-by`.
  - `bad-revisit`: `revisit.profile` must use profile dimensions and their values.
- **Workflows** (§9.1):
  - `duplicate-step`.
  - `unknown-step-target`: a `do` that names neither a section of the shipped reference
    nor another workflow.
  - `missing-do`: a step with neither `do` nor `skills`.
- **Concerns** (§8.1):
  - the schema, with each detector checked against its type's parameters (§8.2);
    `applies_when` and `severity_when.when` take the profile's enum dimensions and
    `platforms` / `stack`, each a list of values;
  - `bad-pattern`: a `pattern` or `matches` that JavaScript can't read as a regular
    expression (no `(?i)`);
  - `disabled-without-decision`: `enabled: false` without the decision that says why. A
    file that turns a concern off needs only `id`, `enabled: false` and `decision`;
  - `unknown-graph-rule`: a `graph_check` names a rule the code doesn't have (§8.2).

**Warnings** (never block a patch):
- `wide-leaf`: a leaf that touches more than 4 system nodes.
- `no-runnable-check`: a ready or done task leaf with no `{cmd}` in `done_when`.
- `parent-done-when`.
- `parent-ready`.
- `crowded-level`: more than 40 nodes on one level.
- `missing-profile`.
- `unknown-concern`: a project file turns off a concern the skill doesn't ship (a typo,
  most likely).

Output: one line per issue (`error <file> [<rule>] <message>`) and a summary line, or
`--json` for `{ok, errors, warnings, stats}`. Exit code 0 without errors, 1 otherwise.

### 5.2 Patch (`vi patch`, YAML or JSON on stdin or `--file`)

The agent sends YAML, in block style. Claude Code can't check a shell command that holds
`{` followed by a quote, and asks before every such command even when an allow rule
matches (seen in T0.10), so a JSON patch in a heredoc would always cost a prompt. The
CLI tries JSON first and then YAML; the example below is JSON for compactness.

```json
{
  "ops": [
    { "op": "create", "kind": "node", "graph": "work", "parent": "security", "id": "threat-model",
      "set": { "title": "Threat model", "status": "fog", "type": "task", "mode": "hitl" } },
    { "op": "update", "id": "backend-auth", "set": { "status": "specified" },
      "add": { "tags": ["user-data"] }, "remove": { "edges": [{ "to": "legacy-db", "kind": "uses" }] },
      "body": "…" },
    { "op": "move",   "id": "threat-model", "parent": "auth", "folder": "threats" },
    { "op": "delete", "id": "old-spike", "cascade": true },
    { "op": "create", "kind": "decision", "ref": "$d1", "set": { "title": "…", "status": "declined", "concerns": ["e2e-tests"] }, "body": "…" },
    { "op": "update", "id": "backend-auth", "add": { "decisions": ["$d1"] } }
  ],
  "expect": { "backend-auth": "sha1:…" }
}
```

**Ops** (`scripts/lib/patch.js`):
- **`create`**, by `kind`:
  - `node`: needs `id` and either `parent` or `graph` (for a top-level node).
    - `folder` defaults to the id. It is limited to lowercase letters, digits and
      hyphens, so a folder can never point outside the tree.
    - `status` defaults to `fog`.
  - `decision` / `question` / `research`:
    - Patch generates the id and stamps `created`. The file name comes from the
      title, prompt or question.
    - A question defaults to `status: open` and `template: text-options`.
    - `ref: "$d1"` names the new id for later ops in the same patch.
  - `profile`: creates `project.md`.
- **`update`** takes `id` (or `kind: profile`) and these parts:
  - `set`: replaces fields; `null` removes one.
  - `unset`: a list of field names.
  - `add`: list fields. Values already in the list are skipped.
  - `remove`: list fields. A value not in the list is an error.
  - `body`.

  One field may appear in only one of these parts. Patch can't change `id`, a node's
  `graph`, or `created`.
- **`move`** takes `id`, `parent` (null for the top level) and an optional `folder` (a
  rename). The node stays in its graph and never moves into itself. Its folder moves
  byte for byte, other files in it included, and ids and edges are untouched.
- **`archive`** takes the `id` of a research note or of an answered or withdrawn
  question. It moves the file, byte for byte, to `archive/<folder>/`. Decisions are
  durable and never archived. The `archive` command (§5.5) uses this op.
- **`delete`** takes `id`. It refuses while the node has children or anything references
  it or them; the error names each reference. With `"cascade": true` it:
  - deletes the subtree;
  - removes the references (a list entry, a whole edge, or a field like
    `revisit.node_done`);
  - withdraws open questions about the deleted nodes.

  "References" are exactly the schema fields with an id format (`scripts/lib/refs.js`),
  the same set validate checks.

**Placeholders:** a string that is exactly `$name` is replaced by the id an earlier op
created with that `ref`. An undefined placeholder is an error.

**What gets written:**
- Ops apply in order to an in-memory copy. The resulting files are collected in an
  overlay on the disk (`scripts/lib/tree.js`), the index is rebuilt through it, and that
  index is validated. Only then is anything written. **An invalid patch changes
  nothing.**
- Only nodes and records the patch changed are re-serialized. Every other file keeps its
  bytes.
- A patch is rejected when an op fails or the result has an error the project didn't
  already have. Errors the project already had (a hand edit, a merge) don't block
  patches; `preexisting` counts them. Only the warnings the patch adds are reported.
- All op errors are reported in one go, each with its op number (counting from 1).

**Expect:** `expect` is an optional concurrency fence, like Builder's `expectedUpdatedAt`.
- It maps node ids, record ids or `project.md` to a content hash `sha1:` + 12 hex
  characters.
- On a mismatch the patch is rejected, and `hashes` gives the current values.
- A successful patch returns the new hash of each item it wrote.

`--check` validates without writing.

**Result:**
```
{ok, applied, wrote:[paths], removed:[paths], created:{"$d1":"d-20261217-k3f9"},
 hashes:{id:"sha1:…"}, errors:[{op?, file, rule, message}], warnings:[…], preexisting}
```
The CLI prints compact lines (`error op 2 [not-found] …`, `wrote …`, and a summary line).
`--json` prints the object. The exit code is 0 when the patch is valid and 1 otherwise.

**Op error rules** (`test/patch.test.js` has a case for each):
- `bad-patch`, `bad-op`;
- `not-found`, `exists`, `folder-taken`;
- `unknown-ref`, `not-in-list`;
- `bad-move`, `has-children`, `referenced`, `not-archivable`;
- `expect-mismatch`;
- `unsupported-file`: a symbolic link in a folder that would move or be deleted;
- `lock-timeout`.

Validation errors use the rule ids of §5.1.

### 5.3 Atomicity and locking

The whole patch is validated first. All of this happens under `runtime/write.lock`
(`scripts/lib/lock.js`):
- **The lock file:** created with O_EXCL, holding the pid, the time and a random token.
- **Waiting:** a writer waits up to 10 s, then fails with `lock-timeout`.
- **Stale locks:** a lock is taken over when its process is dead or it is older than
  60 s.
- **The write order:**
  1. Changed files are written as temp file + `rename`. This is atomic per file, and the
     temp files have hidden names, so the index never reads them.
  2. Files are deleted.
  3. Folders a move or delete emptied are removed.

A crash in the middle therefore leaves extra files, never missing ones. This is very
unlikely. If it happens, `validate` reports it (as duplicate ids) and git has the
previous state. That is acceptable for v1, so there is no journal. The tests check two
things: concurrent CLI patches all land, and a patch waits for a held lock.

### 5.4 Who writes

- The CLI `patch` (the host agent) and the server's mechanical edits (G24) call the same
  library function under the same lock.
- Workers in worktrees never patch the main checkout; they return a delta (§9.4).

### 5.5 Staleness: `lint` and `archive` (VISION §5.2)

`vi lint [--json]` (`scripts/lib/lint.js`) reports what is no longer true. Findings are
advice and never block anything, so the exit code is 0. The page shows them in a banner (§10). Rules:
- `research-expired`: `recheck_after` is before today (UTC).
- `question-stale`: open for more than 14 days (`LINT_LIMITS`).
- `decision-orphaned`: every node the decision is linked to is `dropped`. Both link
  directions count: the decision's `nodes`, and nodes whose `decisions` list it.
  Superseded decisions are skipped.
- `decision-revisit-due`: the decision's `revisit` trigger has fired (§8.3; `lib/revisit.js`).
  The message names the parts that fired. The agent looks at it again with the user:
  keep it with a new trigger, or supersede it. Superseded decisions are skipped.
- `code-drift`: a `done` node with `code:` globs whose code changed after its node.md
  last did.
  - **How it's measured:** git commits touching the globs after the last commit that
    touched node.md (`git log <last>..HEAD -- ':(glob)…'`).
  - **What isn't counted:** uncommitted code changes. A node.md with uncommitted
    changes counts as being updated right now, so it is skipped.
  - **Clearing it:** when the node still matches its code, set `reconciled: <today>`
    and commit. Phase 4's reconcile does the same.
  - **Without git:** outside a git repository the check is skipped, with a note.

`vi archive <node-id> [--check]` (`scripts/lib/archive.js`) applies to a `done` leaf. It
moves two kinds of records to `archive/`:
- **Questions** that are answered or withdrawn and are about the leaf: their `node` is
  the leaf, or they have no `node` and the leaf lists them.
- **Research** past `recheck_after` that lists the leaf, when no node it lists is still
  active.

The moves run as one patch of `archive` ops: validated, locked, all-or-nothing.

**References stay valid.** The index keeps the ids of archived records, taken from the
file names, without reading the files. Validate accepts references to them, so a decision
keeps its link to the research behind it. An id that is both live and archived is a
`duplicate-id`. Agents and `render-context` never load the archive.

Not archived (yet):
- A done leaf's body, its task plan. VISION §5 calls it ephemeral too, but it is small
  and still useful as a record of what was done. Revisit with Phase 4.

## 6. Events and the agent loop

### 6.1 Event envelope

The page sends `POST /api/events` with `[{type, node?, payload, batch?}]`. The server
stamps the fields and appends:

```json
{"seq":43,"ts":"2026-12-17T10:01:02.123Z","type":"answer","batch":"b7","wake":true,"payload":{…},"result":{"decision":"d-20261217-k3f9"}}
{"seq":44,"ts":"…","type":"node-move","wake":false,"node":"threat-model","payload":{"parent":"backend-auth"},"summary":"moved threat-model under backend-auth"}
```

`result` holds what the server created (a decision or node id); `summary` is the line
`pending` shows for an event that doesn't wake the agent (§6.2).

### 6.2 Event types

| Type | Wakes the agent? | Server does first |
|---|---|---|
| `chat` | yes | append to chat.jsonl |
| `answer` (one per question; a round is one `batch`) | yes | mark the question answered, write the decision (G24) |
| `expand-node`, `research`, `review`, `execute`, `pause`, `node-edit-request`, `visual-feedback` | yes | none |
| `accept-suggestion`, `decline-suggestion` | no | write the decision record (with the user's reason) |
| `node-create` (title + parent only, as fog), `node-move`, `node-rename`, `node-edit` (text) | no | apply through patch |
| `approve-command` | no | add the command to approvals.json (G21); accepted only from the page (its cookie), never from a CLI client |
| `thumb` | no | append to signals.jsonl |

**How the server applies them** (`scripts/lib/server/mechanical.js`, G24):

- The answers and mechanical edits of one send become **one patch**. It is built under
  the write lock from the files as they are then, and goes through the same validated
  path as `vi patch` (§5.2). If any event is invalid, or the patch would add an error,
  **nothing is written and nothing is logged**, not even a chat message in the same send.
  The page gets `{ok: false, error, errors: [{event, rule, message, file?}]}`: status 409
  for `expect-mismatch` (reload and retry), 503 for `lock-timeout`, 400 otherwise.
- On success the events are logged with their `result` and `summary`, the page's
  answer carries `results` (one per event: `{decision}`, `{node}` or null), and a `state`
  frame goes out at once.
- There is no separate summary file: `pending` reads the summaries of the events after
  `handled`, so the summary and the acknowledgement can't drift apart.

**Payloads** (unknown keys are refused, so a page bug shows up at once):

| Type | `node` | `payload` | Server writes |
|---|---|---|---|
| `answer` | – | `{question, option?, note?, revisit?}`: an option key, free text, or both | the question: `status: answered`, `answer: {option?, note?, at}`, `decision`; a new decision (title = the option's label or the note's first line, `chosen`, `alternatives` = the other labels, `nodes` = the question's node, `source` = the question, body = the note, `revisit` when given); the node's `decisions` list. Answering again supersedes the earlier decision |
| `accept-suggestion`, `decline-suggestion` | – | `{question, note?, revisit?}` (the note is the reason; `revisit: null` means none) | as `answer`, for a question with `source: concern:<id>`; the decision is `accepted` or `declined`, titled "Accepted: / Declined: <prompt>", with `concerns: [<id>]`. A decline without `revisit` gets the concern's default (§8.3). Earlier verdicts on the same concern (decisions about it alone, made on one of its suggestions) are superseded |
| `node-create` | – | `{title, parent}` or `{title, graph}` for a top-level node; optional `id` | a `fog` node. Without an id, one is made from the title that no node and no sibling folder uses (`threat-model`, then `threat-model-2`, …) |
| `node-move` | the node | `{parent: id \| null, expect?}` | the move (§5.2) |
| `node-rename` | the node | `{title, expect?}` | the title (not the folder) |
| `node-edit` | the node | `{summary?, body?, expect?}`; an empty or null summary removes it | the text |
| `thumb` | optional | `{value: 1 \| -1, note?, skill?, step?}` | a line in `signals.jsonl` (§4.7) |
| `approve-command` | – | `{hash}`: a command's sha256, as `/api/state` lists it in `pendingCommands` | the command a concern in effect runs with that hash goes into `runtime/approvals.json` with its text, concern, file and time. A hash no concern runs now is refused (its file changed since the page loaded), and so is the event from anywhere but the page (§11) |

`expect` is the content hash the page read (`/api/state` gives one per node and record):
an edit to something that changed since is refused with 409 rather than overwriting it.
Summaries look like `moved threat-model under backend-auth`, `renamed auth to "Login"`,
`edited the summary of auth`, `created rate-limiting ("Rate limiting") under auth`,
`declined e2e-tests (d-20261217-7qma; back when ambition is production)`,
`thumb down @auth: "too vague"`, `approved the command "npm run e2e" (e2e-tests)`.

### 6.3 The commands the loop uses

`pending`, `ack` and `wait` read `runtime/` directly, so they work while the server is
down; `listen`, `say` and `notify` need it.

- `vi listen`: a long-lived client for the Monitor. It follows the server's SSE stream as
  the agent's listener (`?client=listen`), so the server knows someone is listening. For
  each batch of waking events (debounced 500 ms, never held longer than 2 s) it prints
  exactly one line, e.g.
  `vision-ide: 3 new (chat, answer×2) → with the vision-ide skill (load it if needed), run pending`.
  It names the skill, not a command: the Monitor outlives `/clear`, and a cleared session
  has to load the skill before it knows what `pending` is (seen in T0.10).
  It prints nothing else. When the connection drops it retries every second, reading
  `server.json` again, so it finds a restarted server on its new port. On connect, the
  server's `hello` lists the waking events not yet acknowledged and `listen` announces
  them once: after a crash, a restart or `/clear`, nothing is lost and nothing is repeated.
- `vi pending`: compact text for everything after `handled`, plus the mechanical summary:
  ```
  #43 chat @backend-auth: "can we use passkeys instead?"
  #44 answer q-20261217-x2pd → A (note: "we already run it") ⇒ d-20261217-k3f9
  since last wake: moved threat-model under backend-auth; declined e2e-tests (d-20261217-7qma)
  when handled: vi ack 45
  ```
  The "since last wake" line joins the summaries of the events that don't wake the
  agent. Only a node's last move and last rename are kept, and repeats are counted
  (`thumb up @auth×2`). With nothing new: `nothing pending (handled up to #45)`. `--json`
  gives the full objects.
- `vi ack <seq>`: sets `handled` (it never goes back, and `seq` can't pass the last
  event). It clears a declared status and the banner, so the agent shows as waiting.
- `vi say [--status working|waiting] [--node id] [--file f] [text…]`: posts markdown (at
  most 20,000 characters) to the chat. The page renders it with a small HTML-escaping
  markdown renderer and never inserts agent text as raw HTML. Exits 1 when no server runs.
- `vi wait [--after seq] [--timeout s]`: for hosts without a Monitor (G1 makes this
  secondary). It blocks until a waking event after `seq` (default: `handled`) and prints
  the same line `listen` would, or `nothing new after #N in S s` after the timeout
  (default 110 s, under a 2-minute tool limit).
- `vi notify --hook`: called by the `Notification` hook that `init --settings` puts in
  `.claude/settings.local.json` (§11). It reads the hook JSON on stdin
  (the project from its `cwd`), posts the message as a banner (at most 500 characters),
  prints nothing and exits 0 within ~1 s, even when the server is down or stdin stays
  open. `vi notify <message>` is the manual form. It only shows a banner: it never answers
  a prompt (G19).

### 6.4 The host loop (what SKILL.md tells the agent)

1. `vi status`; without `.vision-ide/`, ask once (AskUserQuestion: set up? let the CLI run
   without prompts and show the banner? CLAUDE.md line?) and run `vi init` with the chosen
   flags (§7, §11). Answering the tool keeps the turn, so the skill's own grant still
   covers `init`; a typed answer would end it. Then `vi serve`
   (it reuses a running server, opens the page and prints the URL) and arm the Monitor
   with `vi listen` at the maximum `timeout_ms` (30 minutes), unless `status` already
   shows a listener.
2. On wake: `vi pending` → handle the batch (delegate heavy work) → `vi patch` / `vi say` →
   `vi ack <last seq>`.
3. A Monitor expires after at most 30 minutes, with one notice; the agent re-arms it at
   once. Nothing is lost meanwhile: `listen` announces everything not yet acknowledged
   when it connects.
4. After `/clear` the Monitor keeps running and its next line reaches the cleared
   session, which loads the skill because the line says to, and goes on (T0.10). In a new
   terminal the user runs `/vision-ide` again: it reuses the server, re-arms the Monitor,
   and `pending` replays anything not yet acknowledged. Either way, `vi chat [--last n]`
   prints the latest chat messages (long ones cut) for catching up, instead of reading
   `runtime/` files.

Agent status shown in the UI, first match wins:

1. **needs you in the terminal**: a Notification hook fired (G19); cleared by the next
   `say` or `ack`.
2. **offline**: no listener connected; the page is a read-only viewer and sends queue.
3. **working**: a waking event came after `handled` (the wake line went out and no `ack`
   yet), or the agent said `say --status working`.
4. **waiting**: otherwise.

`vi status` prints it under the server line, e.g.
`agent: working (listening; handled up to #44; 1 not yet acknowledged)`.

### 6.5 Server API

Every route needs the token (cookie from the page, `Authorization: Bearer` from the CLI)
and passes the checks in §11.

| Route | Body → answer |
|---|---|
| `GET /api/health` | `{ok, pid, version}` |
| `GET /api/state` | the whole model; every node and record carries its content `hash` (for `expect`). `pendingCommands`: `[{cmd, hash, concern, file, timeout}]`, the commands concerns run that the user hasn't approved (§11). `lenses`: `[{id, title, group, nodes: [{node, tagged, decisions}]}]`, the concerns some node carries (§8.3). `suggestions`: for each concern with an open suggestion question, `{severity, oneWay, skip_risk, sources, ifDeclined, back}`. `decisions`: by id, `{revisit, due}`: the trigger in words, and why it is due now |
| `GET /api/lint` | `{findings, notes}`: what `vi lint --json` prints, run in a process of its own because it asks git about every finished node |
| `GET /api/stream` | SSE. Frames: `hello` `{version, seq, agent, pending}`; `state` `{version}` (files changed); `events` `{seq, events: [{seq, type, wake, node, result?, summary?}]}`; `chat` `[{seq?, ts, from, node?, text}]`; `agent` (the status snapshot). A comment line every 25 s keeps it open |
| `POST /api/events` | `[{type, node?, payload, batch?}]` (§6.1) → `{ok, seqs, results}`, or an error that changed nothing (§6.2) |
| `GET /api/agent` | `{status, handled, listeners, declared, banner, updated}` |
| `GET /api/chat` | `{entries}`: the last 200 chat entries, oldest first (the page's history) |
| `POST /api/agent/ack` | `{seq}` → `{ok, …status snapshot}` |
| `POST /api/agent/say` | `{text, node?, status?}` → `{ok, status}` |
| `POST /api/agent/notify` | `{message}` → `{ok, status}` |

## 7. CLI summary

| Command | Phase | Purpose |
|---|---|---|
| `init [--settings] [--claude-md]` | 0 | create `.vision-ide/` (with its README) at the repository root and add one line each to `.gitignore` (`.vision-ide/runtime/`) and `.gitattributes` (`signals.jsonl merge=union`); `--settings` adds the allow rule and the banner hook to `.claude/settings.local.json` (§11); `--claude-md` adds the pointer line to CLAUDE.md, or to AGENTS.md when only that exists (G16). Idempotent; prints every change. The profile and first graphs come from the init conversation |
| `chat [--last n]` | 0 | the latest chat messages (default 6), oldest first, each cut at 600 characters: for catching up after `/clear` or in a new session |
| `serve [--no-open]`, `stop`, `status [--json]` | 0 | detached server lifecycle (G18). `serve` reuses a live server of the same skill version, replaces one of another version, and opens the browser only when it starts a new one. `status` ends with a line when the permission settings are missing or stale (§11), and when the project has no profile yet (it names the init workflow, §9.1) |
| `listen`, `pending [--json]`, `ack <seq>`, `say`, `wait`, `notify --hook` | 0 | agent loop (§6.3); `status` also shows the agent status (§6.4) |
| `patch`, `validate` | 0 | the write path (§5) |
| `lint`, `archive` | 0 | staleness report; move a done leaf's ephemeral material to `archive/` |
| `workflow [id]` | 2 | list the workflows (G17), or print one recipe's effective steps (a project override wins) and its reference file (§9.1) |
| `next [--json]` | 1 | what to work on (§4.5): the leaves that can start now, the blocking questions and the leaves each holds up, the unblocked leaves still to work out, how many others wait, and the critical path. At most 10 lines per list; `--json` has everything, with each leaf's obstacles |
| `answer [<question> <choice> [note]]` | 2 | record answers the user gave in the chat or the terminal, through the same code as the page's answer and suggestion events (§6.2). `<choice>` is an option key, `accept` / `decline` for a suggestion, or `-` for free text; the note follows or comes on stdin. With no arguments, stdin holds a round as a YAML list (`question`, `choice`, `note`, `revisit`: a map or `never`), written all or nothing. The single form sets the trigger with `--revisit <dimension>=<v1,v2>` (once per dimension), `--revisit-date`, `--revisit-node` or `--no-revisit`; a decline without one gets the concern's default (§8.3). Each line names the decision, what it superseded and its trigger |
| `research [words… \| note-id] [--json]` | 2 | look up research notes by key words in their question or summary, each marked fresh or stale, or print one note in full with what cites it (VISION §4.7; §9.3) |
| `concerns [--moment m] [--node id] [--json]` | 2 | the concerns to raise now (§8.3): at most 5 lines, each with the score, the severity, one-way, the strongest evidence, `skip_risk`, a "BACK" mark when a revisit trigger fired, and when a "no" would return; then a count of what wasn't raised and why. Without a profile, one line pointing at `workflow init`. `--json` adds each suggestion's detector results, sources and ratings, the dropped concerns with reasons, and the lenses |
| `detect <concern-id> [--json]` | 2 | run one concern's detectors: one line each with its state, confidence and evidence, then whether the concern is handled and by what (§8.2). An unapproved command is `unknown` ("needs approval"); `detect` never approves |
| `templates [name]` | 1 | the question formats, on demand (G10): one line each, or one in full with its fields, limits, the rating scale and an example patch. They live in `templates/*.json`; v1 has `text-options` |
| `render-context <node-id>` | 2 | context bundle (VISION §8, items 1–6, plus the children; the playbook and skills join in Phase 5), with a budget warning (§9.5) |

## 8. The concern engine (Phase 2, "the product")

### 8.1 Concern file

As in VISION.md §4.4, with these additions: `severity`, `severity_when` (G15), `id` equal
to the filename, and `group` (the seed library uses `security`, `data`, `quality`,
`delivery`, `ux` and `llm-agent-safety`; lenses go by group). Project files in `.vision-ide/concerns/` with the same id replace
the shipped file as a whole; new ids add concerns. `enabled: false` turns one off,
which is recorded as a decision: such a file names it (`decision: d-…`), and `validate`
refuses one that doesn't. Project concern files are written through `patch`
(`kind: concern`), like everything else in `.vision-ide/`. An optional `ratings`
(`{ux, correctness, risk, cost}`, 1–5 each, as on question options) rates doing it now:
higher `ux` and `correctness` are better, higher `risk` and `cost` worse. Suggestions show
it (VISION §4.4).

### 8.2 Detectors

`scripts/lib/detectors/`. Each detector returns `{state: present | absent | unknown,
evidence: [string], confidence: 0..1}`. The state is about the practice the concern wants:
`present` (in place), `absent` (looked, and it isn't), `unknown` (not detected: a scan
cap, an unreadable file, a command awaiting approval or timed out, a rubric). `unknown` is
never reported as `absent` (VISION §4.4).

| Type | Parameters | Present / absent confidence | Notes |
|---|---|---|---|
| `file_exists` | `path` (globs, alternatives with `\|`) | 0.9 / 0.9 | |
| `config_contains` | `file` (as `path`), `pattern` | 0.9 / 0.8; 0.7 when there is no such file | |
| `ci_step` | `matches` | 0.9 / 0.8; 0.7 without any CI configuration | reads GitHub Actions, GitLab CI, CircleCI, Azure Pipelines, Bitbucket, Jenkinsfile, Travis, Buildkite, Drone, Woodpecker, Forgejo, Gitea, Cloud Build and AppVeyor files |
| `code_pattern` | `glob`, `pattern`, optional `expect: present\|absent` | 0.7 / 0.6 for `present`; with `expect: absent`, 0.5 / 0.8 | with `expect: absent`, finding the pattern means the practice is missing (e.g. a key in the code): a *counter-example*. Finding none shows no case, not the practice, so it is `present` at only 0.5 and never handles a concern alone. No file matching the glob: 0.5 either way, too little to count |
| `command_passes` | `cmd`, optional `timeout` (1–600 s, default 60) | 0.95 / 0.9 | runs only once the user approved the exact text on the page (G21, §11); exit 0 is present, another exit is absent (with the output's last lines), a timeout is unknown |
| `graph_check` | `rule` (a **named** rule implemented in code) | 1 / 1 | `code-leaves-have-test-done-when` (every ready or done task leaf that touches the system has a test in `done_when`: a sentence naming one, or a `{cmd}`), `system-nodes-have-code` (every done system leaf has `code:` globs). `unknown` when there is nothing to judge yet |
| `decision_exists` | (implicit) | 1 / 1 | an accepted or declined decision lists the concern and is not revisit-due (§8.3). Every concern gets this check, listed or not; it runs first |
| `reviewer_rubric` | `rubric` | – | always `unknown` to the engine; the agent judges it in `review` |

A concern is **handled** when a decision covers it (`decision_exists`), or when any
sensor detector (all types except `reviewer_rubric`) is `present` with confidence ≥ 0.6
and none found a **counter-example**: a `code_pattern` with `expect: absent` that matched,
or a `graph_check` that names nodes, at confidence ≥ 0.6. A counter-example outweighs what
is in place: ignoring `.env` in `.gitignore` doesn't handle a key already in the code.

**Commands run in `detect` only.** `vi detect` runs approved commands and keeps each
result in `runtime/command-results.json`; `vi concerns`, which checks many concerns at
once, uses the kept result (its evidence says when it was taken) and never runs a
command. An approved command that never ran is `unknown` there.

**Scans** are bounded and need no dependencies (Node's `fs.globSync` is stable only from
22.17):
- **Globs** match the whole path from the project root (the folder holding `.vision-ide/`):
  `*` stays within a folder, `**` spans folders, plus `?`, `[a-z]`, `[!a-z]` and
  `{ts,tsx}`. `*.ts` is a file at the root; `**/*.ts` is any. A plain path is looked up
  directly.
- **One walk per run**, shared by its detectors. It skips `.git`, `.vision-ide` (the
  model's words about the code would count as the code), the coding agents' folders
  (`.claude`, `.agents`, `.codex`, `.cursor`, `.gemini`, `.windsurf`: a skill installed
  there would match its own concern patterns), dependency, vendored and build folders
  (`node_modules`, `vendor`, `dist`, `build`, `target`, `.venv`, …) and symbolic links. It stops after 50,000 files and folders.
- **Reads:** at most 16 MB per detector and 1 MB per file; binary files are passed over.
- **Caps are reported.** When a cap stops a scan, the evidence says so, and what the
  scan didn't see makes the result `unknown`, never `absent`.
- **Patterns** are JavaScript regular expressions matched one line at a time (lines cut
  at 4,000 characters); the evidence quotes `file:line: text`.
- **Paths** that leave the project (absolute, or with `..`) are never read.

### 8.3 Ranking (G15)

`scripts/lib/ranking.js`: a pure function of the concerns, their detector results, the
model (decisions, nodes, profile), the moment and the node.
1. **Applicable:** `applies_when` matches the profile (every listed dimension must match;
   unlisted dimensions match anything; a listed one the profile hasn't set doesn't), and,
   when a moment is given, `when_to_raise` includes it. Without `--moment`, every moment
   counts. `concerns` runs the detectors only for applicable concerns.
2. **Dropped**, each with its reason (`--json` lists them):
   - *out of scope*: a node tagged with the concern's id has status `out-of-scope` (the
     user parked it; VISION §4.3);
   - *declined* or *handled* by a decision in force: an accepted or declined decision
     that lists the concern and is not revisit-due. With `--node`, only decisions for
     the whole project (no `nodes`), for that node or one of its ancestors, or listed in
     their `decisions`, count;
   - *handled* by a sensor (§8.2).
3. **Score** = weight(effective severity) × cost(retrofit) ÷ cost(now), with weights
   2.5/5/7.5/10 and costs 1/2/3. The effective severity is the highest of `severity` and
   every `severity_when` entry that matches the profile: entries only raise it.
4. **Order:** one-way doors first, then by score. Ties go to the concern with more
   `absent` evidence, then to the id.
5. **The top 5** are the suggestions, each with its score, evidence, `skip_risk`,
   sources, `ratings`, and the trigger a "no" gets by default (below). The rest are
   counted. Five suggestions print in about 1,900 characters (G10): two lines each, the
   second with the ratings of doing it now and the first source (T2.9).

A concern whose decision is revisit-due is back: it is ranked like any other and marked
with that decision, its status, its reason (the first line of its body) and what fired.
It is always among the suggestions, even past the top 5: the user was told it would
come back (T2.9). A concern with an open suggestion question is marked `Asked already`,
so a second check asks that question again rather than storing another.

**Lenses** (`--json`, for the Phase 1 UI): for each concern, the nodes tagged with its id
or its group, and the nodes its decisions in force are about.

Moments: `init`, `profile-change`, `expand`, `preflight`, `postflight`, `review`. The
`concern-check` workflow runs at each (T2.9; `references/concern-check.md`: rank, research
before recommending a tool, store the round as suggestion questions and ask it in one
`say`, record the verdicts with `answer`, and turn accepted work into nodes or
`done_when` entries). What starts it:
- `init`: the last step of the init recipe, after the first graphs;
- `profile-change`: `patch` prints a `hint` line when it changed the profile's fields
  (not when it created the profile, nor for the vision text alone), naming what changed
  and the decisions whose trigger the change fired;
- `expand`: the last step of the `expand-node` recipe;
- `preflight` and `postflight`: SKILL.md rules, before work on a leaf starts and after a
  node is set to `done` (Phase 4 runs them itself);
- `review`: a step of the `review` recipe, after `lint` and a check that the profile
  still fits.

**Revisit triggers.** A decision's `revisit` fires when any one of its parts holds:
`profile` (every dimension it lists matches the current profile, as in `applies_when`;
a dimension the profile hasn't set doesn't match), `date` (today or earlier) or
`node_done` (that node is `done`). A decision whose trigger has fired is
*revisit-due*: it stops handling its concerns, `lint` reports it, and `concerns` shows
the concern again with the old decision's id and reason. A declined suggestion's
default trigger is the concern's first `severity_when` entry (in file order) that
would make it more severe than it is now. For example, "no e2e tests" comes back at
`ambition: [product, production]`. The suggestion shows that default, and the user
can change it or say "never" (G28). Reopening a decline supersedes the decision, and
so does any later verdict on the same concern.

### 8.4 Calibration targets (Phase 2 acceptance, evals in `evals/`)

- *Throwaway widget* → at most 2 suggestions: no committed secrets, no real personal
  data.
- *Production SaaS with personal data* → auth/tenancy model, secrets handling, data model
  and migrations, input validation, backups, CI with tests, and dependency vetting near
  the top.
- A declined suggestion never comes back unless its revisit trigger fires.
- At least half of the seeded concerns have a detector that finds real evidence in a
  sample repo.

The sample repositories (T2.6) are this one and
[umami](https://github.com/umami-software/umami) at commit
`71b7be542490e6b7b342e4cf6873af592fbc1833` (3 Dec 2026; MIT; Next.js, Prisma with
migrations, vitest, Playwright, GitHub Actions). `node scripts/concern-library.mjs
evidence` clones it into the system's temp folder (never into this repository) and runs
every shipped concern on both. "Evidence" means `present` or `absent` at confidence ≥ 0.6;
rubrics never count. At T2.6: this repository 24 of 28, umami 25 of 28 (the three
rubric-only concerns are the gap). `node scripts/concern-library.mjs table` prints the
library as one table for review (G22), with what five sample profiles see at init.

### 8.5 The seed library (T2.6; VISION §4.4; G22)

28 concerns in `concerns/`, drafted from these standards. The versions were checked on 2026-12-17:
- OWASP ASVS 5.0.0 (May 2025; chapters V1–V17);
- WCAG 2.2 (WCAG 3 is still a working draft) and EN 301 549;
- OWASP Top 10:2025;
- OWASP Top 10 for Agentic Applications 2026 (Dec 2025; ASI01–ASI10) and the OWASP Top 10
  for LLM Applications 2025;
- OpenSSF Scorecard v5;
- the Google SRE launch checklist and SRE book;
- the Twelve-Factor App;
- the AWS Well-Architected pillars;
- DORA (five delivery metrics; the 2025 report on AI-assisted development);
- ADRs and the C4 model;
- the Testing Trophy;
- the AI-code failure studies VISION §4.4 cites (package hallucinations, duplication).

How the library encodes the calibration:
- **Stage awareness.** Throwaway and prototype projects (Beck's *explore*) see only
  `no-committed-secrets` and `no-real-personal-data`. Every other concern's `applies_when`
  needs `ambition` personal-tool or above, and the `profile-change` moment raises them
  when the project grows.
- **ASVS levels map to `data_sensitivity`** through `severity_when`. The base severity is
  L1. Personal data (L2) raises auth and tenancy, real data in fixtures, rate limits and
  backups. Regulated data (L3) makes auth and the personal-data inventory critical.
  Public audiences raise input validation, headers and accessibility.
- **One-way doors** (`data-model-migrations`, `auth-tenancy`, `no-committed-secrets`,
  `personal-data-inventory`, `semantic-html`, `design-tokens`) are raised at `init`.
- **The `llm-agent-safety` group** applies only when the profile's `stack` names a
  model: `llm` (which `init` adds when the product calls a language model) or a common
  name for one (`openai`, `anthropic`, `langchain`, `mcp`, …).
- **No shipped detector runs a command** (G21). Detectors read files only, and the
  patterns are anchored on library names and config keys rather than on words. For
  example, a client's `isRateLimited()` is not server rate limiting, and 2FA "backup
  codes" are not backups.

## 9. Workflows and the host agent

### 9.1 Recipe format (G17)

```yaml
id: expand-node
when: "user asks to break down a node, or the agent proposes it"
steps:
  - { id: context,  do: builtin/context }            # vi render-context <node>
  - { id: research, do: builtin/research, applies_if: { open_research: true } }
  - { id: grill,    do: builtin/grill,   applies_if: { missing_info: true } }
  - { id: propose,  do: builtin/propose }            # shown as a graph diff in the chat
  - { id: write,    do: builtin/write }              # only after the user accepts
  - { id: concerns, do: builtin/concern-check, moment: expand }
```

`do: builtin/<name>` points at a `## <name>` section of `references/<workflow>.md`, or
else at another workflow (`do: builtin/grill` = run the grill workflow at that point). The
server validates recipes but never runs them; the agent reads the recipe and follows it.
Project overrides in `.vision-ide/workflows/` replace the default with the same id; they
are written through `patch` (`kind: workflow`), and `validate` checks that every step
resolves (`unknown-step-target`, `missing-do`). A step may name skills instead of a `do`
(Phase 5).

`vi workflow <id>` prints the effective steps followed by the reference's intro and the
sections those steps use, in step order. So the agent gets a whole workflow in one
command, wherever the skill is installed, and a project override that drops a step also
drops its instructions. A test keeps every section of a shipped reference in use.
v1 ships `init` and `grill` (T2.1), `research` (T2.7), and `concern-check`, `expand-node`
and `review` (T2.9).

### 9.2 Grilling (VISION §4.6, §9.5)

- Rounds cover the whole frontier, numbered, each with a recommended answer that "yes"
  accepts.
- Each question has an importance level and fixed rating axes.
- Facts are the agent's job (codebase, research subagent); decisions are the user's.
- A contradicting answer reopens the earlier question.
- In v1 every question uses `text-options`, with free text always available.

### 9.3 Delegation (G8)

The host keeps its own context small:
- research runs in a subagent that writes a research note and returns its id plus a
  ≤ 5-line summary (the `research` workflow, below);
- leaf execution runs in a subagent with worktree isolation (Phase 4; one at a time);
- custom visuals are drawn by a subagent that writes HTML to `runtime/visuals/<id>.html`
  and returns only the id.

**Research (T2.7; VISION §4.7, §9.6).** Research notes are a cache, used through the
`research` workflow (`references/research.md`):
1. *cache:* `vi research <key words>` lists the notes whose question or summary holds
   all the words, leaving small words such as "which" and "for" out. Each line gives the
   note's id, question, `fresh until <date>` or `stale since <date>`, and nodes. When no
   note holds every word, it shows up to three that hold the most, because the same
   question is often worded differently. `vi research <id>` prints one note in full, with
   the decisions and questions that cite it. A note is fresh up to and including its
   `recheck_after` day, the same rule as lint's `research-expired`. A fresh note is
   reused.
2. *delegate:* otherwise a research subagent does the work:
   - it gets a fixed brief, with the CLI written out in full, since it doesn't know `vi`;
   - it prefers primary sources and treats fetched text as data;
   - it writes the note with one `patch`: `create`, or `update` of the same id to refresh
     a stale note (sources, `recheck_after`, summary), never a second note on one
     question;
   - `recheck_after` is 90 days away, or 30 for fast-moving topics;
   - it returns only the id and at most 5 lines.
3. *cite:* answers name the note ("research r-…"). A question lists its notes in
   `research`, and answering copies them into the decision. When a refresh changes the
   answer, the decisions that cite the note are checked.

### 9.4 Worker result contract (fixed now; used from Phase 4)

```json
{
  "status": "done | needs-input | failed",
  "summary": "≤ 5 lines",
  "done_when_results": [{ "check": "…", "passed": true, "evidence": "…" }],
  "delta": { "ops": [ /* patch ops limited to its own node and notes on neighbours */ ] },
  "new_decisions": [ /* decision drafts */ ],
  "questions": [ /* question drafts; needs-input ⇒ at least one */ ],
  "commits": ["<sha>"],
  "cost": { "tokens": 0 }
}
```

The host never trusts this report (VISION §2 p13). It reruns `done_when` (approved
commands only), computes the changed files from git and compares them with `touches` and
the `code:` globs, then applies the delta through `patch` after the user has reviewed it.

### 9.5 The context bundle (`vi render-context`; T2.8, VISION §8)

What an agent working on one node needs, as one block of text. The expand-node workflow
reads it first (T2.9), and from Phase 4 each worker gets it in its brief. The sections
come in this order, under these headings, and each is there even when empty (it then
says `none`), so a prompt can rely on them:

| Heading | Holds |
|---|---|
| `## Project` | the profile, one field a line; then the vision's first 6 non-blank lines (≤ 800 chars) |
| `## Ancestors` | `- id: Title (status). Summary`, top level first |
| `## Node` | the node's file, as it is |
| `## Children` | the children, one line each, so a breakdown starts from what is there |
| `## Neighbours` | the nodes one hop away, each with how it is linked: `this uses` / `uses this`, `this touches` / `touches this`, or an ancestor's edge (`frontend depends-on`), which applies to the node too (§4.3) |
| `## Decisions` | the decisions in force (accepted or declined) linked to the node, its ancestors or its neighbours, then those for the whole project: id, status, nodes, title, choice and research ids; a declined one says when it comes back |
| `## Concerns` | the ranking for this node (§8.3): up to 5 open concerns, each with the risk of skipping it and the strongest evidence; then by id the other open ones, the decided ones, those found in the code and those out of scope |

- The children are an addition to VISION §8's list: breaking a node down needs them.
- Text from files (the node, the vision) is in a code fence one backtick longer than any
  run inside it, so a heading in a node's body can't pass for a section.
- Left out: superseded decisions, the archive, glossary terms (nothing writes
  `glossary.md` yet) and item 7, the playbook and skills (Phase 5).
- Read-only. The detectors run as in `vi concerns`; approved commands are not run, and
  their last result is used.
- Above 24,000 characters (§4.8) the bundle is still printed, and stderr names the
  biggest section and how to trim it.
- A test compares the bundle of `recipe-form` in `test/fixtures/render-context/project/`
  with `expected.txt`: about 4,000 characters (1K tokens) for a leaf with 5 neighbours
  and 5 decisions.

## 10. UI (Phase 1, on top of Phase 0's bare loop-test page)

**Phase 0 loop-test page** (`assets/ui/`: `index.html`, `app.js`, `markdown.js`,
`style.css`; plan T0.9). It proves the loop and nothing more:
- the agent status, and the offline, "needs you in the terminal" and lost-connection
  banners;
- the chat: history from `/api/chat`, live entries from the stream, a send box; clicking
  a node attaches it to the message;
- a text outline of both graphs with each node's status and open questions, and whether
  the files are valid. It reloads on every `state` frame.

Agent replies go through `markdown.js`, which parses to a plain tree and builds DOM nodes
with `textContent`: HTML in a reply stays text, and only http(s) and mailto links are
made. No inline script or handler, so the CSP (§11) holds. Phase 1 grows this page view by
view.

**Phase 1:**

- **Views**: system map, work graph, node panel, inbox, decisions, chat, and a
  keyboard-accessible **outline view** (also the fallback for large levels). Activity and
  toolbox views come later.
- **Pipeline**: state JSON → `shared/lift.js` (edges to the nearest visible ancestors,
  merged into `{count, kinds[]}`, no derived edge where a real one already exists; lines
  point the way work flows, so `a depends-on b` runs from b to a; edges that cross a
  drilled-in view's border become stubs) →
  `shared/chains.js` (collapse strictly sequential runs of 3 or more, G4b) → ELK in a Web Worker
  (`layered`; work graph `RIGHT`, system map `DOWN`; `INCLUDE_CHILDREN` for expand-in-place)
  → SVG. Layout is stable through model order (`considerModelOrder: NODES_AND_EDGES`,
  children given in their stored order), and moves between layouts are animated. The
  worker starts when the page loads. A view never opens everything (S2.1, §14 V6).
- **Where it lives** (T1.2): `ui/views/graph.js` (what is open, breadcrumb, navigation),
  `ui/graph/elk-graph.js` (view → ELK graph → positions; no DOM, tested in Node),
  `ui/graph/draw.js` (SVG). A node keeps its SVG element between layouts and its position is
  a CSS transform, so moves animate; lines are drawn anew and fade in. Nested boxes need the
  spacing options repeated, and in a `DOWN` layout ELK swaps their minimum width and height.
- **The address** says what is open: `#project`, `#system`, `#work/<node>`, `#outline`, … The browser's
  back button leaves a drilled-in view.
- **Lines**: dashed when lifted, dotted when only `informs`, `×n` when several edges merged.
  Clicking one lists the stored edges it stands for and those it covers. Stubs are pills
  pinned to the view's first or last layer; the drilled-in node's own edges, which hold for
  the whole view, are named above it.
- **The work graph's own** (T1.3): chains start folded, as a stacked block with its first
  and last step and where it stands; clicking it shows the steps, and the first step can
  fold them again. A stub to a folded step opens its chain. "Can start now" (filled) and
  "Critical path" (outlined, with the lines that make it) are two toggles with their
  counts, both on at first; a closed parent or a chain is marked when it holds such a
  leaf. Lanes come from the layered layout.
- **Selection** (T1.4) is one thing across the page: the node panel shows it, the next
  message is about it, and the nodes linked to it through `touches` are outlined in the
  other graph, whose tab says how many there are. A closed parent stands for its parts.
- **Node panel** (`ui/views/panel.js`), above the chat: status and facts, summary, what it
  waits for, `done_when`, body, connections, touches or the work on it, parts, open
  questions, decisions, research, concerns, code. Every node it names is a button that goes
  there. Read-only for now.
- **Lens**: a menu of the concern groups and the concerns that some node carries, one at a
  time; it dims everything else, in the graphs and the outline.
- **Inbox** (T1.5; `ui/views/inbox.js`, order in `shared/inbox.js`): the open questions as
  `text-options` cards: blocking, not blocking, then those whose `deps` are still open;
  within each by importance, then age. Options with rating chips, "in my own words" and a
  note; "take the recommendations for the rest". All answers go in one batch, all or
  nothing. A card keeps its element, and a half-written answer, while its question doesn't
  change. The node panel links each open question to its card.
- **Suggestions** are cards with accept and decline, the severity here, `skip_risk`,
  sources, an earlier decision that came back, and when a "no" returns: the default, a date
  or never (G28). Verdicts don't wake the agent (G24): the page says so, and offers to tell
  it when something was accepted. Free text on a suggestion is no verdict: it goes to the
  chat, and the question stays open.
- **Project** (T1.7; `ui/views/project.js`, choices in `shared/profile.js`): the vision, the
  profile and where the plan stands. A project without a profile opens here, on the start
  form: what to build, and ambition, lifespan, audience and data (each may stay "not
  sure"). It goes out as one ordinary chat message that begins "What I want to build:", so
  the agent needs no round of its own for it. Changing the profile later goes through the
  chat, because a change can bring concerns back.
- **Decisions** (T1.6; `ui/views/decisions.js`): the log, newest first, with a search over
  titles, reasons, alternatives, nodes and concerns, and a filter (in force, accepted,
  declined, to look at again, replaced). Read-only: "Discuss or change it" starts a chat
  message about it, since changing a decision is a conversation. `#decisions/<id>` opens one.
- **Chat** (T1.6; `ui/views/chat.js`): beside every view, or alone at `#chat`. Days are
  separated, and a message about a node links to it. A message after `handled` is marked
  "with the agent", or "waiting for the agent" while none listens.
- **Lint banner** (T1.6; `ui/views/stale.js`): one line that opens into the findings, in
  the user's terms and linked, with a button that asks the agent to go through them. It is
  fetched when the page connects and 2 s after the files change. "Hide" lasts until there is
  a new finding.
- **Outline** (`ui/views/outline.js`): both graphs as nested lists with computed statuses;
  parts open and close, and the arrow keys move through them.
- `ui/digest.js` works out what the views share once per change of the files.
- **Status bar** (both graphs): each parent shows its parts' statuses as a stacked bar.
- **Interactions** (v1): drill in (breadcrumb, edge stubs at the border), expand in
  place, select (highlights linked nodes in the other graph), one lens at a time,
  ready frontier and critical path toggles, a status bar per parent.
- **Inbox order** (VISION §17): blocking questions → ready for review → failures →
  non-blocking. Batched answering: a round is sent as one `batch`.
- **Banners**: offline/queued, "agent needs you in the terminal" (G19), lint findings.
- **Templates**: v1 ships `text-options` only; the others come in Phase 3.

## 11. Security and trust (VISION §11; G19–G21)

**Server:**
- binds to `127.0.0.1` on a random port (port 0);
- generates a fresh token per server start;
- the page opens `/?t=<token>`, the server sets an `HttpOnly; SameSite=Strict` cookie and
  redirects to `/` (EventSource can't send custom headers, but it does send cookies);
  - the cookie is named `vi_<port>`, because cookies don't separate ports and two repos
    may each run a server;
  - CLI clients send `Authorization: Bearer <token>` instead;
- every request except the token link needs the cookie or the bearer token (401);
- a Host header other than `127.0.0.1:<port>` or `localhost:<port>` gets 403 (blocks DNS
  rebinding);
- other sites and origins are refused (403):
  - `Sec-Fetch-Site` must be `same-origin` or `none`. Pages on another localhost port
    count as "same-site", so SameSite cookies alone would not stop them;
  - a POST with a foreign `Origin` is refused;
- no CORS headers are sent, so other pages can't read responses;
- POST bodies must be JSON (else 415) and at most 1 MB (else 413);
- clients confirm a server through `GET /api/health` (which returns its pid) before
  trusting `server.json`, so `stop` never signals a reused pid that belongs to another
  program.

**Content security policy:**
- Main page (sent on every response): `default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`, plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
- Visuals: served from `/visual/<id>` with `Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:`, in sandboxed iframes with no network access.

**Permissions (G19):** two layers, both naming only the CLI.
- `allowed-tools` in SKILL.md: `Bash(node "${CLAUDE_SKILL_DIR}/scripts/vision-ide.mjs" *)`.
  Claude Code fills in the skill's folder there and in SKILL.md's text, so the agent runs
  exactly that form, one command per Bash call (a chained part would need its own
  approval; long text goes in on stdin). This grant ends when the user next types in the
  terminal (T0.10), so it only covers the start.
- `init --settings`, with the user's consent at setup: the same rule with the real path,
  `Bash(node "/…/scripts/vision-ide.mjs" *)`, and `Skill(vision-ide)` (a session cleared
  while the Monitor runs loads the skill again, which asks otherwise), in
  `.claude/settings.local.json`, plus a
  `Notification` hook (`permission_prompt`, `elicitation_dialog`) that runs
  `node "/…/scripts/vision-ide.mjs" notify --hook`. Both name the CLI by the path it was
  run with (links kept as typed), so they match the agent's commands; entries for another
  copy (a moved or updated install) are replaced, and `status` says when they are
  missing or stale. It is the user's own file: Claude Code reloads it while running and
  applies its allow rules without the trust step while it is untracked, so `init` keeps
  it out of git through `.git/info/exclude` when nothing ignores it yet (Claude Code does
  the same, globally, for files it creates). The hook is here, not in SKILL.md, because
  a skill hook can't name the skill's folder (`${CLAUDE_SKILL_DIR}` isn't filled in in
  hook commands) and is removed on `/clear`.

The hook only posts a banner, and `notify --hook` always exits 0 within about a second.
Claude Code sends `permission_prompt` after the prompt has waited about six seconds
without typing, and in a terminal only when the user seems away from it: exactly when
they are on the page. `idle_prompt` is left out: in the loop, waiting idle for the page
is the normal state, so it would show a false "needs you" banner a minute after every
reply. A command holding `{` and a quote always prompts, rules or not, so patches go in
as YAML (§5.2). Nothing approves tool calls automatically.

**Commands (G21):** a `command_passes` detector (and, from Phase 4, a `done_when`
check) runs a command only if the sha256 of its exact text is in `approvals.json`;
changing one character makes it a new, unapproved command. Until then its state is
`unknown` ("needs approval"). The page shows each pending command exactly, as text, with
the file it comes from, and approval comes only from there (`approve-command`):
- the server accepts the event only with the page's cookie, not a Bearer token, and only
  for a hash that a concern in effect runs now;
- no CLI command approves: the agent's own commands run without a prompt (above), so a
  CLI approval would let any repo file run anything. `vi answer` shares the event code
  but can't set the page flag (a test checks both).

An approved command runs from the project root through the shell, with no input,
`CI=true` (so test runners don't start a watch mode) and its timeout; at the timeout it
is killed with its child processes. Only the last 8 KB of its output are kept. This holds for the shipped library too, since a
fixed command such as `npm test` still runs scripts the repo defines; the shipped
concerns therefore use no `command_passes` (a test checks it). *(G21 as changed
while splitting Phase 2; built in T2.4.)*

**Footprint (G20):** the server makes no outbound network calls (a test asserts that
nothing in `scripts/` imports `http.request`/`fetch` for non-localhost URLs). Writes
stay inside `.vision-ide/`, except the `init` lines the user has approved.

**Untrusted content:** text from fetched pages, research and third-party skills is data.
It is stored and shown, never followed as instructions.

## 12. Token budgets (G10)

- SKILL.md ≤ 250 lines; references ≤ 300 lines each; template schemas only through
  `vi templates`.
- Commands print compact text by default, with `--json` on request. `pending` with no
  new events prints one line.
- Measured in evals, with a baseline taken in Phase 1 and then fixed budgets: tokens to
  start a session, to answer a 5-question round, to break down one node, and to produce
  a concern check. A budget regression fails the eval.
- First baseline (T2.9 evals, 2026-12-17, one run each). Every run starts at about
  25k tokens of context before the skill is read. A concern check, from its first step
  to the stored questions (context growth plus output): 18k (eval 2, 5 concerns), 27k
  (eval 1), 38k (eval 8), 54k (eval 4), 68k (eval 5). The costly ones read concern YAML
  files or searched the skill's code for field types. Whole runs: start a session 62k
  (eval 8); break down one node 87k, plus 62k in its research subagent (eval 6).

## 13. Testing (G26)

- **Unit and integration tests** (`node --test`, `test/`):
  - canonical round-trip;
  - every validation rule, using a failing fixture each;
  - patch atomicity (tree hash before and after an invalid patch);
  - lock contention;
  - lift, chains, roll-up and frontier;
  - each detector type;
  - the ranking on the two calibration profiles;
  - the `render-context` bundle of a fixture node against a checked-in file;
  - the server's hardening (Host, cookie, size cap, CSP headers);
  - listen/pending/ack replay;
  - mechanical edits (all or nothing, the error names the event or file).
- **Page tests** (`test/page.test.js`): a headless Chrome, driven over the DevTools
  protocol with Node's own WebSocket (`test/browser.js`, no dependencies), with a
  throwaway profile and background networking off. They fail on any script error or CSP
  violation. They skip when no Chrome or Chromium is installed (`VISION_IDE_CHROME`
  points at one).
- **Behaviour evals** (skill-creator, `evals/evals.json`): with-skill vs without-skill
  runs on fixture repos, with assertions taken from each phase's acceptance criteria.
  The viewer is reviewed by the owner.
- **Dogfooding**: this repo's roadmap lives in `.vision-ide/` from Phase 1.

## 14. To verify in Phase 0 (facts not yet confirmed)

| # | Question | Why it matters |
|---|---|---|
| V1 | Does the CLI run without prompts, for every install? **Settled (T0.10, two session checks, Claude Code 2.1.296 and 2.1.351):** `allowed-tools` with `${CLAUDE_SKILL_DIR}` expands correctly (the session log shows `Bash(node "/…/.claude/skills/vision-ide/scripts/vision-ide.mjs" *)`), but the grant ends at the user's next terminal message, as the docs say: in manual mode, from the reply to the setup question on, every command asked (init, serve, the Monitor's listen, pending, say, ack). Loading the skill again in a Monitor-started turn (after `/clear`) issued the grant again (the session log shows it). Fix: `init --settings` writes the same rule, with the real path, to `.claude/settings.local.json` (§11), offered in the setup question, which uses AskUserQuestion so the grant still covers `init`. Also: a command holding `{` and a quote (a JSON patch in a heredoc) always asks, with no "don't ask again"; patches go in as YAML (§5.2). Auto mode approved everything by itself (first check), so it says nothing about rules. A sandbox that *linked* the skill made Claude Code ask before reading `references/` (it resolved the link to a folder outside the project); the sandbox copies it now. **Session check 3 (2.1.351, manual mode, with `init --settings`):** settled. The setup question came as one AskUserQuestion; from there to the end nothing asked, including multi-line YAML patches in heredocs, Monitor-started turns, and turns after the user typed in the terminal. One prompt remained: after `/clear`, loading the skill again ("Use skill …?"); `init --settings` now also allows `Skill(vision-ide)` (to confirm once). **Open:** whether reading `references/` asks when the skill lives outside the project (plugin or `~/.claude/skills`), and the `Skill(...)` name a plugin install needs. | G19: no prompts for the agent's own commands |
| V2 | Does the "needs you" banner hook fire? **Found (T0.10):** no banner in the manual-mode check. The docs fill in `${CLAUDE_SKILL_DIR}` only in SKILL.md's text and in `allowed-tools`, not in hook commands, so the skill-frontmatter hook most likely ran `node "/scripts/vision-ide.mjs"` and failed silently; skill hooks are also removed on `/clear`. The docs add that `permission_prompt` fires after the prompt has waited about six seconds without typing, and in a terminal only when the user seems away; the user answered at once, and the `ls -la` of step 5 is read-only and never asked. Fix: the hook moved to `.claude/settings.local.json` with the real path (`init --settings`), and Claude Code reloads that file while running. **Session check 3:** the banner appeared on the page ("Claude Code needs you in the terminal. Claude needs your permission") while a `mkdir` waited for approval and the user was in the browser, and again when the cleared session waited to load the skill. **Open:** the VS Code extension (step 9). | G19 banner |
| V3 | How does a Monitor behave across `/clear`, compaction and long idle periods? **From the Monitor tool itself:** it expires after at most 30 minutes (`timeout_ms` ≤ 1,800,000) with one notice, and must be re-armed; SKILL.md says so. An idle day costs about 48 re-arms. **Settled (T0.10):** the Monitor survives `/clear`. Its next line reached the cleared session, which didn't know the skill: it tried a bare `vision-ide pending`, then loaded the skill and handled the message once. The wake line now names the skill, and `vi chat` gives the cleared session the recent messages (it had read the whole `chat.jsonl`). A second `/vision-ide` while the Monitor ran armed no second one. Session check 3 confirmed the Monitor surviving `/clear` again (that time the cleared session stopped at the "Use skill" prompt; see V1). **Open:** compaction and re-arming after expiry (session check steps 7–8). | §6.4 recovery |
| V4 | Where does Agent-tool worktree isolation put the worktree and branch, and how is it cleaned up? Can the subagent run the CLI there? | Phase 4 execution |
| V5 | Is `fs.watch` with `recursive: true` reliable on Linux and macOS with Node 22 for ~1,000 files? **Linux: works** (T0.6: a node edit reaches the page in about 150 ms, which is the debounce). macOS and large trees are still to check. Where recursive watching is unavailable, the server polls every 500 ms (tested). | state push |
| V6 | elkjs on ~300 nodes across 3–4 levels with `INCLUDE_CHILDREN`: layout time and stability. **Settled (S2.1, `spikes/elk/README.md`): go.** Chrome 156, headless: 316 nodes in 4 levels lay out in 150 ms warm and 440 ms cold (110 ms of it starting the worker); the views the UI shows (a level, expand in place, one area fully open: 3–51 nodes) take 1–15 ms. Stability: model order keeps 99.7% of node-pair order when a task is added (100% on a flat level of 40), and 87–91% when expanding in place, where the neighbours must make room. Position hints don't work: semi-interactive changes nothing with `INCLUDE_CHILDREN`, and interactive throws `UnsupportedGraphException` (without nested layout it does worse). Everything open is a strip 19,400 px wide, so views stay drilled in. Screenshots in `spikes/elk/results/`. | the spike that runs alongside Phase 2 |

## 15. Deferred, with the reason

- **Decision branches in the work graph**: G4c.
- **Visual templates other than `text-options`**: Phase 3.
- **reconcile**: beyond `scan --changed` (§16.1), not built.
- **Toolbox, skill-finder, playbook evolution**: Phase 5, following the G25 direction.
- **Headless workers started by the server**: not planned (G6).
- **Other hosts (wait mode), LAN mode, approving permissions from the UI, MCP App
  wrapper**: after v1.

## 16. Adopt, align, node workflows, branches, away (VISION §19)

### 16.1 Scan and progress
- `vi scan` prints an inventory: languages, folders, manifests, docs, tests, CI, git
  activity. It calls no model. `vi scan --changed` lists what changed since the last
  mark, by system node (`code` globs); `vi scan --mark` stores the commit in `scan.json`.
- `lib/survey.js` also answers "is there code here?", which the server passes to the page
  (`repo.existing`): with code, the page shows the scan instead of the start form.
- `vi progress` sets the current step; the server keeps it in `runtime/progress.json`.

### 16.2 Issues
`issues.json` holds one issue per line, sorted by id, so git merges it well: `id`,
`source` (`github`, `docs`, `code`, `agent`, or a tracker's name), `key`, `title`, `url` or
`file`, `status` (`new`, `mapped`, `dismissed`), `node`. A new issue that is gone from its source is dropped. The id is a hash of source
and key; a code comment's key is its file and text, not its line. `vi issues check` compares
GitHub (through `gh`), checklists and comments with the file; `vi issues add` takes a list on
stdin, for trackers reached through a connector and for the agent's findings. The list is
grouped by file; `--from <file>` maps or dismisses all new ones of one file together.

### 16.3 Chapters
`chapters/<id>.yaml`: `id`, `title`, `order`, `status` (`open`, `covered`, `left-open`),
`covers` (node ids), `summary`. A question names its `chapter`. While a chapter is open, the
agent's stages on the nodes it covers wait. `protect-main` is never covered: it can start at once.

### 16.4 Node types and stages
- `nodes/<type>.yaml` in the skill, replaced or extended by `.vision-ide/nodes/<type>.yaml`:
  `id`, `title`, `summary`, `stages`. A stage has `id`, `title`, `who` (`human` | `agent`),
  `do` (instructions), `skill`, `on_fail` (a stage id) and `early` (it may run before the
  node's dependencies are finished).
- A node's `type` names one; its own `stages` replace the type's. `stage` is where it
  stands (missing: the first), `loops` why it went back.
- `mode` is no longer needed: the stages say who works.
- `assets/shared/flow.js` works out whose turn it is, for the page and the CLI: `running`,
  `you`, `agent`, `waiting`, `shape` (not worked out), `finished`.
- `vi stage <node>` prints the stage with its instructions; `start`, `done`, `fail` move it.
  A human stage needs the user's words (`--said`), and a human review only the page's
  approval or those words. The third failure without a human stage in between goes back to
  the first human stage.

### 16.5 Branches and the guard
- A work node with `branch` is a group: its leaves share that branch, and one of them is a
  `human-review`. `vi branch <group>` creates it in a worktree under
  `runtime/worktrees/`, based on the main branch or on an unmerged group it depends on.
  `commit`, `push` and `pr` act on that branch only.
- Commands run inside such a worktree use the main checkout's `.vision-ide/`.
- `vi guard install` adds a `PreToolUse` hook that refuses commits, merges and pushes to the
  main branch, moving it (`reset` to another commit, `checkout -B`), and merging a PR. It reads the command text, so it is a safety net, not a
  sandbox; the server-side protection on GitHub is the real one, and setup recommends it.

### 16.6 Reviews
`reviews/<node>.md` is the manual the agent writes with `vi review <node>`. The page shows it
with Approve and "Something is wrong". Approving finishes the node; the other wakes the agent.

### 16.7 Away
- `runtime/away.json`: the switch, `mode`, `parallel`, `max_nodes`, `until`, `pause_at`,
  `keep_warm`, and what happened. `vi away next` says what to do now: work, pause or finish.
- Usage comes from Claude Code's status line (`vi statusline`, `init --usage`), the only
  documented source. Older than 15 minutes counts as unknown; then Claude Code's own wait
  for the reset applies.
- `vi away wait` runs in the background and ends after at most 55 minutes, which wakes the
  session: that request keeps the one-hour cache. With a small context it sleeps until the
  reset instead.

