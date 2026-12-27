# vision-ide data model and `patch`

Read this before writing a patch. `vi` is the CLI from SKILL.md. Every change to
`.vision-ide/` goes through `vi patch`: it validates the whole result and writes nothing
when anything is wrong, so a failed patch is safe to fix and resend.

## Layout

```
.vision-ide/
  project.md                 profile (frontmatter) + the vision in prose
  system/**/node.md          system map: what the app is (folders nest = parent/child)
  work/**/node.md            work graph: what to do (a DAG through depends-on edges)
  decisions/ questions/ research/   one record per file, named <id>-<slug>.md
  archive/                   finished questions and research (`vi archive`)
  chapters/<id>.yaml         the setup questions, by topic (`vi workflow align`)
  nodes/<type>.yaml          node types changed or added in this project
  issues.json                `vi issues`;  reviews/  `vi review`;  scan.json  `vi scan --mark`
  signals.jsonl  runtime/    written by the server; never by you
```

Node ids are stable slugs you choose: 2–48 characters of `a-z`, `0-9` and single hyphens,
unique across both graphs (`backend-auth`, `auth-login`). Record ids
(`d-20261217-k3f9`, `q-…`, `r-…`) are made by patch; refer to new ones with placeholders.

## Nodes

| Field | Graph | When | Value |
|---|---|---|---|
| `title` | both | always | ≤ 80 chars |
| `status` | both | always | `fog` → `sketched` → `specified` → `ready` → `done`; or `dropped`, `out-of-scope` |
| `summary` | both | all but `fog` | ≤ 2 sentences, ≤ 280 chars |
| `type` | work | leaves not fog/dropped/out-of-scope | a node type, which brings its workflow: `task`, `fix`, `research`, `prototype`, `decide`, `agent-review`, `human-review`, `docs`, or the project's own |
| `stage`, `loops` | work | `vi stage` writes them | where the leaf stands, and why it went back |
| `stages` | work | optional | this node's own workflow, instead of its type's (same shape as a node type's) |
| `branch` | work | a parent whose leaves belong together | `feat/billing`: one branch for the group, which ends in a `human-review` leaf |
| `pr` | work | `vi branch <id> pr` writes it | the pull request |
| `stop` | work | optional | `true`: nobody works on it while the user is away |
| `docs` | both | optional | the user's own documents it follows, e.g. `[docs/PLAN.md#phase-2]`; they stay the truth |
| `done_when` | work | `ready`/`done` leaves (not `decide` or reviews) | ≤ 5 items: a sentence, or an item `cmd: npm test -- auth` (prefer runnable checks) |
| `touches` | work | `ready` `task` and `fix` leaves | system node ids the leaf changes |
| `edges` | both | optional | items with `to` and `kind`; system: `uses`, `reads-writes`, `emits`, `deploys-to`; work: `depends-on`, `informs` |
| `level` | system | optional | `context` \| `container` \| `component` |
| `code` | system | optional | globs this node owns, e.g. `[src/auth/**]` |
| `reconciled` | system | optional | date the node was last checked against its code |
| `tags` | both | optional | concern or lens tags |
| `decisions`, `questions` | both | optional | record ids |
| `owner` | work | optional | `human` \| `agent` |
| `inferred` | both | optional | `true`: your guess; the page shows it as unconfirmed until the user confirms |
| `mode` | work | no longer needed | `afk` \| `hitl`: the stages say who works |

The body (markdown, ≤ 4,000 chars, about a page) holds the details; keep the summary short.
Edges stay inside one graph. An edge on a parent applies to all its descendants, and a node
can't depend on its own ancestor or descendant; the work graph must stay acyclic.
Start new ideas as `fog` (title only) and add detail as it becomes known.

## Records

- **decision**: `title` (≤ 80), `status` (`accepted` \| `declined` \| `superseded`), `source`
  (a question id, `concern:<id>` or `chat`), `chosen`, `alternatives`, `nodes`, `concerns`,
  `research`, `durable`, `revisit` (any of `profile` (e.g. `ambition: [product]`), `date`, `node_done`),
  `superseded_by` (required when superseded). Body: why, ≤ 2,500 chars. When any part of
  `revisit` holds, `lint` reports `decision-revisit-due`: talk it over with the user.
- **question**: `node` (or none for the whole project), `status` (`open` \| `answered` \|
  `withdrawn`), `prompt` (≤ 1,200), `template` (`text-options` for now), `options`
  (items with `key`, `label`, `detail`, `ratings`), `recommended` (an option key), `reason`,
  `research` (the notes behind the options; answering copies them into the decision), `importance`
  (`skim` \| `check` \| `decide-carefully` \| `your-call`), `blocking`, `deps`, `round`,
  `source`, `chapter` (a setup chapter's id), `deferred` (the user said "not sure yet": don't
  ask again until it matters). `answer` and `decision` are written for you: by the server when the user answers
  on the page, by `vi answer` when they answer in the chat or the terminal.
- **research**: `question` (≤ 300), `recheck_after` (a date; about 90 days, 30 for fast-moving
  topics), `sources` (items with `url`, `title`, `accessed`), `nodes`. Body: the summary, ≤ 1,500 chars.
- **profile** (`project.md`): `ambition` (`throwaway` \| `prototype` \| `personal-tool` \|
  `product` \| `production`), `lifespan` (`days` \| `months` \| `years`), `audience` (`me` \|
  `team` \| `public`), `team_size` (a number, at least 1), `parallel_agents` (a number),
  `data_sensitivity` (`none` \| `personal` \| `regulated`), `platforms` and `stack` (short
  words: `[web]`, `[typescript, react]`), `taste` and `constraints` (lists of short
  sentences), `inferred` (the names of the fields you worked out yourself). Leave out what you
  don't know. Body: the vision.
- **chapter**: `id`, `title`, `order`, `status` (`open`, `covered`, `left-open`), `covers` (node
  ids: your stages on them wait while it is open), `summary` (what was agreed, ≤ 1,500).
- **node-type**: `id`, `title` (≤ 40), `summary`, `stages`: items with `id`, `title` (≤ 24),
  `who` (`human` \| `agent`), `do` (instructions, ≤ 1,200), and optionally `on_fail` (this or an
  earlier stage), `early: true` (may run before the node's dependencies are done), `skill`.

Patch stamps `created` itself; don't send it.

## Patch

Send YAML on stdin with a quoted heredoc, as one command. Write maps in block style, one
key per line: Claude Code asks before any command holding `{` and a quote, so `{"…"}`
JSON (also accepted) always costs the user a prompt.

```
vi patch <<'EOF'
ops:
  - op: create
    kind: node
    graph: work
    id: auth
    set:
      title: Auth
      status: sketched
      summary: Login and sessions.
  - op: create
    kind: node
    parent: auth
    id: auth-login
    set:
      title: Login endpoints
      status: fog
  - op: create
    kind: decision
    ref: $d1
    set:
      title: Use signed cookies
      status: accepted
      source: chat
      chosen: Signed cookies
      nodes: [auth]
    body: |
      Nothing extra to run.
  - op: update
    id: auth
    add:
      decisions: [$d1]
EOF
```

YAML traps: put text in quotes when it contains `: ` or ` #` (an unquoted ` #` starts a
comment and silently cuts the text) or starts with a symbol such as `*`, `&`, `!`, `%`,
`@`, `[` or a quote. Use `|` for text over several lines, as for `body` above.

Ops:
- `create` with `kind`:
  - `node`: `id`, and `parent` (a node id) or `graph` (`system` or `work`) for a top-level node; `set` holds the
    fields; `folder` defaults to the id; `status` defaults to `fog`.
  - `decision` / `question` / `research`: `set` and `body`; patch makes the id. Name it
    with `ref: $name` and use `$name` in later ops of the same patch.
  - `profile`: `set` and `body` create `project.md`.
  - `workflow`: `set` holds the whole recipe (`id`, `when`, `steps`). It goes to
    `workflows/<id>.yaml` and replaces the shipped workflow with that id (`vi workflow <id>`
    shows the steps). Change only what the user asked for.
  - `concern`: `set` holds a whole concern; it goes to `concerns/<id>.yaml` and replaces
    the shipped concern with that id. To turn a concern off, record the decision and
    create `id`, `enabled: false` and `decision: $d1` in the same patch. A
    `command_passes` detector runs only after the user approves its exact command on the
    page (`vi detect` says "needs approval" until then); nothing else can approve it.
  - `node-type`, `chapter`: `set` holds the whole file.
- `update` with `id` (or `kind: profile`, or `kind: workflow` / `concern` / `node-type` / `chapter` plus `id`): `set` (a value of `null` removes the field),
  `unset` (field names), `add` / `remove` (list items), `body` (replaces the whole body).
- `move`: `id`, `parent` (null = top level), optional `folder`; the node keeps its graph.
- `delete`: `id` (plus `kind` for a workflow, concern, node type or chapter, which brings
  back the shipped one); refused while it has children or is referenced. `cascade: true`
  deletes the subtree, drops the references and withdraws its open questions. Ask the
  user first.
- `archive`: `id` of an expired research note or an answered or withdrawn question.

Optional `expect`, a map from node ids to hashes (`auth: sha1:…`), refuses the patch if
`auth` changed since you got that hash (each successful patch prints the new hashes). `vi patch --check` validates
without writing.

The answer lists what was written, or the errors: `error op 2 [not-found] …` points at an
op; other errors name a file and a rule. Common ones:

| Rule | Fix |
|---|---|
| `missing-summary` | every node past `fog` needs a summary |
| `missing-type` | a work leaf past `fog` needs a `type` (also when a move leaves a parent childless) |
| `missing-done-when` / `missing-touches` | before `ready`: how to check it, and which system nodes it changes |
| `summary-sentences` / `body-too-long` | shorten; move details to the body |
| `work-cycle`, `depends-on-lineage` | a dependency loop, or a node depending on its own ancestor |
| `dangling-ref` | an id that doesn't exist (check spelling, or create it first) |
