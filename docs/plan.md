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

## Phase 2 core: caring (outline; split into tasks when Phase 0 is done)

| Task | Content | Acceptance |
|---|---|---|
| T2.1 Profile + `init` grilling (terminal chat) | profile schema, the `init` workflow recipe, `references/init.md` | a new repo gets `project.md` with a valid profile after one grilling round |
| T2.2 Concern schema + loader | design §8.1, merging project overrides | a fixture override replaces the shipped concern; a disabled concern disappears and writes a decision |
| T2.3 Detector engine | the eight types (design §8.2), command approval (G21) | one fixture per type, covering present, absent and unknown; an unapproved repo command is not run |
| T2.4 Ranking + `concerns` CLI | design §8.3, moments | unit tests on the two calibration profiles (design §8.4) |
| T2.5 Seed library (~25) | drafted from VISION §4.4 standards with sources and detectors (G22) | the owner reviews them as a batch; ≥ half find real evidence in a sample repo |
| T2.6 Decisions, declines, revisit triggers | decision lifecycle, revisit evaluation | a declined concern stays hidden until its trigger fires, then returns with the old reason shown |
| T2.7 Research notes + cache | the `research` workflow, `recheck_after`, subagent delegation | a second identical question hits the cache; a stale note is refreshed |
| T2.8 Pre-flight and post-flight hooks into workflows | `concern-check` at expand, preflight, postflight | evals: "throwaway widget" vs "production SaaS" (evals 1–2) pass |
| S2.x **elkjs spike** (alongside) | ~300 nodes, 3–4 levels, `INCLUDE_CHILDREN`, Web Worker, lifting and chains prototype | a written result in design §14 V6: layout time, stability, go/no-go |

## Phase 1: the UI (outline)

| Task | Content |
|---|---|
| T1.1 | Shared graph logic: `lift.js`, `chains.js`, `rollup.js`, `frontier.js`, with unit tests |
| T1.2 | Rendering pipeline: ELK worker → SVG; drill-in, breadcrumbs, edge stubs, expand in place |
| T1.3 | Work-graph specifics: fork/join lanes, chains, ready frontier, critical path (G4) |
| T1.4 | Node panel, outline view, linked-node highlighting across both graphs |
| T1.5 | Inbox with `text-options`, batched rounds, suggestions with rating chips |
| T1.6 | Chat view, decisions log, banners, `templates` command |
| T1.7 | `init` flow entirely in the UI (VISION §14 Phase 1 acceptance); start dogfooding this repo |

Phase 1 acceptance (VISION §14): starting from an empty repo, a user can get to a first
system map and a work graph with fog nodes without touching the terminal after
`/vision-ide`, except to approve permission prompts (G19).
