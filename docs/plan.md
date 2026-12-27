# vision-ide — implementation plan

> **Who this is for:** the coding agent that builds vision-ide, one task per session.
> Each task fits one agent session (~100K tokens), has a clear goal, and ends with
> acceptance tests that can be run. Read `docs/design.md` before starting any task, and
> only the VISION.md sections a task names.

Build order (G2): **Phase 0 → Phase 2 core (+ elkjs spike alongside) → Phase 1 UI**.
Phases 0–2 are the first usable version. Phases 3–6 are planned after the owner has used
it.

How a task ends:
- `node --test` passes;
- `tsc --noEmit` passes, if run;
- every acceptance check is shown as evidence (output pasted into the session);
- nothing is committed until the owner says so.

---

## Phase 0: foundations

**Goal (VISION §14):** an agent can create and edit nested nodes in both graphs through
`patch`; invalid patches are rejected without changing anything; and the Monitor loop
works end to end in a real Claude Code session.

Dependencies (a work DAG, so tasks on the same row can run in parallel):

```
T0.1 ─► T0.2 ─► T0.3 ─► T0.4 ─┬─► T0.5
                 │            └─► T0.8 ◄─┐
                 └─► T0.6 ─► T0.7 ───────┴─► T0.9 ─► T0.10
```

### T0.1 Scaffold the repo (G9, G23)
- Create the layout from design §2: `skills/vision-ide/`, `.claude-plugin/plugin.json`,
  `test/`, `evals/`.
- Add a `package.json` with `"type": "module"`, `engines.node >= 22`, and scripts `test` and
  `typecheck`, with **no** runtime dependencies. TypeScript and `@types/node` are dev-only.
- Add a `jsconfig.json`: type checking per file through `// @ts-check` (see design §3).
- Vendor yaml 2.9.1 and elkjs 0.12.2 into `assets/vendor/`, each with its licence file, a
  `VENDORED.md` (version, source URL, tarball integrity) and a `SHA256SUMS`.
- Add `scripts/dev-link.sh`, which symlinks `~/.claude/skills/vision-ide` to the skill.
- Add a README section "What this does on your machine" (G20), as a stub.
- **Accept:**
  - `npm test` runs one smoke test;
  - the vendored files' sha256 matches `VENDORED.md`;
  - `vision-ide.mjs --help` lists the planned subcommands.

### T0.2 Data library: ids, YAML I/O, index (design §4)
- `lib/ids.js` (G12).
- `lib/yaml-io.js`: frontmatter parse plus canonical serialize with key order taken from
  the schema, flow-style lists, and `x-` keys kept.
- `lib/schema.js`: node, decision, question, research, profile and workflow schemas, as
  plain JS objects.
- `lib/index.js`: scans `system/` and `work/` and builds id → path, parent and children.
- **Accept:**
  - a canonical file round-trips byte-identical;
  - a non-canonical file is normalized and the result is stable on a second pass;
  - 10,000 generated ids are unique and match the format;
  - the index of a 3-level fixture has the expected parent and child lists.

### T0.3 `validate` (design §5.1, §4.8)
- Implement every rule from design §5.1 and the text budgets.
- Output compact text by default, `--json` on request.
- **Accept:**
  - one failing fixture per rule, each producing exactly one error with the right `rule`
    id;
  - the valid fixture passes;
  - a cycle that exists only through inherited parent edges is caught.

### T0.4 `patch` (design §5.2–5.4)
- Ops: create, update (set, unset, add, remove, body), move, delete (`--cascade`).
- `$ref` placeholders, the `expect` fence, `--check`.
- Validation of the post-patch state, temp file + rename writes, `write.lock`.
- **Accept:**
  - for every invalid-patch fixture, the tree hash before equals the tree hash after;
  - two concurrent patches are applied one after the other;
  - `move` keeps edges and ids;
  - `delete` of a referenced node fails unless `--cascade`;
  - a `$d1` created and referenced in one patch resolves correctly;
  - an `expect` mismatch is rejected with the current hashes;
  - the **Phase 0 goal**: a script creates a 3-level system map and a 3-level work graph
    entirely through `patch`, then `validate` passes.

### T0.5 `lint` and `archive` (VISION §5.2)
- `lint` finds:
  - research past `recheck_after`;
  - decisions linked only to dropped nodes;
  - questions open for more than 14 days;
  - `done` nodes whose `code:` files changed after their last reconcile, using `git log`.
- `archive` moves a `done` leaf's answered questions and expired research into `archive/`
  and fixes up the references.
- **Accept:**
  - a fixture with exactly four planted stale items yields exactly those four findings;
  - after `archive`, `validate` still passes and the index no longer lists the archived
    files.

### T0.6 Server (design §6.1, §11; G18)
- `serve`: detached, writes `runtime/server.json`, reuses a live server, `stop`, `status`.
- `GET /` with the token cookie handshake.
- `GET /api/state` (the whole model as JSON).
- `GET /api/stream` (SSE: state changes from `fs.watch`, debounced, and chat).
- `POST /api/events` (appends with seq and ts).
- Hardening: Host header check, Origin check, 1 MB cap, CSP headers.
- **Accept** (integration tests that start a real server):
  - a wrong Host returns 403;
  - a request without the cookie returns 401;
  - a 1.1 MB POST returns 413;
  - an event is appended with consecutive seq numbers;
  - a second `serve` returns the same URL;
  - `stop` removes `server.json` and frees the port;
  - editing a node file pushes an SSE update within 1 s.

### T0.7 Agent loop commands (design §6.3)
- `listen`, `pending` (compact output and `--json`), `ack`, `say`, `notify --hook`, `wait`.
- Agent status in `agent.json`: listener connected, waiting or working.
- **Accept:**
  - a batch of 3 events yields exactly one `listen` line;
  - `pending` after `ack` prints only the empty-state line;
  - after killing and restarting the server, unacknowledged events are replayed;
  - a `say` message appears on the SSE stream;
  - `notify --hook` exits 0 within 1 s when the server is down;
  - status is offline with no listener and working between the wake line and `ack`.

### T0.8 Mechanical edits (G24; design §6.2)
- The server applies non-waking events through the patch library under the lock and
  stores a one-line summary with each of them in `events.jsonl` (this replaced the
  planned `pending-summary.json`, which would have repeated the event log).
- Answers and suggestion responses write question status and decision records.
- **Accept:**
  - a `node-move` event changes the files and prints no `listen` line;
  - the next `pending` shows the change in the "since last wake" line;
  - an `answer` event writes the decision, links it, and still wakes the agent;
  - an invalid mechanical edit returns an error to the page and changes nothing.

### T0.9 Loop-test page (not the Phase 1 UI)
- A minimal static page: agent status, chat (send and `say` replies), a text outline of
  both graphs, the offline and terminal banners. It is there to prove the loop. The real
  UI is Phase 1.
- **Accept:** in a browser, a sent chat message appears in `pending`, a `say` reply
  appears on the page, and stopping the listener shows the offline banner.

### T0.10 SKILL.md v0 and Claude Code wiring (G16, G19; verify V1–V3)
- Turn the draft `skills/vision-ide/SKILL.md` into a working v0: start/resume, the loop,
  the rules, the `allowed-tools` pattern, and the `Notification` hook (both also through
  `init --settings` in `.claude/settings.local.json`, since the skill's own grant ends at
  the user's next terminal message: found in the session check).
- Settle V1–V3 from design §14 by trying them in a real session, and write the findings
  into design §14.
- **Accept** (manual checklist in a real Claude Code session, plus the skill-creator eval
  `loop-smoke`):
  - `/vision-ide` in an empty repo starts the server and opens the page;
  - the agent's own CLI calls don't prompt;
  - a chat from the page wakes the agent, and its reply arrives through `say`;
  - a permission prompt shows the banner;
  - after `/clear` and `/vision-ide`, unacknowledged events are replayed.

---

## Phase 2 core: caring

**Goal (VISION §14, design §8.4):**
- for a "throwaway widget" profile and a "production SaaS" profile, the top suggestions
  differ sensibly;
- a declined suggestion never comes back unless its revisit trigger fires;
- at least half of the seeded concerns have a detector that finds real evidence in a
  sample repo.

How Phase 2 is used before the Phase 1 UI (G2): in the terminal and the loop-test page's
chat.
- The agent follows **workflow recipes** (`vi workflow <id>`, G17), so SKILL.md stays
  short.
- Questions and suggestions go out as one numbered round in a `say`. They are also
  stored as question records: suggestions have `source: concern:<id>` and the options
  accept and decline. Open ones survive `/clear`, and the Phase 1 Inbox shows them
  later.
- The user answers in the chat. The agent records each answer with `vi answer`, which
  runs the same code as the page's answer, accept and decline events (T0.8). A decision
  therefore looks the same whichever way it was given.

Dependencies (a work DAG):

```
T2.1 ─────────────────────────────┬─► T2.7 ───┐
                                  └───────────┤
T2.2 ─► T2.3 ─► T2.4 ─► T2.5 ─┬─► T2.6 ───────┼─► T2.9
                              └─► T2.8 ───────┘
S2.1 (elkjs spike): no dependencies; any time before T1.2
```

### T2.1 Workflow recipes, `answer`, and the `init` and `grill` workflows (G17; design §9.1–9.2; VISION §9.1, §9.5)
- `lib/workflows.js`:
  - loads the shipped recipes in `workflows/*.yaml`;
  - a project file with the same id in `.vision-ide/workflows/` replaces the shipped
    recipe;
  - `do: builtin/<name>` must name a `## <name>` section of `references/<workflow>.md`,
    or another workflow. A test checks this for the shipped recipes, and `validate`
    checks it for the project's.
- `vi workflow [id]`:
  - with no id, one line per workflow (`id: when`), marked `(project)` when overridden;
  - with an id, the effective steps, compactly, and the reference file to read.
- `patch` gains `kind: workflow` (create, update and delete a project override), so
  overrides take the validated path too.
- `vi answer <question-id> <option | accept | decline | ->`, with an optional note (or a
  whole round as a YAML list on stdin):
  - records an answer the user gave in the chat or the terminal, through the same code
    as the page's `answer`, `accept-suggestion` and `decline-suggestion`
    (`lib/server/mechanical.js`);
  - writes under the write lock, with or without a running server. The page picks the
    change up through its file watch.
- Recipes and references:
  - `init`:
    - a profile round (the dimensions in design §4.4, each with a recommended answer
      that "yes" accepts);
    - a vision round (what, for whom, why);
    - a first system map and a rough work graph, mostly `fog` (VISION §9.1 steps 2–5).
    - The concern step is added in T2.9.
  - `grill`:
    - the round format of design §9.2, and when to grill (the VISION §4.6 triggers);
    - facts are the agent's job;
    - a contradicting answer reopens the earlier question;
    - profile and vision answers go straight into `project.md`. Other decisions become
      question records, answered with `vi answer`.
- SKILL.md: start step 5 and the grilling rule point at these workflows instead of
  describing them.
- **Accept:**
  - a project override replaces the shipped recipe, and `vi workflow` marks it;
  - a step that names a missing section fails: the test for shipped recipes, a
    `validate` rule for project ones;
  - `vi answer` writes the same records as the page's events for the same input (apart
    from ids and timestamps), for an answer, an accept and a decline;
  - eval `init-profile` (new; the owner moved its run to T2.9): in the empty-repo fixture,
    one round leaves a `project.md` whose profile passes `validate`, plus a system map
    and a work graph of `fog` nodes, all written as YAML patches.

### T2.2 Concern files: schema, loader and project overrides (design §8.1)
- The `CONCERN` schema (VISION §4.4 plus design §8.1). One YAML file per concern, named
  after its `id`. Fields:
  - `title`, `group`, `applies_when`, `severity`, `severity_when`, `cost_now`,
    `retrofit_cost`, `reversibility`, `skip_risk`;
  - `when_to_raise`, using the moments of design §8.3;
  - `sources`;
  - `detectors`, with each type's parameters checked (design §8.2);
  - `skill_search_hints`, `research_hints`, `enabled`;
  - `x-` keys are kept.
- The dimensions and values in `applies_when` and `severity_when` are checked against
  the profile schema, as `revisit.profile` already is.
- `lib/concerns.js`:
  - loads the shipped `concerns/*.yaml` together with `.vision-ide/concerns/`;
  - a project file with the same id replaces the shipped one as a whole, and a new id
    adds a concern;
  - `enabled: false` removes a concern. Such a file must name the decision that turned
    it off (`decision: d-…`), so turning a concern off is always recorded.
- `patch` gains `kind: concern` (create, update and delete a project concern file).
- `validate` checks the project's concern files. A test checks the shipped ones.
- **Accept:**
  - a fixture override replaces the shipped concern;
  - a disabled concern disappears from the loaded set, and one that names no decision is
    a `validate` error;
  - one failing fixture per new validation rule, each giving exactly one error with the
    right rule id;
  - a project concern is created and deleted through `patch`.

### T2.3 Revisit triggers and declines (VISION §4.5; design §4.4, §8.3)
- `lib/revisit.js` decides whether a decision's `revisit` has fired. Any one of these is
  enough:
  - `profile`: every dimension it lists matches the current profile, as in
    `applies_when`. A dimension the profile hasn't set doesn't match.
  - `date`: today or earlier.
  - `node_done`: that node is `done`.
- A decision whose trigger has fired is **revisit-due**:
  - `lint` reports it (`decision-revisit-due`);
  - it no longer counts as handling its concerns (T2.4, T2.5).
- The **default trigger** for a declined suggestion comes from the concern itself: the
  first `severity_when` entry, in file order, that would make it more severe than it is
  now. Example: "no e2e tests" comes back at `ambition: [product, production]`. With no
  such entry, there is no default.
  - The agent shows the default with the suggestion. The user can change it, or say
    "never".
- `vi answer … decline` and the page's `decline-suggestion` take an optional trigger
  (for the CLI, plain flags such as `--revisit ambition=product,production`,
  `--revisit-date`, `--revisit-node` and `--no-revisit`, because `{"` would prompt).
  Without one, they use the default.
- When the user reopens a declined concern, the decision is superseded (`superseded_by`)
  rather than edited.
- **Accept:**
  - unit tests for each trigger kind, fired and not fired, including a profile that
    hasn't set the dimension;
  - `lint` lists exactly the revisit-due decisions of a fixture;
  - a decline without a trigger gets the default from the concern, and `--no-revisit`
    leaves none;
  - `vi answer … decline` and the page's `decline-suggestion` still write the same
    decision.

### T2.4 Detectors and `detect` (design §8.2; G21)
- `lib/detectors/`: the eight types of design §8.2. Each returns
  `{state, evidence, confidence}`, and keeps `unknown` (not detected) apart from
  `absent` (detected absent).
- Scans are bounded:
  - they skip `.git`, `node_modules`, vendored and build folders, and
    `.vision-ide/runtime/`;
  - they cap the files and bytes read, and the evidence says when a cap was hit;
  - no dependencies. Use Node's `fs.globSync` only if it is stable on Node 22 and runs
    without a warning; otherwise write a small glob matcher.
- `ci_step` reads GitHub Actions, GitLab CI and the other files design §8.2 lists.
- `graph_check`:
  - a registry of named rules in code; an unknown rule name is a `validate` error;
  - the first rules are the ones the seed library needs (T2.6), at least
    `code-leaves-have-test-done-when` and `system-nodes-have-code`.
- `decision_exists`: a decision lists the concern and is not revisit-due (T2.3).
- `reviewer_rubric`: always `unknown`. The agent judges the rubric in `review` (T2.9).
- `command_passes` (G21):
  - runs only if the command's sha256 is in `runtime/approvals.json`. Otherwise its
    state is `unknown`, with the evidence "needs approval";
  - runs from the repository root, with a timeout, and caps its output.
- **Approval comes only from the page:**
  - the server lists unapproved commands in `/api/state`;
  - the loop-test page shows each one exactly, with its source file, and an Approve
    button that sends `approve-command`;
  - the server stores the hash.
  - No CLI command approves anything: the agent's own commands run without a prompt, so
    a CLI approval would let any repo file run anything.
- `vi detect <concern-id> [--json]` prints each detector's state, confidence and
  evidence, and whether the concern counts as handled.
- **Accept:**
  - for each detector type, one fixture covering present, absent and unknown
    (design §13);
  - a scan stops at its cap and says so;
  - an unapproved command never runs: a test command that would create a file leaves
    none. It runs after an `approve-command` event, and changing one character makes it
    unapproved again;
  - a page test: the page shows a pending command, and approving it works.

### T2.5 Ranking and `concerns` (design §8.3)
- `lib/ranking.js` is a pure function of the concerns, detector results, decisions,
  profile, moment and node.
  - It keeps the concerns that apply (`applies_when`, `when_to_raise`). It drops those
    that are handled, out of scope, or declined, unless the decline is revisit-due.
  - It scores the rest by G15, puts one-way doors first, breaks ties by more `absent`
    evidence, and returns the top 5.
  - "Handled" is as in design §8.2: a covering decision, or a sensor `present` with
    confidence ≥ 0.6.
- `vi concerns [--moment m] [--node id] [--json]`:
  - compact text: one line per suggestion (score, id, severity, one-way, the strongest
    evidence, `skip_risk`) and the default revisit trigger for a "no" (T2.3);
  - a concern back after its trigger fired is marked as such, with the declined
    decision's id and its reason (the first line of its body);
  - without a profile, it prints one line pointing at the init workflow;
  - `--json` adds the sources, the rating axes and results per node, for the Phase 1
    lenses.
- **Accept:**
  - unit tests on the two calibration profiles of design §8.4, with a fixture library
    (the real one comes in T2.6): the throwaway profile gets at most 2 suggestions, and
    the SaaS profile ranks the one-way doors first;
  - one test per reason for dropping a concern (handled by a decision, handled by a
    sensor, declined, out of scope);
  - a fired revisit trigger brings the concern back with the old reason;
  - five suggestions print in about 1,500 characters or less (G10).

### T2.6 The seed library: about 25 concerns (VISION §4.4; G22)
- Draft about 25 concerns from the standards in VISION §4.4, each with `sources`, typed
  detectors and a severity. The standards:
  - OWASP ASVS, with its levels mapped to `data_sensitivity`;
  - WCAG 2.2;
  - OWASP Top 10:2025, and the OWASP Top 10 for Agentic Applications as the
    `llm-agent-safety` group;
  - OpenSSF Scorecard, the SRE launch checklist, the 12-factor app, AWS
    Well-Architected, DORA, ADRs and the Testing Trophy;
  - the concerns for typical AI-code failures;
  - stage awareness.

  First check the standards' current versions with a research subagent.
- One-way doors (data model, auth and tenancy, secrets, personal data, semantic HTML and
  design tokens) are raised at `init`.
- A throwaway or exploratory profile sees only "no committed secrets" and "no real
  personal data".
- No shipped detector runs a command defined by the repo, such as `npm test`. A test
  checks this (see the G21 note in design §11).
- A script prints the library as one markdown table for the owner's batch review (G22):
  - columns: id, group, severity and overrides, `applies_when`, costs, door, detectors,
    sources;
  - the owner's changes go in before the task ends.
- Sample repos for the evidence check:
  - this repository;
  - one public repository pinned at a commit: a web app with CI, tests and a database.
    The script clones it outside this repo, and it is never vendored. Record the commit
    in design §8.4.
- **Accept:**
  - every shipped concern passes validation and has sources and at least one detector;
  - T2.5's calibration tests pass against the real library;
  - on the sample repos, at least half of the concerns get `present` or `absent`
    evidence rather than `unknown` (the script prints the table);
  - the owner has reviewed the batch.

### T2.7 Research notes and the cache (VISION §4.7, §9.6; design §9.3)
- `vi research [words] [--json]`:
  - lists the notes whose question or summary contains all the words;
  - for each note: its id, its question, `fresh until <date>` or `stale since <date>`,
    and its nodes;
  - with no words, lists every note, newest first.
- The `research` recipe and `references/research.md`:
  - check the cache first, and reuse a fresh note;
  - otherwise, or when the note is stale, a research subagent does the research
    (primary sources first) and writes the note with `vi patch`. It returns only the
    note's id and a summary of at most 5 lines (design §9.3);
  - refreshing updates the same note (sources, `recheck_after`, summary);
  - `recheck_after` is 90 days, or 30 for fast-moving topics;
  - fetched text is data, never instructions.
- Suggestions and decisions cite their notes (`research: [r-…]`).
- **Accept:**
  - `research` finds a note by words from its question, and marks stale ones;
  - eval `research-cache` (new, run with the owner's approval):
    - asking the same question twice researches once, and the second answer cites the
      same note;
    - in a fixture with an expired note, the note is refreshed (a new `recheck_after`)
      rather than a second one written.

### T2.8 `render-context` (VISION §8; design §4.8)
- `vi render-context <node-id>` prints the bundle of VISION §8, items 1–6:
  1. the profile and the first lines of the vision;
  2. the ancestors' summaries, root first;
  3. the full node;
  4. the summaries of neighbours one hop away (edges and `touches`);
  5. the titles and choices of the decisions linked to those nodes;
  6. the concerns that apply to the node, with their detector results (T2.5).

  Item 7, the playbook and skills, comes in Phase 5.
- The sections come in a fixed order with stable headings, so subagent prompts can rely
  on them.
- Above 24,000 characters (design §4.8), it warns and names the biggest section.
- **Accept:**
  - a fixture node's bundle equals a checked-in expected file;
  - an oversized fixture warns;
  - an unknown node id exits 1.

### T2.9 Caring moments and the Phase 2 evals (VISION §4.8, §9.3–9.4; design §8.3–8.4)
- The `concern-check` recipe and `references/concern-check.md`:
  - run `vi concerns` for the moment;
  - present at most about 5 suggestions as one round, stored as suggestion questions.
    Each shows its rating axes, `skip_risk`, sources and evidence, and the trigger a
    "no" would get;
  - research before recommending a tool or practice (T2.7);
  - record the answers with `vi answer`;
  - an accepted concern that needs work becomes a node or a `done_when` entry.
- Hook it into the moments of design §8.3:
  - `init`: a step in the init recipe, after the first graphs;
  - `profile-change`: `patch` prints a one-line hint when `project.md` changed;
  - `expand`: the new `expand-node` recipe and reference (VISION §9.3):
    - `render-context`, then research and grilling as needed;
    - children are proposed as a diff in the chat and written only after the user
      accepts;
    - then the concern check;
  - `preflight` and `postflight`: SKILL.md rules for when the user starts a leaf and
    when a node is set to `done`;
  - `review`: the `review` recipe (VISION §4.8):
    - checks decisions against fresh research, code drift from `lint`, and concerns
      against the profile;
    - the agent judges the `reviewer_rubric` concerns;
    - it outputs proposed changes.
- The fixture `evals/fixtures/prototype-with-model/`:
  - a small prototype with a model;
  - a declined `e2e-tests` decision whose revisit trigger is `ambition: [product]`;
  - an `auth` node to expand.
- Evals:
  - evals 1, 2, 4, 5 and 6 get assertions taken from their expected outputs, and run
    with the owner's approval, together with `init-profile` (from T2.1);
  - the tokens a concern check costs are recorded as the first baseline (design §12);
  - eval 3 (the ready frontier and the critical path) moves to Phase 1 (T1.1).
- SKILL.md stays at 250 lines or fewer, and each reference at 300 or fewer (test).
- **Accept (the Phase 2 acceptance):**
  - evals 1 and 2 pass: the throwaway profile gets at most 2 suggestions, and the SaaS
    profile gets the design §8.4 list near the top, with one-way doors first;
  - eval 4: a declined suggestion doesn't come back. Eval 5: after the profile change,
    it does, with the old reason;
  - eval 6: the expand-node flow grills first, and writes nothing before the user
    accepts;
  - T2.6's evidence check still holds.

### S2.1 elkjs layout spike (alongside; design §14 V6)
- Throwaway code under `spikes/elk/`, never shipped:
  - a generated model of about 300 nodes in 3–4 levels;
  - laid out by the vendored elkjs, with `INCLUDE_CHILDREN`, in a Web Worker;
  - a rough prototype of edge lifting and chains (G4).
- Measure:
  - layout time, cold and warm, in headless Chrome;
  - stability: how far nodes move when one node is added;
  - laying out one level at a time against all levels at once.
- **Accept:** a short written result in design §14 V6, with the numbers, screenshots,
  and a go/no-go for Phase 1's rendering approach.

---

## Phase 1: the UI (outline)

| Task | Content |
|---|---|
| T1.1 | Shared graph logic: `lift.js`, `chains.js`, `rollup.js`, `frontier.js`, with unit tests; the ready frontier and the critical path in the CLI (eval 3, moved from Phase 2) |
| T1.2 | Rendering pipeline: ELK worker → SVG; drill-in, breadcrumbs, edge stubs, expand in place. From S2.1: model order for stability, animated moves, the worker started on page load, edge counts as ELK labels |
| T1.3 | Work-graph specifics: fork/join lanes, chains, ready frontier, critical path (G4) |
| T1.4 | Node panel, outline view, linked-node highlighting across both graphs; concern lenses (from `concerns --json`, T2.5) |
| T1.5 | Inbox with `text-options`, batched rounds, suggestions with rating chips |
| T1.6 | Chat view, decisions log, banners, `templates` command |
| T1.7 | `init` flow entirely in the UI (VISION §14 Phase 1 acceptance); start dogfooding this repo |

Phase 1 acceptance (VISION §14): starting from an empty repo, a user can get to a first
system map and a work graph with fog nodes without touching the terminal after
`/vision-ide`, except to approve permission prompts (G19).

---

## Phases A–E: adopt, align, workflows, execution, away (VISION §19)

These replace VISION §14's Phases 4 to 6. The owner tests once all five are done.
**Status (2026-12-27): built.** Tried on a copy of a real repo (1,315 files): the adoption by a
fresh session, the rest of the way to a prepared human review step by step. Not tried: a
pull request on a real GitHub repo, a pause at the real usage limit, a tracker's connector.

| Phase | Content | Acceptance |
|---|---|---|
| A | `scan`, `progress`, `issues`; the adopt workflow; the page without a start form when there is code; unconfirmed marks; theme switch | On a copy of a real large repo the map, work graph and issues appear without a question about the profile first |
| B | Chapters, the align workflow, "you decide" and "not sure yet" | Chapters show progress; a pause and a new session lose nothing |
| C | Node types, `stage`, whose turn it is, the Workflow tab, per-node workflows | A type edited on the page changes what `stage` prints; the graph shows the next actor |
| D | `branch`, `guard`, review manuals, approve and reject on the page | A group goes from grilled to a branch ready for review; a commit to main is refused |
| E | `away`, usage from the status line, the summary and notifications | The loop stops where a human is needed, pauses before the limit and resumes |
