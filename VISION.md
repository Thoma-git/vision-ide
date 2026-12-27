# VISION.md — vision-ide: a visual, self-evolving development skill

> **Who this document is for:** the coding agent that will build this skill.
> Read the whole thing before writing code. It records the owner's vision, what has been
> decided, which defaults are recommended, and what is still open. Flesh it out into a
> real design (`docs/design.md`) and an implementation plan, and grill the owner on every
> `[OPEN]` item before you lock it.
>
> **Also read the research report** that accompanies this spec ("Visionfold skill landscape
> and improvements", December 2026; put it in the repo as `docs/research/landscape-2026-12.md`).
> Its findings are already folded into this document. Sections changed by it are marked
> *(research)*. The lower-priority items it recommends are listed in §17.
>
> **Grilling session, 2026-12-17.** The owner settled every `[OPEN]` item and confirmed or
> changed the main `[RECOMMENDED]` defaults in three rounds. The results are in the
> **decision log (§18)**, numbered G1–G27; sections changed by them cite the number, e.g.
> *(G6)*. The design that follows from them is in `docs/design.md`, and the build plan in
> `docs/plan.md`. Where this document and §18 disagree, §18 wins.

**Status labels used throughout**

| Label | Meaning |
|---|---|
| `[DECIDED]` | The owner explicitly chose this. Don't change it without asking. |
| `[RECOMMENDED]` | A reasoned default from the design discussion. Keep it unless you find a concrete reason not to, and record that reason. |
| `[OPEN]` | Not settled yet. Research it, propose options with tradeoffs, and ask the owner. |

---

## 0. Name

`[DECIDED]` The name is **`vision-ide`** (repo, skill `name`, slash command `/vision-ide`,
data folder `.vision-ide/`).

Why: it states the core idea in two words: an IDE that is really a skill, where
development happens visually. The hyphenated form follows skill naming conventions
(`grill-me`, `grill-with-ui`, `visual-plan`), which make a skill's purpose clear from its
name. The second word matters: it tells agents and registries that this is not an
image-processing skill, which is what plain "vision" usually means.

Write the skill `description` so it is clearly about project development and planning, not
images (e.g. "Visual IDE for agentic development: a nested system map and roadmap, automatic
grilling, and proactive engineering concerns…"), so the host agent doesn't trigger it for
image tasks.

The accompanying research report still uses the earlier working name "visionfold";
treat it as referring to vision-ide.

Name research (December 2026):

| Candidate | Findings |
|---|---|
| `vision` | **Avoid as the bare name.** Many skills on skills.sh already use the name `vision`, mostly for *image analysis*, which is what agents and registries associate with the word. That hurts search and can cause the skill to be triggered for the wrong tasks. kunchenguid/vision (≈1.4K installs on skills.sh) is a VISION.md drafting skill with an interactive review board, so it's close in purpose and easy to confuse. The npm name `vision` belongs to a deprecated hapi plugin. |
| `atelier` | **Taken.** Several spec-driven agent-skill projects already use it (e.g. martinffx/atelier, mthines' atelier skill, vdelacou/atelier). |
| `vista` | **Taken, and close prior art:** a Claude Code plugin with a local web dashboard for diagrams and features (ribeec20/vista-marketplace). |
| `foresight` | **Taken** by several skills (e.g. a post-implementation lookahead skill, a regression-finding plugin). |
| `envision` | Used as a prefix in other skill sets (e.g. `aep-envision`); somewhat crowded. |
| `visionfold` | Earlier working name; no collisions found. Superseded by `vision-ide`. |
| `vision-ide` | **Chosen.** No existing skill found with this name (Dec 2026). Nearby but different: `vision-forge` (writes a VISION.md), `vision-powers` (a plugin with a `plan-visual` plan-review skill), `vision-orchestration` (GitHub-Issues backlog orchestration). |

Notes for the implementer:
- GitHub repo names are scoped to the owner, so `<owner>/<name>` is always available. A
  collision only matters for discoverability and for the **skill `name`**, which becomes the
  slash command and is part of what agents match on.
- In Claude Code, plugin skills get a `plugin-name:skill-name` prefix and can't clash with
  other skills. Shipping as a plugin as well as a plain skill avoids collisions.
- Before publishing, re-check GitHub, npm and skills.sh for `vision-ide`, since names get taken quickly.

---

## 1. Vision

### 1.1 Thesis `[DECIDED]`

As coding agents improve, writing code stops being the bottleneck. What separates good
software from "AI slop" comes down to two things:

1. **Aligning intent** between the human and the agent. Grilling already does this
   well.
2. **Making the agent care.** That means proactively bringing up what a senior engineer
   would bring up, such as tests, a design sheet, security, or a deployment strategy,
   even when the user never asked.

Caring isn't a matter of intelligence. A brilliant agent that doesn't know the user cares
about tests won't write them. Caring is also not "always do everything": a design sheet
is essential for a product and overkill for a quick widget. **Caring means calibrated
proactivity.** The agent knows which concerns matter at this project's scale, raises them
before it's too late, and remembers what was decided.

A second cause of slop is that **an agent only sees its own session.** It assumes tests,
docs or security belong to "another session", so nobody ever does them. Developers already
work around this with markdown files for roadmaps, glossaries and progress tracking. This
skill makes that practice systematic: **one persistent, versioned model of the whole
project, shared by every session and every agent.**

### 1.2 What it is `[DECIDED]`

A **skill that behaves like an IDE.** A developer adds it to a project, either a new one or
one already in progress, and from then on does all development through a **visual UI in
the browser**:

- They see the **system design** (what the app is) as a graph.
- They see the **roadmap** (what to do, and in what order) as a separate graph.
- Both graphs have **nested abstraction layers**: any node can open into its own graph,
  with no depth limit.
- They **talk to the agent** in the UI. The agent grills them when information is missing,
  proactively suggests things that are worth caring about, researches before
  recommending, and asks **visual questions** (pick one of four rendered button styles,
  watch an explainer animation, compare two architecture diagrams).
- They accept or decline suggestions, and every decision is recorded with its reasoning.
- The agent breaks work down until each piece fits one agent session, then executes it,
  possibly with several agents in parallel worktrees.
- The skill **evolves within the project**: it reviews its own workflows, finds better
  skills, swaps them in, and revises its earlier recommendations when it learns more.

It is **not** a new editor and not a standalone app. It ships as an agent skill (SKILL.md
plus scripts and assets), installable with one command and portable across coding agents.
Its job is to remove the need to stare at a terminal or an outdated IDE. The terminal is
only where the host agent process happens to run.

### 1.3 Why visual `[DECIDED]`

*(research)* The evidence supports a narrower claim than "people are visual learners". The
learning-styles idea is unsupported. Node-link diagrams do help with **relational and
structural** tasks (what connects to what, what blocks what) **when the visible graph is
small, current and linked to text**. Text wins for precise detail. Diagrams that drift
from the code are abandoned, which is the main reason practitioners stop using UML.
So visual is the default for **navigating and deciding**: graphs, option pickers, diagrams,
explainers. Text stays the medium for **precision**: specs, edge cases, acceptance
criteria, reasons behind decisions. The UI combines the two. Every visual node opens into
text, and every text decision is anchored to a visual node.

### 1.4 Analogy that guides the design

When compilers arrived, some developers argued that programmers who didn't write assembly
would never write efficient code. Higher-level languages won anyway. Natural language with
agents is the next layer up. Once anyone can "vibe-code", the bottleneck becomes **a
sequence of good decisions plus taste in design**, much as cheap brushes didn't make
artists obsolete. This skill is the workbench for those decisions.

### 1.5 Positioning `[RECOMMENDED]` *(research)*

As of December 2026 the individual pieces are crowded. Visual plans exist (BuilderIO
Agent-Native Plans; Thoughtworks Radar has "interactive visual plans" in Trial). Parallel
agents in worktrees with diff review are built into Claude Code, Codex, Cursor and
Conductor (Vibe Kanban shut down partly because this became a commodity). What nobody
ships is the combination below. These are the differentiators, in priority order:

1. **Calibrated caring backed by sensors:** concerns matched to the project profile, and
   counted as handled only when a runnable check exists or a decision covers them.
2. **Decisions in the repo, including every "no".**
3. **A nested two-graph project model** (system map + work DAG) that stays in sync with
   the code because reconcile is mechanical.
4. **An evaluated, evolving toolbox** of skills.

The UI is the most legible way to show where care exists and where it's missing. It is a
means, not the product. **Phase 2 (caring) is the product**; a concern library that
reliably surfaces the right five things for a "throwaway widget" vs a "production SaaS"
is useful even with a plain UI. Pitch alignment, predictability and not forgetting
concerns. **Don't claim higher code quality**: no independent study shows that spec
tooling reduces defects, so measure it per project instead.

---

## 2. Design principles

1. **Files are the source of truth; the UI is a view.** `[RECOMMENDED]` All project state
   lives as plain text in the repo, versioned by git and readable by any agent in any
   worktree even when the UI isn't running.
2. **Calibrate, don't pile on.** `[RECOMMENDED]` Suggestions are ranked against a project
   profile and limited to a few at a time. A proactive agent that suggests a load
   balancer for a to-do app is not caring.
3. **Every decision is remembered, including "no".** `[RECOMMENDED]` Declined suggestions
   are recorded with a reason, so no future session suggests them again or silently
   assumes someone else will handle them.
4. **Research before recommending.** `[DECIDED]` Best practices change constantly. Any
   suggestion about tools, libraries or patterns should rest on fresh research, and that
   research is cached with dates and sources.
5. **Divide and conquer through abstraction layers.** `[DECIDED]` Any node can contain a
   graph. Unlimited depth.
6. **Small context per agent.** `[RECOMMENDED]` An agent working on a leaf loads its node,
   short summaries of its ancestors, and the nodes it links to, never the whole project.
7. **Templates over generated markup.** `[DECIDED]` Common visual interactions are
   pre-built templates filled with JSON. The LLM writes data, not HTML, except for truly
   custom visuals, which a subagent draws.
8. **The human approves anything that can't be undone or that brings in outside code.**
   `[RECOMMENDED]` That covers installing or swapping skills, revising a locked decision,
   deleting work, and pushing or publishing.
9. **Adapt through configuration first, code changes last.** `[DECIDED]` Within a project
   the skill evolves by changing its playbook and swapping skills. Changes that need new
   core behaviour go upstream to this repo.
10. **Agent-agnostic core; v1 supports Claude Code only.** `[DECIDED]` *(G1)* The core
    (CLI plus files) never depends on a host feature, so adding hosts later stays cheap.
    But v1 is the owner's own daily driver and is built and tested on Claude Code only.
    Portability and depth trade off, and several host features are previews.
11. **Budget the text; fight documentation sprawl.** `[RECOMMENDED]` *(research)* Thoughtworks
    Radar (Vol. 35, Nov 2026) puts "AI-driven documentation sprawl" in *Caution*: generated
    markdown goes stale, contradicts itself, bloats context and misleads agents. One study
    found agent plan files are almost never revised after their first commit.
    `.vision-ide/` must not become that. Enforce size limits, lint for staleness, archive
    finished ephemeral material, and keep durable and ephemeral artifacts apart (§5).
12. **Sensors over reminders.** `[RECOMMENDED]` *(research)* Studies of AGENTS.md-style
    instruction files found no correctness gain and >20% more cost. Automatic checks that
    refuse bad work ("back-pressure": tests, linters, type checks, scanners, hooks) do
    help. Wherever possible a concern resolves to a runnable check, not a sentence in the
    prompt.
13. **Never trust self-reports.** `[RECOMMENDED]` *(research)* Workers and orchestrators that
    judge their own work understate deviations. Status comes from running `done_when`,
    process exit codes and git state.
14. **Spend tokens on content, not markup.** `[DECIDED]` *(G10)* The whole UI ships
    pre-built; the agent writes only JSON (questions, suggestions, graph patches) that
    templates render. The SKILL.md core stays at about 250 lines; each workflow's details
    are read only when that workflow runs; template formats come from a `templates`
    command on demand. CLI output is compact. Free-form markup is limited to `prototype`
    visuals and custom diagrams, drawn by a subagent so it never enters the main session.
    Mechanical UI edits don't wake the agent at all *(G24)*. Evals measure tokens per
    typical operation, so the budget is a number, not a hope.
15. **Small footprint.** `[DECIDED]` *(G20)* Users must be able to trust the skill at a
    glance. It writes only to `.vision-ide/` (plus one line in CLAUDE.md/AGENTS.md, only
    after the user agrees). It adds no global hooks and installs nothing outside the
    repo and its own folder. The server talks only to localhost and makes no outbound
    calls; research uses the agent's own web tools. Uninstalling means deleting two
    folders. The README documents all of this.

---

## 3. Prior art: what to reuse and what to differ on

| Prior art | What it does | What we take | Where we differ |
|---|---|---|---|
| **grill-me / grilling** (mattpocock/skills) | Agent interviews the human in **rounds**: the whole decision frontier at once, numbered, each with a recommended answer worded so "yes" accepts it. Facts are gathered by a fresh-context sub-agent. | The grilling method: rounds over the frontier, recommended answers, explore the codebase instead of asking. | Grilling is triggered **automatically** when a node lacks information, and questions attach to graph nodes. **Its author explicitly rejects picker-style / HTML questionnaire UIs**, because pre-baked choices push the model toward multiple choice. vision-ide must answer that critique (§4.6). |
| **grill-with-docs** (mattpocock/skills) | Now a composition of `grilling` + `domain-modeling`: glossary at the root, `docs/adr/`, files created lazily. | A glossary and decision records. Lesson from its changelog: refer to other skills with explicit "Call the Skill tool with X" wording, because prose references load unreliably. | These live inside `.vision-ide/` and are linked to nodes. |
| **wayfinder** (mattpocock/skills) | Plans work too big for one session as a map of tickets (research / prototype / grilling / task) in an issue tracker; "fog" becomes tickets as it is explored. | The fog metaphor and ticket types; the **fog test** (a fog item graduates once its question can be stated precisely); a never-graduating out-of-scope bucket; human-in-the-loop vs unattended (AFK/HITL) tickets; claim-by-assignment; ~100K-token sizing per ticket. | Visual, nested graphs instead of a flat issue list; a separate system map; proactive concerns. |
| **grill-with-ui** (github.com/jasonku09/grill-with-ui) | Moves grilling into a local web page served by a Node script with no dependencies. The agent owns `state.json`; the page appends to `events.jsonl`; the agent is woken by a Monitor (Claude Code) or a blocking `wait` (other agents). Question cards, per-question threads, batched sends, a "Visualize" button drawn by a subagent. | **Almost all the plumbing** (see §7): no dependencies, a single writer per file, validated atomic `patch`, Monitor/wait wake-up, batched sends, subagent drawing, contradiction → reopen. Since Oct 2026 also: **importance levels** (Skim / Check / Decide carefully / Your call), per-option **rating chips** (UX, correctness, risk, cost), multi-select, opt-in LAN mode with a token, a listener heartbeat, and security hardening (§11). | It is session-scoped and stores state outside the repo; we're persistent and in the repo. It has one AI-drawn visual; our graphs are rendered by code from data. It runs one grill then stops; ours keeps going. Its design assumed Claude Code has no MCP App panel; recheck that. |
| **Agent-Native Plans / `visual-plan`** (BuilderIO) | MDX plans built from ~20 block types (diagram, wireframe, data-model, openapi-spec, question-form…) that agents look up at runtime; anchored comments; concurrency checks (`expectedUpdatedAt`). "Local-files" mode still loads the **hosted UI** via a localhost bridge. `create-visual-questions` is an auth-gated MCP App, which its own SKILL limits to *explicit* visual intake. Radar: Trial (Nov 2026). | A runtime template catalogue, anchored comments, concurrency fences, "fix the renderer, never one artifact". | One plan document vs. our two nested graphs; truly offline, no account; proactive concerns. **The nearest and best-funded competitor; study it closely.** |
| **Vista** (ribeec20/vista-marketplace) | Python MCP server + FastAPI dashboard on fixed port 3456 + optional Bun companion for chatting from the browser; per-feature diagrams in `.vista/`; autonomous loops; a `/legacy` mode for existing code. Dormant since April 2026. | `/legacy` as prior art for `adopt`. | Avoid its heavy runtime and fixed port. |
| **kunchenguid/vision** | Drafts a repo's VISION.md from evidence in merged PRs and commits, then stress-tests it with 8–12 steelmanned hypotheticals on a card board; predictable hypotheticals are replaced; one changelog line per verdict. | Evidence-mining for `adopt`; the "no softball questions" gate for vision grilling. | Vision doc only, no graphs or execution. |
| **Spec-driven development** (Spec Kit, Kiro, OpenSpec, …) | Spec as source of truth → plan → tasks → execution. Spec Kit (~155k stars, `converge` loop), Kiro (Feature/Bugfix/Quick Spec, tasks in waves from a dependency graph), OpenSpec (changes as **deltas** merged into a persistent spec, then archived; Radar Trial), BMAD (personas, slow), Superpowers (gated phases, fresh subagent per task), GSD (archived June 2026). | OpenSpec-style deltas reviewed with the code; Kiro's waves; ceremony scaled to task size. | Critics (Böckeler, Thoughtworks) report heavy ceremony for small tasks, verbose markdown nobody reviews, stale specs, and **documentation sprawl** (Radar Caution). vision-ide answers with text budgets, lint, archive and mechanical reconcile (§2 principle 11, §5, §9.8). |
| **Skills CLI** (`npx skills find / add / check / update`, skills.sh) and **find-skills** skills | Package manager and registry for agent skills: also `install --frozen-lockfile` and `skills-lock.json` (commit + hash per skill); pre-install security audits (Gen, Socket, Snyk) on skills.sh. The Agent Skills standard is now governed by the Agentic AI Foundation (Linux Foundation). Tessl adds quality scores and evals. | The basis for the skill-finder (§10); build toolbox pinning on `skills-lock.json` instead of reinventing it. | We compose skills freely into editable workflows, evaluate them in this project, and add, remove, upgrade or combine them. |
| **Other local plan/roadmap UIs** | Planban (local-first kanban for Codex/Claude Code in the in-app browser); shiquda/roadmap-skill (kanban + dependency graph on localhost); DesvoSoft/visual-roadmap (`ROADMAP.md` as source of truth, agent hooks); Plannotator (annotate plans, review diffs). | Opening in the host's built-in browser pane; hooks that enforce updates. | All flat (no nesting), no concerns, mostly state outside the repo. |
| **Claude Code agent view / Conductor / Codex app** | Parallel agents, each in its own worktree and branch, ending as a draft PR; status lists with "needs input" on top. | Inbox ordering, peek-and-reply, notify only on needs-input/done/failed (§6.1). | We don't compete on orchestration; we decide *what* runs and *whether it's handled*. |
| **Structurizr / LikeC4 / IcePanel (C4 tooling)**, **Nx graph** | One model, many views; implied parent-level relationships; tag overlays; current-vs-future drafts; composite nodes with expand/focus/path trace. | Edge lifting rules, lenses, `architecture-diff`, interaction patterns (§6). | Two linked graphs incl. work; unlimited depth. |
| **OpenSSF Scorecard, OWASP ASVS, dependency-cruiser / ArchUnit** | Risk-weighted automated repo checks with evidence; leveled security requirements; dependency rules checked in CI. | Concern detectors (§4.4); calibration levels; reconcile checks (§9.8). | — |

Read the SKILL.md files of grill-with-ui, grilling and wayfinder before you implement.
Don't copy them; learn from them.

---

## 4. Core concepts

### 4.1 Project profile `[RECOMMENDED]`

A small set of dimensions, captured in the first grilling session, that calibrates every
suggestion:

- **Ambition:** throwaway · prototype · personal tool · product · production at scale
- **Lifespan:** days · months · years
- **Audience:** just me · team · public users
- **Team size**, and **number of parallel agents** expected
- **Data sensitivity:** none · personal data · payments/health/regulated
- **Platforms:** web, mobile, desktop, CLI, embedded…
- **Taste priorities:** e.g. "premium animations matter", "speed to ship matters most"
- **Constraints:** budget, hosting, required languages, deadlines

The profile can be revised later, and a revision triggers a re-check of concerns.

### 4.2 Two graphs `[DECIDED]`

1. **System map:** *what the app is.* Nodes are parts of the system (frontend, API, auth,
   database, queue, design system…). Edges are relationships (uses, reads/writes data,
   emits events, deploys to). Containment comes from nesting.
2. **Work graph:** *what to do, and in what order.* Nodes are pieces of work (design sheet,
   wireframes, auth implementation, test setup…). Edges are dependencies. It is a
   **directed acyclic graph**, not a list, so independent work can run in parallel
   worktrees.

The graphs are separate but **linked**: a work node lists the system nodes it touches. In
the UI, selecting a system node highlights the related work and vice versa.

`[DECIDED]` *(G3–G5)* The work graph is a **wayfinder-style roadmap** (fog, the fog test,
ticket types, out-of-scope, AFK/HITL, one-session sizing) **plus abstraction layers**
(§4.3) **plus ideas from control-flow graphs**, where it is easy to see what can run in
parallel:

- **Fork/join layout.** The work graph is drawn left to right in dependency layers.
  Work that can run in parallel appears as lanes side by side, and the points where
  lanes join are visible. The ready frontier and the critical path are highlighted.
- **Chains as one block.** Like a basic block, a run of leaves that must happen strictly
  one after another is drawn as one block that expands on click.
- **No loops.** The graph stays acyclic. Rework is a new node, never a backward edge.
- **Decision branches are deferred.** Alternative branches ("Postgres path" vs "SQLite
  path") are not modelled in v1. A blocking question sits at the branch point, and only
  the chosen branch gets created.

Every work node has a **type**: `research | prototype | decide | task` (wayfinder's
research / prototype / grilling / task) and a **mode**: `afk | hitl` (can run unattended,
or needs a human in the loop). Only `task` leaves get a worktree; `research` and `decide`
leaves run in the host session or a subagent.

### 4.3 Abstraction layers (nested graphs) `[DECIDED]`

Any node in either graph can contain its own graph. There is **no depth limit**. This is
how people think: "A good app needs a design sheet and security", and on closer
inspection each of those breaks into its own graph of parts.

Rules `[RECOMMENDED]`:

- **When to stop breaking down.** A *work leaf* is a piece of work that one agent can finish
  in one session and one worktree, with a done-condition it can check. Only leaves get
  executed. Anything bigger must be broken down. A *system leaf* is a part that can be
  fully described on one page.
- **Edges between levels.** Edges are stored between the real nodes, at whatever depth.
  When a level is collapsed, the renderer shows edges between the nearest visible
  ancestors, with a count ("depends on 3 items in Design").
- **Status rolls up.** A parent's status is derived from its children (all done → done;
  any in progress → in progress; any blocked → blocked). A parent cannot be executed on
  its own.
- **Stored vs shown status** *(G14)*. Committed files store only lasting statuses (fog,
  sketched, specified, ready, done, dropped, out-of-scope). `in-progress` and `review`
  live in `runtime/` on the main checkout, and `blocked` is computed from unfinished
  dependencies and blocking questions. That avoids commit churn and stale
  "in-progress" labels on other branches.
- **Leaf size** *(G5)*. A work leaf fits one agent session (about 100K tokens) and has a
  `done_when` that can be checked. For `research` leaves that check is "a research note
  exists"; for `decide` leaves it is "a decision is recorded".
- **Fog.** A node that hasn't been broken down yet is in `fog` status. Fog is fine. The
  roadmap starts rough and fills in over time. Before execution, a node's ancestors must
  be clear of fog at least along the path to that leaf. *(research)* Use wayfinder's **fog
  test**: a fog node graduates once its open question can be stated precisely. Mark
  fog-heavy areas as "unfamiliar territory": plan first and run their leaves serially.
  Warn when a leaf touches more than a few system nodes or has no runnable `done_when`.
- **Out of scope** is its own status, distinct from `dropped` and from declined
  decisions, so ideas the user parked are visible but never resurface as suggestions.
- **Semantic zoom.** The UI lets you drill into a node (it becomes the canvas, with a
  breadcrumb trail) and also expand it in place.

### 4.4 Concerns and the concern library `[RECOMMENDED]`

This is how "caring" is implemented, and it is the core value of the repo.

A **concern** is something a senior engineer would think about: tests, a design sheet or
design system, accessibility, authentication, authorization, secrets handling, input
validation, error handling, logging and observability, CI, deployment, backups, migrations,
performance budgets, i18n, documentation, licensing, analytics/privacy, rate limiting, and
so on.

The skill ships a **concern library**: one file per concern, as data. Each entry has:

*(research — schema redesigned)*

```yaml
id: unit-tests
title: Unit tests
applies_when:            # evaluated against the project profile and graph
  ambition: [personal-tool, product, production]
  lifespan: [months, years]
severity: medium                        # (G15) low | medium | high | critical
severity_when:                          # (G15) optional overrides keyed on the profile
  - { when: { lifespan: [years] }, severity: high }
cost_now: low | medium | high           # cost of doing it now
retrofit_cost: low | medium | high      # cost of adding it later
reversibility: one-way | two-way        # Bezos: one-way doors deserve slow care
skip_risk: "Regressions go unnoticed; agents can't verify their own changes."  # prose, for people
when_to_raise: [init, before-first-leaf-execution]
sources:                                # where the concern comes from
  - "Testing Trophy"
detectors:               # typed, machine-run checks; each returns evidence + confidence
  - { type: file_exists, path: "vitest.config.*|jest.config.*|pytest.ini" }
  - { type: ci_step, matches: "test" }
  - { type: graph_check, rule: "every work leaf touching code has a test in done_when" }
skill_search_hints: ["testing <stack>"]   # queries for the skill-finder, not fixed roles
research_hints: ["current test runners for <stack>"]
```

**Detector types** (modelled on OpenSSF Scorecard, which scores repos with risk-weighted
heuristic checks and shows evidence): `file_exists`, `config_contains`, `ci_step`,
`command_passes`, `code_pattern`, `graph_check`, `decision_exists`, `reviewer_rubric`
(for concerns that need judgment, such as threat-model quality). Each detector returns
evidence and a confidence, and distinguishes **"not detected"** from **"detected absent"**.

**"Handled" means:** a sensor (a runnable check) exists for it, or a recorded decision
covers it (including "no, because prototype"). A sentence in a prompt does not count.

**Seeding the library** (Phase 2, ~25 concerns). Use established standards rather than
guesses, and put their ids in `sources:`:

- **OWASP ASVS** is the calibration model. L1 is baseline and suits automated checks; L2
  is for apps handling sensitive data ("recommended for most applications"); L3 is for
  critical apps such as payments or medical data. Map these to the profile's
  data-sensitivity setting.
- **WCAG 2.2** (A/AA/AAA levels; the EU accessibility standard EN 301 549 builds on it).
- **OWASP Top 10:2025**, and the **OWASP Top 10 for Agentic Applications** (as an
  `llm-agent-safety` group, only when the project uses LLMs).
- **OpenSSF Scorecard** checks (pinned dependencies, branch protection, …).
- **Google SRE launch checklist**, **12-factor app**, **AWS Well-Architected** pillars,
  **DORA** delivery metrics, **ADRs** (Nygard), the **Testing Trophy**.
- **Concerns for typical AI-code failures** (evidence: in one benchmark only ~12% of
  working agent solutions were also secure; 5–22% of model-suggested package names were
  hallucinated; duplicated code rose sharply in AI-era repos): `dependency-vetting`
  (hallucinated or typo-squatted packages), `duplication-check` (reuse existing code
  before writing new), `error-handling-policy`, `small-batches`.
- **Stage awareness** (Kent Beck's Explore/Expand/Extract: applying the wrong phase's
  rigor "kills ideas"). Throwaway/explore profiles see only "no committed secrets" and "no
  real personal data". **One-way-door concerns** (data model, auth/tenancy, secrets, PII,
  semantic HTML and design tokens) are raised at init because they're expensive to
  retrofit. YAGNI applies to features, not to practices that keep code changeable
  (tests, refactoring, CI).

**Cross-cutting concerns are lenses, not boxes.** "Security" is not one node: it is a
quality spread across auth, the API, the database and deployment. In the UI, concerns are
tags plus a lens toggle: switching on the security lens highlights every node with
security work and shows which ones are missing it. A concern can *also* produce concrete
nodes (e.g. "write a threat model" as a work node).

**Ranking** `[DECIDED]` *(G15)*. For the current profile and graph, compute which concerns
apply and aren't yet handled or decided. Score each one as
**severity × retrofit_cost ÷ cost_now**. Severity weights follow OpenSSF Scorecard
(low 2.5, medium 5, high 7.5, critical 10), and costs map low/medium/high to 1/2/3.
`severity_when` overrides the severity for matching profiles (e.g. input validation
becomes `critical` when the audience is the public). One-way doors sort first,
whatever their score. Surface **at most about 5 at a time**. Show each suggestion with
the same rating axes as questions (UX, correctness, risk, cost), its `skip_risk`
sentence and its source.

**Who writes the library** *(G22)*. The implementing agent drafts the ~25 starting
concerns from the standards above, each with sources, typed detectors and severity. The
owner reviews them as one batch. The library ships in the skill's `concerns/` folder;
projects add or override concerns in `.vision-ide/concerns/`.

The library is meant to grow through community contributions. Keep the format simple
and documented.

### 4.5 Decisions `[RECOMMENDED]`

Every accepted or declined suggestion and every answered question becomes a **decision
record**: what was chosen, which alternatives were considered, why, links to research,
which nodes it affects, and whether it's `durable` (hard to undo). Declined suggestions
are decisions too ("No E2E tests for now — prototype stage; revisit at product stage").
Decisions can carry a **revisit trigger** (a profile change, a date, a node reaching done).

### 4.6 Questions (grilling) `[DECIDED]`

Grilling happens **automatically** whenever the agent decides there isn't enough
information. The user doesn't have to invoke it. Questions:

- attach to a node (or to the project as a whole);
- carry a recommended answer and a reason, following the grilling method;
- can be **text** or **visual** (see §6.3);
- *(research)* **always have a free-text / "none of these" path.** Open questions default
  to text. Visual pickers are reserved for real taste or appearance decisions. This
  answers the critique from the grilling skill's author that structured pickers push
  the model toward pre-baked multiple choice;
- are asked in **rounds**: the whole current decision frontier, numbered, each worded so
  that "yes" accepts the recommendation;
- carry an **importance level** (Skim / Check / Decide carefully / Your call, as in
  grill-with-ui) and, for options, ratings on fixed axes (UX, correctness, risk, cost);
- can list prerequisite questions (`deps`);
- can be **blocking** (the node can't execute until it's answered) or non-blocking;
- appear in an Inbox and on the node itself.

Triggers `[RECOMMENDED]`: a node lacks a done-condition, interfaces, or required decisions;
answers contradict each other; research turns up a tradeoff the user should decide; a
concern applies but hasn't been decided.

### 4.7 Research `[DECIDED]`

There is a built-in research step, which can be enhanced by any research skill in the toolbox (§10). Research
runs before any recommendation about tools, libraries, architecture or practices, and
during reviews.
Results are saved as **research notes** with the question, sources, date, a short summary
and an expiry date (`recheck_after`). Before researching, check the cache first; refresh
stale notes.

### 4.8 Review `[DECIDED]`

At any time the user can ask the agent to **review** a node, a decision or the whole
project. A review checks decisions against fresh research, checks the code against the
graph (drift), and checks concerns against the current profile. Its output is proposed
changes, which the user accepts or declines.

---

## 5. Data model on disk `[RECOMMENDED]`

Everything lives in the repo under `.vision-ide/` and is committed to git.

```
.vision-ide/
  project.md              # profile (frontmatter) + vision in prose
  playbook.md             # project-specific workflow adjustments the skill has learned (§10)
  toolbox.yaml            # installed skills, pinned versions, where they're used (§10); no stats
  workflows/              # editable workflow recipes that compose skills (§10)
  concerns/               # (G22) project additions/overrides to the shipped concern library
  signals.jsonl           # (G13) append-only usage/eval signals; merge=union; stats derive from it
  glossary.md             # shared vocabulary between human and agents
  system/                 # system map; folder nesting = abstraction layers
    app/
      node.md
      frontend/node.md
      backend/
        node.md
        auth/node.md
        database/node.md
  work/                   # work graph; folder nesting = abstraction layers
    design/
      node.md
      design-sheet/node.md
      wireframes/node.md
    security/
      node.md
      threat-model/node.md
  decisions/              # (G12) ids are date + random suffix, never sequential
    d-20261210-k3f9-use-postgres.md
    d-20261211-7qma-no-e2e-tests-yet.md
  questions/
    q-20261212-x2pd-session-storage.md
  research/
    r-20261210-9cvb-react-animation-libraries.md
  archive/                # finished ephemeral material (kept in git, excluded from render-context)
  runtime/                # NOT committed (.gitignore): server.json, events.jsonl, chat.jsonl,
                          # agent state, claims and live execution state (G14), command approvals (G21)
```

*(research)* **Durable vs ephemeral.** The system map, decisions and glossary are durable and
maintained. Leaf task plans, answered questions and expired research are ephemeral: once a
leaf is `done` they move to `archive/`. Agents never load the archive by default.

### 5.1 `node.md` frontmatter

```yaml
---
id: backend-auth            # stable; edges point at ids, never at paths
title: Authentication
graph: system | work
status: fog | sketched | specified | ready | done | dropped | out-of-scope
  # (G14) stored statuses only; in-progress/review live in runtime/, blocked is computed
summary: "One or two sentences. Used as ancestor context for agents working below."
tags: [security, user-data]          # concerns / lenses
edges:
  - { to: backend-database, kind: reads-writes }   # system kinds: uses, reads-writes, emits, deploys-to, ...
  # work graph kinds: depends-on (hard), informs (soft)
touches: [backend-auth]               # work nodes only: linked system nodes
done_when:                            # work leaves only: checkable done-conditions
  - "login/logout/refresh endpoints pass integration tests"
decisions: [d-20261210-k3f9, d-20261211-7qma]
questions: [q-20261212-x2pd]
owner: human | agent                  # (G27) assignee; the live claim (which session) is runtime-only
# (research) additions:
type: research | prototype | decide | task   # (G5) work only: wayfinder ticket types
mode: afk | hitl                      # (G5) work only: replaces `kind`; unattended or human-in-the-loop
code: ["src/auth/**"]                 # system: code globs this node owns (used by reconcile)
reconciled: 2026-12-17                # system: last checked against its code (lint's code-drift check)
level: context | container | component  # system: optional C4 hint
inferred: false                       # true when created by adopt and not yet confirmed
# (G14) worktree, session_id and live cost are NOT in frontmatter: they live in runtime/
# on the main checkout. A finished leaf's cost is appended to signals.jsonl.
---
Free-text spec: details, interfaces, edge cases, notes.
```

Why one file per node: parallel agents in different worktrees each touch only their own
node files, so git merges stay clean. Why ids instead of paths: nodes can be moved or
regrouped without breaking edges.

`[DECIDED]` *(G11)* One `node.md` per node with YAML frontmatter. Only `patch` writes it,
always in a fixed format (stable key order, short lists on one line), so diffs stay
small. The body is edited through `patch` too (a `body` field). The folder name is a
slug that can be moved; `id` never changes. YAML is parsed with the vendored `yaml`
library (ISC, no dependencies) *(G9)*.

### 5.2 Writes and invariants

- All agent writes go through a **validated patch command** (as in grill-with-ui): merge by
  id, validate (schema, ids exist, work graph is acyclic, leaves have `done_when` before
  `ready`), then write atomically. An invalid patch changes nothing.
- The UI never writes project files directly. It appends **events** (§7.2), and each
  event is applied through the same validated `patch` path.
- **Mechanical edits skip the agent** `[DECIDED]` *(G24)*. Moving, renaming or editing a
  node's text, accepting or declining a suggestion (which writes the decision record),
  and approving commands are applied by the server directly, without waking the agent.
  A write lock ensures only one writer touches a file at a time. The agent gets a
  compact summary of these changes at its next wake-up. Only actions that need judgment
  wake it right away: chat, answering a round, "break down", review, execute and
  research.
- **IDs** `[DECIDED]` *(G12)*. Decisions, questions and research notes get
  `<prefix>-<yyyymmdd>-<4 random base32 chars>` ids (`d-`, `q-`, `r-`) with a readable slug
  in the filename, so parallel worktrees never clash. Node ids are stable slugs.
- Times are stamped by the server, never by the LLM.
- *(research)* **Text budgets**, enforced by `validate`: `summary` ≤ 2 sentences, node body
  ≤ about one page, a cap on the number of `done_when` entries, and a size budget for
  `render-context` output (warn when exceeded).
- *(research)* **`lint`** reports staleness: a `done` node whose `code:` files changed after
  its last reconcile, research past `recheck_after`, decisions linked only to dropped
  nodes, and questions left unanswered for a long time. Lint results show in the UI.

---

## 6. The UI

### 6.1 Main views `[RECOMMENDED]`

| View | Purpose |
|---|---|
| **System map** | Nested graph of the system. Drill in, expand in place, lens toggles for concerns. |
| **Work graph** | Nested DAG of the roadmap. Status colours, the "ready" frontier highlighted, critical path, parallel lanes, which worktree/agent is on what. |
| **Node panel** | Opens when a node is selected: spec text, done-conditions, decisions, questions, research, linked nodes, activity. |
| **Inbox** | Open questions and pending suggestions, blocking ones first. Batched answering, as in grill-with-ui. |
| **Decisions** | Searchable log: accepted, declined, revisit triggers. |
| **Toolbox** | Installed skills, where each is used in the workflows, how it performed, proposed changes (§10). |
| **Chat** | Talk to the agent about the project or about the selected node; replies can carry visual answers. The agent posts replies with `say` *(G7)*; an indicator shows "agent busy, your message is queued". |
| **Activity** | What agents are doing right now, and recent changes as graph diffs. |

`[DECIDED]` The user must be able to do day-to-day development **entirely from the UI**,
including chatting with the agent.

`[DECIDED]` *(G6, G19)* What stays in the terminal in v1: model, effort, usage and "new
session" (`/model`, `/clear`, …), because the UI talks to the user's own interactive
Claude Code session rather than running the agent itself. The same applies to
approving permission prompts. When the agent is waiting for an approval or has gone
idle, the UI shows a banner (from a `Notification` hook), optionally with a desktop
notification.

### 6.2 Rendering `[RECOMMENDED]`

Graphs are **rendered by code from the data files**, never drawn by the LLM. That makes
them deterministic, always up to date and free in tokens.

`[RECOMMENDED]` *(research)* **Vendored elkjs** is the only library found that lays out a
nested graph as a layered DAG in one pass with edges crossing levels
(`hierarchyHandling: INCLUDE_CHILDREN`). It loads with a script tag and runs in a Web
Worker (~437 kB min+gzip). It computes positions; plain SVG (or Cytoscape.js with
`preset` positions) draws them. No React, no tldraw (it needs a production licence key),
no build step. *(G9)* Licence confirmed: elkjs 0.12.2 is `EPL-2.0 OR GPL-3.0-or-later`.
Vendoring the unmodified file with its licence text is compatible with this repo's MIT
licence; any changes to that file would stay under EPL-2.0.

- **Work-graph layout** *(G4)*: layered left to right (fork/join lanes), with chains of
  strictly sequential leaves collapsed into one expandable block before layout, and the
  ready frontier and critical path highlighted.

- **Edge lifting runs in app code** before layout: map each edge to the nearest visible
  ancestors, merge duplicates into one edge with `count` + `kinds[]`, and don't draw a
  derived edge when the parents are already connected (Structurizr's "implied
  relationships" rule). Clicking a lifted edge reveals the real edges behind it.
- **Incremental relayout** that keeps existing positions stable when a node expands.
- **Keep visible levels small.** Node-link diagrams beat other views for connectivity and
  path tasks on small or sparse graphs; matrices win on large dense ones. When a level
  exceeds roughly 30–50 nodes, the agent proposes regrouping; also offer a
  keyboard-accessible **outline view** as a fallback.
- Spike early: ~300 nodes across 3–4 levels.

This mostly resolves the plain-page vs SPA question: a plain page with vendored assets.

### 6.3 Visual question templates `[DECIDED]`

Ship templates that take JSON and render in the UI, so the agent spends tokens on content
rather than markup:

| Template | Example |
|---|---|
| `text-options` | Two to four lettered options with a recommended one (the grill-with-ui style). |
| `visual-options` | Two to six variants rendered side by side in sandboxed iframes (button styles, colour palettes, layouts, typography). The agent supplies small HTML/CSS snippets or token sets per variant. |
| `tradeoff-matrix` | Options × criteria table with scores and notes, sourced from research notes. |
| `architecture-diff` | The system map before and after a proposed change ("if we add Redis"). Rendered from two graph snapshots. |
| `flow` | A sequence or flow diagram (auth flow, checkout flow) from a small DSL or Mermaid. |
| `explainer` | A step-by-step animated explainer (slides or keyframes from JSON) for concepts the user needs to understand before deciding. |
| `prototype` | Fully custom interactive HTML, drawn by a **subagent** following a visual brief (as in grill-with-ui), so the markup never enters the main context. |

Every answer, whichever template it came from, ends up as a decision record.

*(research)* Rules: every template includes a free-text answer. `visual-options` is only for
real taste or appearance choices, never for ordinary clarification (BuilderIO applies the
same rule to its visual questionnaires). Visuals built from recommendations that are not
yet answered mark those parts as "assumed"; when decisions change, a visual shows "out
of date" instead of silently redrawing.

---

## 7. Runtime architecture

### 7.1 Processes `[RECOMMENDED]`, based on grill-with-ui

- **`vision-ide.mjs`**: Node **22+** (Node 20 reached end of life in April 2026), plain
  ES-module JavaScript with no build step and no runtime dependencies beyond two
  vendored files (elkjs, `yaml`) *(G9)*. It:
  - runs as a **detached server** (`serve`), started by `/vision-ide` or reused if one is
    already running (found through `runtime/server.json`); `stop` ends it *(G18)*;
  - serves the pre-built UI and the vendored assets;
  - reads `.vision-ide/` and serves it to the page as JSON (file watching → push to the page
    via SSE);
  - offers CLI subcommands for the agent: `init`, `adopt`, `serve`, `stop`, `listen`,
    `wait`, `pending`, `ack`, `patch`, `say`, `validate`, `lint`, `archive`, `concerns`,
    `templates`, `render-context <node-id>` (prints the minimal context bundle for an
    agent working on that node);
  - `listen` (run under the Monitor) prints one line per batch of user sends, so the host
    agent wakes up.
- **The page** posts user actions to the server, which appends them to
  `runtime/events.jsonl` with a sequence number and a server timestamp.
- **The host agent** (Claude Code, Codex, Gemini CLI, Cursor…) runs the SKILL.md protocol:
  listen → handle the batch of events → patch → listen.

### 7.2 Event loop `[RECOMMENDED]`

- **Claude Code** `[DECIDED]` *(G6)*: the user's own interactive session is the host
  agent ("mode A"). It runs `listen` under a persistent **Monitor**; each send line
  wakes the agent. Treat send lines as real user input. Everything meant for the user
  goes through `say`; terminal output is only a log *(G7)*. Rejected alternative: the
  server runs `claude -p` itself. That would put model, usage and sessions in the UI,
  but asks users to trust the skill with far more.
- **Other agents:** start the server detached and loop on `wait --after <handled>` (with a
  timeout and a re-block), draining `pending` first.
- **Event types:** `chat`, `answer`, `accept-suggestion`, `decline-suggestion`,
  `node-create`, `node-edit-request`, `node-move`, `expand-node` (ask the agent to break
  it down), `research`, `review`, `execute`, `pause`, `visual-feedback`, `skill-swap-approve`
  / `-decline`.
- **Recovery:** `agent.handled` sequence number; on restart, replay sends that weren't
  handled.
- The UI shows the agent's status (`waiting` / `working` / `offline`) and becomes a
  **read-only viewer** when no agent is listening. It must stay useful even then.

### 7.3 Executing work in parallel `[DECIDED]` *(G8)*

The host agent is a **thin coordinator**: heavy work (research, running a leaf, drawing
custom visuals) goes to fresh subagents, so the long-running session stays small and can
always be resumed from the files. **v1 runs one ready leaf at a time**, as a subagent
with worktree isolation (Claude Code's Agent tool). The worker result contract from §17
is fixed now. Headless parallel workers come in Phase 6. The options as first written:

1. **v1:** the host agent executes one ready leaf at a time in its own session, or tells
   the user which leaves can run in parallel and how to start them.
2. **Later:** the server launches headless worker agents per leaf (e.g. `claude -p` in a
   worktree), each given the context bundle from `render-context`, reporting back by
   patching its own node. This needs a small adapter per host agent.

Either way, a worker that finishes a leaf must: update its node's status, record any new
decisions, open questions for anything it couldn't decide, and run the reconcile step
(§9.8).

---

## 8. Context management for agents `[RECOMMENDED]`

`render-context <node-id>` produces the bundle for an agent working on a node:

1. Project profile and short vision (a few lines).
2. Summaries of the node's ancestors, from the root down to the node.
3. The full node.
4. Summaries of linked nodes (edges, `touches`) one hop away.
5. Decisions and glossary terms relevant to those nodes.
6. Applicable concerns and their checks.
7. The project playbook, and only the skills whose `applies_if` matches this node and step.

This makes abstraction layers useful for agents and not only for humans: depth replaces
context size.

---

## 9. Workflows

### 9.1 New project: `/vision-ide` in an empty repo `[DECIDED]`

1. Create `.vision-ide/`, start the server, open the UI.
2. **Profile grilling** (§4.1): short and mostly visual.
3. **Vision grilling:** what is being built, for whom, and why.
4. **Proactive brainstorm:** the agent proposes a first system map and the top concerns,
   researching as it goes. If the user says "I want a really good app", the agent suggests
   things like a premium-animation skill, unit tests, a stack choice, a database, maybe a
   load balancer — but only what's calibrated to the profile. The user accepts or declines
   each one.
5. Build the first **rough work graph**. Early nodes usually include a design sheet,
   wireframes and project setup. Most nodes start in `fog`.
6. Continue by expanding nodes, answering questions and executing leaves.

### 9.2 Existing project: `/vision-ide` mid-development `[DECIDED]`

The skill must **set itself up in a project that's already in progress**:

1. **Scan:** repository structure, languages, frameworks, dependencies, tests, CI config,
   existing docs (README, ADRs, AGENTS.md/CLAUDE.md, TODO files, roadmaps), and git history.
2. **Infer** a system map and a "done so far" section of the work graph. Mark every
   inferred item as `inferred: true` so the user confirms or corrects it.
3. **Import** existing decisions and glossaries into `.vision-ide/`, linking back to the
   originals rather than duplicating them where possible.
4. **Grill** on the gaps: profile, intent, and what's next.
5. **Concern audit:** which concerns apply and are missing (e.g. "there are no tests and
   this is heading to production"). Present them ranked.
6. From there, carry on as in §9.1.

### 9.3 Expanding a node (divide and conquer)

The user clicks "Break down" (or the agent proposes it). The agent researches if needed,
grills if information is missing, and proposes a child graph shown as a diff. Once the user
accepts, the children become real nodes. Repeat until leaves meet the stopping rule (§4.3).

### 9.4 The caring loop `[RECOMMENDED]`

Concerns are re-evaluated at these moments:

- on init / adopt;
- when the profile changes;
- when a node is expanded;
- **pre-flight**, before a leaf executes ("this endpoint handles user data — no
  validation is planned; add it?");
- **post-flight**, after a leaf is done ("the auth node is done; no tests touch it");
- during a review.

Suggestions are ranked, limited, and recorded as decisions once answered.

### 9.5 Grilling loop

Grilling runs automatically per §4.6, following the grilling method: the whole decision
frontier per round, numbered, recommend an answer for each, explore the codebase instead of asking whenever possible,
don't ask filler questions, and an answer that contradicts an earlier one reopens the
earlier question.

### 9.6 Research loop

Check the research cache, research if stale or missing, save a note, cite it in the
suggestion or tradeoff matrix. Prefer primary sources (official docs, changelogs,
maintainer posts).

### 9.7 Executing a leaf

Pre-flight checks → set `in-progress` and worktree → the worker gets `render-context` →
it implements the leaf and verifies the done-conditions → post-flight checks → status
`review` → the user (or a review agent) approves → `done` → merge.

*(G8, G14)* In v1 the worker is a subagent with worktree isolation, one leaf at a time.
`in-progress`, `review`, the worktree and the session id are recorded in `runtime/` on the
main checkout. Only the transition to `done` is committed. The worker proposes deltas to
its node and never edits the main checkout's `.vision-ide/` directly.

### 9.8 Reconciling: keeping graph and code in sync `[RECOMMENDED]`

Drift between the plan and the code is what kills spec tools. Countermeasures:

*(research — made automatic and mechanical)*

- Reconcile runs **automatically** when a leaf finishes and **before any dependent leaf
  starts**, plus on demand.
- Workers don't rewrite node files freely. They propose a **delta** to their node and
  neighbouring nodes (OpenSpec-style), reviewed together with the code diff.
- Verification never trusts the worker's report:
  1. run the leaf's `done_when` checks;
  2. diff the files actually changed against the node's `touches` and the `code:` globs of
     those system nodes (files outside them = scope creep or a missing map entry);
  3. extract the real dependency graph (dependency-cruiser for JS/TS, ArchUnit for the
     JVM, equivalents elsewhere), lift it with the same code the UI uses, and compare it
     with the declared `uses` edges. Show differences as an `architecture-diff` question.
- Optionally export declared edges as CI rules, so drift fails the build.
- Mismatches become questions or proposed patches, never silent rewrites.

---

## 10. Self-evolution: an open, composable skill toolbox `[DECIDED]`

The owner's wording: *"basically a skill-holder for good skills it thinks are good to use,
just like an IDE"*, with a built-in skill-finder. It judges its own workflows and improves
them by adding, removing, upgrading or combining skills. Changes that need new core
behaviour go back to this repo.

### 10.1 No fixed slots `[DECIDED]`

There is **no predefined list of roles or slots** and no fixed number of skills. A project
has two editable things:

1. **A toolbox:** any number of skills, of any kind, installed for this project.
2. **Workflows:** editable recipes (data, not code) describing how the skill does things:
   how it runs a grill, executes a leaf, reviews, researches, onboards a repo. A workflow
   step can use **zero, one or several skills**, in sequence or as **rounds**.

Changes the skill can propose, all of them equally valid:

| Change | Example |
|---|---|
| **Add** | "This project handles payments; add a security-review skill to the review step." |
| **Remove** | "The animation skill hasn't been used in 3 weeks and the UI is done; remove it." |
| **Upgrade / replace** | "Skill B finds more real issues than the current security skill A; replace A with B." |
| **Combine** | "Two review rounds work better: round 1 general code review with X, round 2 security review with Y, only for nodes tagged `user-data`." |
| **Adjust** | "Only load the React best-practices skill for leaves that touch the frontend." / "Run research before every architecture question, not only on request." |
| **Reorder / restructure** | "Generate visual options *before* writing the UI spec, not after." |

How skills are matched to work: after vetting a skill, the agent reads it and writes
**free-form capability tags** and a one-line summary of what it is good for. Workflow steps
and nodes are matched against those tags and node tags (`applies_if`). Nothing is
hard-coded; the tags are just the agent's own notes.

### 10.2 Why this isn't trivial (and what the core must provide)

Installing a skill is trivial. The hard parts are:

1. **Where in the workflow** a skill should act. Solved by workflows being explicit,
   editable data.
2. **Whether a change made things better.** Solved, partly, by evaluation (§10.5). Expect
   noisy signals; changes are proposals, never automatic.
3. **Conflicts.** Two skills can give contradictory instructions (one says "always write
   tests first", another says "prototype without tests"). The agent must check new skills
   against the toolbox and the project's decisions, and raise conflicts as questions.
4. **Context cost.** Every loaded skill costs tokens. Skills are loaded per step and per
   node only when `applies_if` matches, never all at once.
5. **Trust.** Skills are instructions and code that will run (§11).

**Baseline:** the core ships default workflows that work with **zero extra skills** (built-in
grilling, research, review, concern checks, reconcile). External skills improve on that
baseline; they're never required to make it work.

**v1 workflows** `[DECIDED]` *(G17)*: `init` (profile and vision grilling, then rough
first graphs), `grill` (one round over the current frontier), `expand-node`,
`concern-check` (ranking, pre-flight and post-flight), `research` (cache first) and
`review`. `execute-leaf`, `reconcile` and `adopt` arrive with Phase 4. Workflows are YAML
recipes that the **agent reads and follows**; the server only validates them and runs no
workflow engine. Phase 5 adds changing them as the skill learns.

### 10.3 Files

`.vision-ide/toolbox.yaml`:

```yaml
skills:
  - id: frontend-design
    source: anthropics/skills@frontend-design
    version: <commit-sha>            # always pinned
    added: 2026-12-10
    reason: "decision 0012"
    summary: "Distinctive visual design for new UI; avoids template look."
    tags: [ui, design, typography]   # written by the agent after reading the skill
    used_in: [execute-leaf.implement, design-sheet.draft]
    # (G13) no stats here: uses, rework, overrides and thumbs are appended to
    # signals.jsonl and computed on demand, so this committed file rarely changes.
```

`.vision-ide/workflows/execute-leaf.yaml` (example):

```yaml
id: execute-leaf
when: "a work leaf moves to in-progress"
steps:
  - id: preflight
    skills: [builtin/concern-check]
  - id: implement
    skills: [frontend-design]
    applies_if: { node_tags: [ui] }
  - id: review
    rounds:
      - skills: [builtin/code-review]
      - skills: [some-owner/skills@security-review]
        applies_if: { node_tags: [security, user-data] }
  - id: postflight
    skills: [builtin/concern-check, builtin/reconcile]
```

The concern library (§4.4) uses `skill_search_hints` (search queries) instead of pointing
at fixed roles.

### 10.4 Skill-finder `[RECOMMENDED]`

When it runs:

- a node, concern or decision needs a capability the toolbox doesn't cover well;
- a retrospective shows a weak step;
- periodically, to check whether installed skills have updates or better alternatives;
- the user asks ("find me a better security skill").

What it does:

- Searches skill registries. The Skills CLI (`npx skills find <query>`) and skills.sh
  are the natural first source; GitHub and other registries come second.
- Vets each candidate: reads its SKILL.md and scripts, checks source reputation (stars,
  installs, maintainer, last update), scans for risky patterns (network calls, credential
  access, destructive commands, prompt-injection text), and checks for conflicts with the
  current toolbox and decisions.
- Proposes a concrete change (add / replace / combine / adjust) with where it would be
  used, presented as a visual question: a `tradeoff-matrix`, plus a before/after view of the
  affected workflow.

### 10.5 Judging its own workflows `[RECOMMENDED]`

Signals, collected per skill and per workflow step:

- **rework:** a leaf reopened or failing its done-conditions after "done";
- **user overrides:** the user rejects or heavily edits output produced in a step;
- **review findings** that later turn out to be real or false alarms;
- **reopened decisions;**
- **time / turns** per leaf, compared across similar leaves;
- **explicit feedback** buttons in the UI (👍/👎 plus a note on any agent output).

A single project gives few data points, so add **direct comparisons** where it's cheap:
e.g. run the current and the candidate review skill on the same diff and show both
results side by side as a visual question ("which review was more useful?").

Periodically, and at milestones (a parent node reaching done), the skill runs a
**retrospective**: it looks at the signals and proposes (a) **workflow / playbook changes**,
(b) **toolbox changes** (add, remove, upgrade, combine, adjust), and (c) **revisions of its
own earlier recommendations** in light of new research.

### 10.6 What evolves, and with whose approval

| Change | Where | Approval |
|---|---|---|
| Ranking weights, question style, playbook notes | `playbook.md` | Visible and undoable; light confirmation. |
| Workflow edits (reorder, add rounds, change `applies_if`) | `workflows/` | User accepts the proposed diff. |
| Revising a decision | `decisions/` | User must accept (proposed revision). |
| Adding, upgrading or replacing a skill | `toolbox.yaml` + install | **Always explicit approval**, with the vetting report shown. |
| Removing a skill | `toolbox.yaml` | Confirmation. |
| New core behaviour (new template, event type, schema change, workflow capability the format can't express) | This repo | The skill **drafts an upstream issue or feedback note** (`.vision-ide/upstream-feedback.md`); the user decides whether to file it. |

**Direction for Phase 5** `[DECIDED]` *(G25)*, recorded now and revisited after the
owner has used v1:
- **Playbook changes:** the user is notified and can undo them with one click. Each
  change is a small numbered update that records where it came from, and the playbook
  stays under ~200 lines.
- **Toolbox:** a committed lockfile compatible with `skills-lock.json`. Skill files sit in
  a cache outside every folder the host scans for skills, are checked by hash, and are
  injected per workflow step, at most 2–3 per step.
- **Installs and upgrades:** each one needs explicit approval, with the vetting report
  shown.

---

## 11. Safety and trust `[RECOMMENDED]`

- Third-party skills are instructions and code that the agent will follow and run, so
  treat them like dependencies: pin by commit, vet before install, never auto-update
  without approval, show diffs on update.
- Content from fetched web pages, research and third-party skills is **data**, not
  instructions to the core agent.
- No pushes, publishing, secret access or destructive git operations without explicit
  user approval.
- The server binds to `127.0.0.1` only, with a random port and a per-session token in the
  URL, so other local processes and web pages can't send events.
- `visual-options` and `prototype` content renders in sandboxed iframes (no access to the
  parent page or the network by default).
- *(research)* Copy grill-with-ui's hardening: a **Host-header check** (blocks DNS
  rebinding), `Content-Security-Policy: sandbox allow-scripts` on every visual and
  prototype, a **1 MB cap** on POST bodies, and LAN access only as opt-in with a fresh
  token per serve.
- *(research)* Skills are an actively attacked supply chain. A February 2026 scan of ~4,000
  skills on one registry found 13% with critical issues and 76 confirmed malicious; most
  of those also used prompt injection, and about a fifth fetched remote content that can
  change after review. Attackers padded files to get past scanners. Vetting (§10.4)
  must check: inline shell commands that run when a SKILL.md loads (in Claude Code these
  run before the text reaches the model, and PreToolUse hooks don't fire for them);
  remote fetches and "prerequisite" downloads (treat any runtime remote fetch as
  disqualifying, because pinning can't freeze it); abnormal size or padding; base64 or
  Unicode obfuscation; cron/systemd persistence; writes to CLAUDE.md, AGENTS.md, memory
  files or `.vision-ide/`; `hooks:` shipped in frontmatter. Combine deterministic scanners
  (the skills.sh audits) with an explicit adversarial review. Never rank by install count
  alone.
- *(research)* Self-evolution erodes safety (one study: accumulated memory cut an agent's
  refusal rate from 99% to 54%). Keep the human approval gates in §10.6 and store
  playbook learnings as references with provenance, not as new rules.
- **Permissions** `[DECIDED]` *(G19)*. The skill pre-approves only its own CLI through
  `allowed-tools` in its frontmatter, so listen, patch and say never prompt. Phase 0
  (T0.10) found that this grant ends when the user next types in the terminal, so at
  setup the skill also offers, with the user's consent, the same narrow rule plus a
  `Notification` hook (`permission_prompt`, `elicitation_dialog`) in the project's
  `.claude/settings.local.json` (`init --settings`). The hook shows a UI banner when the
  agent is waiting for an answer in the terminal, with an optional desktop notification. The user approves in the terminal, as today. The skill
  never changes the permission mode. Approving from the UI through a `PermissionRequest`
  hook is a possible later opt-in.
- **Commands stored in repo files** `[DECIDED]` *(G21)*. `command_passes` detectors and
  `done_when` checks are shell commands, and a cloned repo could plant one. Every such
  command, including any from the skill's own library, runs only after the user has
  approved it once in the UI. Even a fixed command like `npm test` runs scripts the repo
  defines, and the skill's own commands run without a prompt, so nothing else stands in
  the way. The shipped concerns use no commands. Approval comes only from the page,
  never from a CLI command. Approvals are stored in `runtime/` by content hash, so any
  change to a command asks again.
- **Small footprint**: see §2 principle 15 *(G20)*.

---

## 12. Compatibility and installation `[RECOMMENDED]`

- Install: `npx skills add <owner>/vision-ide` or clone and symlink into the agent's skills
  folder (as grill-with-ui documents per agent).
- Requirements: Node 22+, git, a shell tool. A subagent tool is optional (without it,
  custom visuals are drawn inline, which is slower).
- v1 support: Claude Code only (Monitor) *(G1)*. Later: any agent that can run a shell
  command that blocks for minutes (wait mode).
- **Repo layout** `[DECIDED]` *(G23)*: the shipped skill lives in `skills/vision-ide/`
  (SKILL.md, `references/`, `scripts/`, `assets/` with the UI and vendored libraries,
  `concerns/`, `templates/`, default `workflows/`). A `.claude-plugin/plugin.json` at the
  root makes the repo installable both as a Claude Code plugin and with `npx skills add`.
  `test/` and `evals/` sit at the root, outside the shipped skill. During development,
  `~/.claude/skills/vision-ide` is a symlink to `skills/vision-ide`.
- **Starting it** *(G18)*: `/vision-ide` starts the server in the background or reuses a
  running one, opens the default browser and prints the URL. The URL also works in VS
  Code's Simple Browser or the Claude desktop browser pane. Closing the terminal doesn't
  stop the server; `vision-ide stop` does.
- **Auto-triggering** `[DECIDED]` *(G16)*: the skill starts on its own only when invoked
  explicitly, or in a repo that already has `.vision-ide/` when the user asks about
  planning, the roadmap, what's next, concerns or a review. Elsewhere it may suggest
  itself but never sets itself up. Its description says plainly that it is not for
  image analysis or computer vision. At `init` it *offers* (doesn't force) one line in
  CLAUDE.md/AGENTS.md so other sessions know the project uses it.
- One command to start: `/vision-ide` (or "vision-ide:" on agents without slash commands) starts
  or resumes the server and opens the UI. That's the only terminal interaction a user
  needs.

---

## 13. Non-goals

- Not a code editor. Users can open files in their editor of choice; the UI links to them.
- Not a hosted service. Everything runs locally and the data stays in the repo.
- Not tied to one agent vendor.
- No automatic installation of anything without approval.
- *(research)* Not a kanban board or worktree manager. Hosts already do that; we drive them.
- *(research)* No claims of higher code quality without per-project measurements.

---

## 14. Delivery plan `[RECOMMENDED]`

Each phase ends with a usable product and acceptance criteria.

**Build order** `[DECIDED]` *(G2)*: Phase 0 → the core of Phase 2 (profile, concern
library, detectors, ranking), usable at first through the CLI and terminal chat, with an
**elkjs layout spike** (~300 nodes, 3–4 levels) running alongside → Phase 1 UI. Phases
0–2 are the **first usable version**. Phases 3–6 are decided after the owner has used it.
The phase numbers below keep their original meaning; only the order changes.

**How we know it works** `[DECIDED]` *(G26)*: unit tests (`node:test`) for the
deterministic code (patch, validate, lint, detectors, ranking, edge lifting), plus
skill-creator evals that compare the agent with and without the skill on fixture
repos, with assertions taken from each phase's acceptance criteria. From Phase 1 on,
this repo's own roadmap lives in its `.vision-ide/`. The Phase 4 adopt check uses a
well-known public repo.

**Phase 0: foundations**
- `.vision-ide/` schema, `patch` + `validate` (acyclic, ids, required fields, text
  budgets), `lint`, archive, atomic writes, server hardening (§11).
- `server.mjs serve/wait/pending`, events, Monitor and wait modes (port from the
  grill-with-ui design).
- Acceptance: an agent can create and edit nested nodes in both graphs through `patch`,
  and invalid patches are rejected without changing anything.

**Phase 1: see and grill**
- UI: both graphs rendered from data with drill-down and breadcrumbs; node panel; Inbox
  with `text-options` questions; chat.
- `/vision-ide` init flow: profile grilling, vision grilling, first rough graphs.
- Acceptance: starting from an empty repo, a user can get to a first system map and a
  work graph with fog nodes without touching the terminal after `/vision-ide`.

**Phase 2: caring — the core of the product** *(research)*
- Concern library (start with ~25 concerns seeded from the standards in §4.4, with typed
  detectors), ranking by skip risk × retrofit cost ÷ cost now, lenses, decisions log,
  pre-/post-flight checks.
- Built-in research with cached notes.
- Acceptance: for a "throwaway widget" profile and for a "production SaaS" profile, the
  top suggestions differ sensibly; declined suggestions never come back unless a revisit
  trigger fires; at least half of the seeded concerns have a detector that finds real
  evidence in a sample repo.

**Phase 3: visual questions**
- `visual-options`, `tradeoff-matrix`, `architecture-diff`, `flow`, then `explainer`;
  `prototype` via a subagent.
- Acceptance: the agent can ask "which of these 4 buttons?" with only JSON plus small
  snippets, and the answer becomes a decision.

**Phase 4: adopt + execute + reconcile**
- `adopt` for projects already in progress (inferred nodes to confirm).
- `render-context`, leaf execution (v1: one at a time), reconcile.
- Acceptance: adopt on a real mid-sized repo produces a map the owner judges ≥80 %
  right after a few corrections; finished leaves update their nodes.

**Phase 5: skill-holder**
- Toolbox, editable workflows, skill-finder with vetting and conflict checks, signals,
  side-by-side comparisons, retrospectives, playbook, upstream-feedback drafts.
- Acceptance: the skill notices a weak workflow step from the signals, proposes a vetted
  change (e.g. adding a second review round), and the change works after approval.

**Phase 6: parallel workers**
- Headless worker agents per ready leaf in worktrees, live activity view.

---

## 15. Open questions (ask the owner)

All resolved in the 2026-12-17 grilling session; see §18.

1. ~~**Name** (§0).~~ Decided: `vision-ide`.
2. ~~Additional ideas for the work graph (§4.2).~~ Wayfinder + abstraction layers +
   control-flow-graph ideas *(G3–G5)*.
3. ~~Frontmatter vs separate YAML (§5.1).~~ One `node.md` with frontmatter *(G11)*.
4. ~~Plain page vs SPA (§6.2).~~ Plain page, no build step, vendored elkjs *(G9)*.
5. ~~Parallel execution in v1 (§7.3).~~ One leaf at a time through a worktree subagent;
   the result contract is fixed now *(G8)*.
6. ~~What to commit.~~ Everything except `runtime/`; signals are append-only *(G13)*.
7. ~~Built-in workflows in v1.~~ init, grill, expand-node, concern-check, research,
   review *(G17)*.
8. ~~Playbook autonomy.~~ Notify plus one-click undo; direction recorded, revisited after
   use *(G25)*.
9. ~~Multi-user.~~ Only through ordinary git branches and PRs in v1 *(G13)*.
10. ~~Licence.~~ MIT (already in the repo); the elkjs licence is compatible *(G9)*.

---

## 16. Glossary

| Term | Meaning |
|---|---|
| **System map** | Graph of what the app is. |
| **Work graph** | DAG of what to do and in which order. |
| **Abstraction layer** | The graph inside a node. Nodes can nest without limit. |
| **Leaf** | A node with no children. A work leaf fits one agent session and has checkable done-conditions. |
| **Fog** | A node that hasn't been broken down or specified yet. |
| **Concern** | Something worth caring about (tests, security, a11y…), defined in the concern library with applicability rules. |
| **Lens** | A UI toggle that highlights one concern across all nodes. |
| **Profile** | Project dimensions that calibrate which concerns apply. |
| **Decision** | Record of an accepted/declined suggestion or answered question, with reasoning. |
| **Toolbox** | The project's set of installed skills; any number, any kind. |
| **Workflow** | An editable recipe of steps; each step can use zero, one or several skills, in sequence or as rounds. |
| **Playbook** | Project-specific workflow adjustments the skill has learned. |
| **Pre-flight / post-flight** | Concern checks before/after executing a leaf. |
| **Reconcile** | Comparing code and graphs to detect and fix drift. |
| **Grilling** | Structured interview that aligns human and agent: the whole decision frontier per round, numbered, with recommended answers. |
| **Detector** | A typed, machine-run check that tells whether a concern is handled, with evidence. |
| **Sensor / back-pressure** | An automatic check (test, linter, scanner, hook) that refuses bad work, as opposed to a written reminder. |
| **Delta** | A proposed change to node files, reviewed together with the code diff. |
| **Mode A** | The user's own interactive agent session is the host agent; it listens to the UI through a Monitor (G6). |
| **`say`** | The CLI command the agent uses to post replies and status into the UI (G7). |
| **Mechanical edit** | A UI action the server applies itself without waking the agent (G24). |
| **Ready frontier** | The work leaves that can start now: `ready`, all dependencies done, no blocking question, no fog on the path above them. |
| **Chain** | A run of strictly sequential leaves, drawn as one expandable block (G4). |
| **Type / mode** | A work node's wayfinder type (research, prototype, decide, task) and whether it can run unattended (afk) or needs a human (hitl) (G5). |

---

## 17. Research backlog: lower-priority improvements *(research)*

From the December 2026 research report. P1 = settle before the phase that uses it;
P2 = refinements. Details and sources are in the report.

| Pri | Section | Change |
|---|---|---|
| P1 | §7.3, Phase 6 | **Specify the worker architecture now**, even though v1 runs one leaf at a time. The skill owns worktrees (`git worktree add`, a list of files to copy, a setup recipe, a separate port range per worktree). One adapter per host = a command template + stream parser (e.g. `claude -p --output-format stream-json --json-schema … --max-budget-usd`, `codex exec --json --output-schema --sandbox workspace-write`). Structured result contract: `{status: done/needs-input/failed, summary, done_when_results, new_decisions, questions, commits, cost}`. `needs-input` → resume by session id. Workers ask questions by writing them through `patch`, not interactive prompts. Never push or merge; end with a draft PR. Claude Code agent teams can't run headless, so they can't be the core. |
| P1 | §7.3, §6.1, §4.1 | **Schedule for the reviewer, not the agents.** Default 3 parallel workers (max ~5), plus a separate WIP limit on leaves in `review`. Don't start leaves whose `touches` overlap; show this as a "conflict-risk" edge (an arXiv study found 20–42% of concurrent agent PR pairs conflict). Show cost per leaf and per parent. |
| P1 | §9.7, §10.3 | Per finished leaf, a **walkthrough artifact** (what changed, how `done_when` was checked, screenshots for UI) shown before the diff. An independent read-only reviewer round briefed "correctness and security only, skip style". Auto-generate a **milestone validation leaf** when all of a parent's children are done. Route inline diff comments back as `review-comment` events. |
| P1 | §6.1, §7.2 | Order the Inbox like Claude Code's agent view: blocking questions → ready for review → failures → non-blocking. One throttled status line per running leaf. Notify only on needs-input, done or failed. A listener heartbeat with a "no agent listening; sends will queue" banner. |
| P1 | §10.1–10.4 | **Isolate the toolbox.** Keep toolbox skills *outside* the host's auto-discovered skills folders and inject each SKILL.md per workflow step (all skill descriptions share a small listing budget, and overflowing descriptions are dropped silently). Cap active skills at **2–3 per step** (one benchmark: 1–3 skills +18 points, 4+ only +6; "comprehensive" skills and self-written skills hurt). Pin via `skills-lock.json` (commit + hash). Precedence: user > recorded decisions > toolbox skills > defaults. Flag "meta" skills that demand invocation before any response. |
| P1 | §10.5 | **Evaluate like the literature.** Side-by-side comparisons are blind. Track *activation* (was the skill actually used? one study found agents used an available skill in only 41% of tasks). Weight verifier signals (done-condition failures, rework) above thumbs or self-assessment. Re-run with/without a skill when the model changes and propose removals. `playbook.md` evolves by small ID'd deltas with provenance (the ACE approach), under a ~200-line budget, with a periodic audit for stale or conflicting entries. |
| P1 | §9.2 | **Adopt brownfield-first.** Mine git history and PRs for evidence; infer a *coarse* map with C4 level hints; specify deeply only along the path of planned changes. Before a leaf starts, list existing symbols to reuse, to prevent duplicates (agents re-creating existing classes is a documented failure). |
| P2 | §6.1 | Interaction details: drill-in with edge stubs on the canvas border; focus mode (dim beyond N hops, also used for system↔work highlighting); path trace ("why is this blocked?"); ready frontier; critical path = longest chain of unfinished leaves (neither Linear nor Jira documents one, so this is a differentiator); red violated edges; stacked status roll-up bars; one lens at a time; semantic-zoom thresholds; saved views. |
| P2 | §6.3 | A `templates` CLI command that returns the template catalogue at runtime. A `preview` option (desktop/mobile/split/flow/diagram) for `visual-options`. Render `flow` as an ordered list of system-map edge ids. Offer best-of-n worker results as a visual question. |
| P2 | §12, §5 | Primary surface: localhost page + Monitor/wait. Secondary: the same page in the Claude Code desktop browser pane or the Codex in-app browser. Optional: an MCP App wrapper for the Inbox and visual questions only (recheck Claude Code support first). Write an in-repo pointer (an AGENTS.md line or `.vision-ide/README`) so agents without the skill know the project uses it. Optionally install host hooks that enforce the post-flight node update. |
| P2 | §8 | Load the context bundle into workers explicitly (e.g. `--append-system-prompt-file`) rather than relying on repo instruction files. Include only non-standard, project-specific facts. |
| P2 | §1.5, §14 | Log planning and review cost per leaf, so ceremony can be tuned per project and the skill can measure its own value. |

---

## 18. Decision log: grilling session, 2026-12-17

Settled with the owner in three rounds of grilling. Other sections cite these numbers.
`docs/design.md` turns them into a design. Where this log and the rest of the document
disagree, this log wins.

| # | Decision | Replaces / notes |
|---|---|---|
| G1 | v1 is the owner's own daily driver, built and tested on **Claude Code only**. The core (CLI plus files) stays agent-agnostic. Public release (skills.sh, plugin) comes after Phase 2 works. | §2 p10, §12 |
| G2 | **Build order:** Phase 0 → core of Phase 2 (profile, concerns, detectors, ranking; CLI and terminal chat first) with an elkjs layout spike alongside → Phase 1 UI. Phases 0–2 = first usable version; 3–6 decided after use. | §14 |
| G3 | Work graph = **wayfinder-style roadmap + abstraction layers + ideas from control-flow graphs**. | §4.2 `[OPEN]` |
| G4 | Control-flow ideas: (a) fork/join layout with parallel lanes, ready frontier and critical path; (b) chains of strictly sequential leaves shown as one expandable block; (d) acyclic, rework = new node. (c) Decision branches deferred: a blocking question sits at the branch point and only the chosen branch is created. | §4.2, §6.2 |
| G5 | Work nodes get `type: research \| prototype \| decide \| task` and `mode: afk \| hitl` (replaces `kind`). A leaf fits one session (~100K tokens) and has a checkable `done_when`. Only `task` leaves get worktrees. | §4.3, §5.1 |
| G6 | **Mode A:** the user's own interactive Claude Code session is the host agent and listens through a Monitor. Model, effort, usage and new session stay terminal actions. Rejected: the server running `claude -p` itself (more trust asked of users than they'd give). | §6.1, §7.2 |
| G7 | The agent replies in the UI through a **`say`** command (replies, progress, status). Terminal output is only a log. Chat history is kept in `runtime/` only; anything lasting becomes a decision or question. The UI shows "agent busy, your message is queued". | §6.1, §7.1 |
| G8 | Host agent = **thin coordinator**; heavy work goes to fresh subagents. v1 runs **one ready leaf at a time** as a subagent with worktree isolation. The worker result contract (§17) is fixed now; headless parallel workers in Phase 6. | §7.3 `[OPEN]` |
| G9 | **Stack:** plain ES-module JavaScript, no build step, JSDoc + `// @ts-check`, `node:test`, **Node ≥22**, plain HTML + vanilla JS + SVG. Vendored: elkjs 0.12.2 (`EPL-2.0 OR GPL-3.0-or-later`, compatible when shipped unmodified with its licence) and `yaml` 2.9.1 (ISC, no dependencies). Repo licence MIT. | §6.2, §7.1, §15 Q4/Q10 |
| G10 | **Token budget principle** (§2 p14): pre-built UI, agent writes JSON only, SKILL.md core ≤ ~250 lines, per-workflow references, `templates` command, compact CLI output, free-form markup only via subagent, tokens per operation measured in evals. Owner's priority: save tokens, stay lightweight, be easy to use. | new |
| G11 | One `node.md` per node with YAML frontmatter, written only by `patch` in a fixed format; body edited via `patch` (`body`); slug folders, stable ids. | §5.1 `[OPEN]` |
| G12 | Ids for decisions, questions and research notes: `<prefix>-<yyyymmdd>-<4 random base32>` with a slug in the filename. | §5, §5.2 |
| G13 | Commit everything in `.vision-ide/` except `runtime/`. Signals in an append-only `signals.jsonl` merged with `merge=union`; stats are computed, not stored in `toolbox.yaml`. Several people work together only through git branches/PRs in v1. | §5, §10.3, §15 Q6/Q9 |
| G14 | Execution state (claims, `in-progress`, `review`, worktree, session id, live cost) lives only in `runtime/` on the main checkout. Committed status changes only on lasting transitions. A finished leaf's cost goes to `signals.jsonl`. | §4.3, §5.1, §9.7 |
| G15 | Concern ranking: `severity` low/medium/high/critical = 2.5/5/7.5/10; costs low/medium/high = 1/2/3; score = severity × retrofit_cost ÷ cost_now; `severity_when` profile overrides; one-way doors first regardless; `skip_risk` stays as prose. | §4.4 |
| G16 | **Auto-triggering:** only on explicit request, or in a repo that already has `.vision-ide/` when the user asks about planning, roadmap, what's next, concerns or review. Elsewhere it may suggest itself but never sets itself up. Description excludes image/computer-vision tasks. `init` offers a CLAUDE.md/AGENTS.md pointer line. | §0, §12 |
| G17 | v1 workflows: `init`, `grill`, `expand-node`, `concern-check`, `research`, `review`. Phase 4 adds `execute-leaf`, `reconcile`, `adopt`. Workflows are YAML recipes the agent reads; the server only validates them. | §10.2, §15 Q7 |
| G18 | `/vision-ide` starts the server detached or reuses a running one (`runtime/server.json`), opens the default browser, prints the URL; `stop` ends it. | §7.1, §12 |
| G19 | **Permissions:** `allowed-tools` pre-approves only the skill's own CLI (pattern verified in Phase 0); since that grant ends at the user's next terminal message, `init --settings` offers the same rule and the banner hook in `.claude/settings.local.json`, with consent (T0.10). A `Notification` hook (`permission_prompt`, `elicitation_dialog`; `idle_prompt` dropped in T0.10, since waiting idle is the loop's normal state) shows a UI banner, plus an optional desktop notification. The user approves in the terminal. The skill never changes the permission mode. Approving from the UI via `PermissionRequest` = possible later opt-in. | §11 |
| G20 | **Small footprint principle** (§2 p15). | new |
| G21 | Shell commands (`command_passes`, `done_when`) run only after one-time approval in the UI, stored in `runtime/` by content hash. **Changed 2026-12-17 (Phase 2 split):** this now covers the shipped library too, since `npm test` runs whatever the repo defines; the shipped concerns use no commands, and only the page can approve. | §11 |
| G22 | The implementing agent drafts the ~25 starting concerns from the §4.4 standards; the owner reviews them as one batch. Shipped in the skill's `concerns/`; projects add or override in `.vision-ide/concerns/`. | §4.4 |
| G23 | Repo layout: `skills/vision-ide/` (SKILL.md, references, scripts, assets, concerns, templates, workflows), `.claude-plugin/plugin.json` at the root, `test/` and `evals/` at the root, dev symlink into `~/.claude/skills/`. | §12 |
| G24 | **Mechanical UI edits skip the agent:** the server applies moves, renames, text edits, suggestion accept/decline (writing the decision) and command approvals through the same validated `patch` path under a write lock. The agent gets a compact summary at its next wake-up. Only judgment events wake it. | §5.2 |
| G25 | Phase 5 direction (revisit after use): playbook = notify + one-click undo, numbered deltas with provenance, ≤ ~200 lines; toolbox = committed lockfile compatible with `skills-lock.json`, files cached outside host-scanned folders, checked by hash, injected per step, max 2–3 per step; every install/upgrade needs explicit approval with the vetting report. | §10.6, §15 Q8 |
| G26 | Testing: `node:test` unit tests for deterministic code; skill-creator evals (with vs without the skill) from each phase's acceptance criteria; this repo's own roadmap in `.vision-ide/` from Phase 1; the adopt check on a well-known public repo (the owner named none). | §14 |
| G27 | **Reconciliations made while writing this up** (not asked explicitly; flag if wrong): (1) `owner` in frontmatter is the *assignee* (human or agent), while the live claim (which session) is runtime-only, reconciling G5 and G14. (2) `blocked`, `in-progress` and `review` are display states, not stored statuses. (3) The server runs detached via `serve`; the Monitor runs `listen`, a light client of the server. | §5.1, §7.1 |
| G28 | **Declines come back when the stakes rise** (Phase 2 split, 2026-12-17): a declined suggestion's default revisit trigger is the concern's first `severity_when` entry that would make it more severe (e.g. "no e2e tests" returns at `ambition: [product, production]`). The suggestion shows it, and the user can change it or say "never". | §4.4, §4.5 |

---

## 19. Decision log: second grilling session, 2026-12-27

The owner tried vision-ide on a large existing project and found it far from the vision:
it asked blank-project questions, drew nothing and listed no issues. Four rounds of
grilling settled the following. **Where this log disagrees with anything above, this log
wins.** It replaces the order of §14's Phases 4 to 6.

| # | Decision | Replaces / notes |
|---|---|---|
| H1 | **An existing repo is scanned first.** After the one setup question the scan starts by itself; the page shows its progress and the graphs fill in live. Only an empty repo gets the start form. | §9.1, §9.2, T1.7 |
| H2 | **The scan is layered:** a script collects the facts (almost no tokens), then the agent reads the key files of each main part, and goes deeper only where the user opens or plans something. Later starts re-read only what changed. | §9.2 |
| H3 | **Guesses are shown and marked "unconfirmed"**; one node, an area or the whole profile can be confirmed at once. What the agent can't tell becomes a question, never an invention. | `inferred` |
| H4 | **The Inbox holds questions and new issues.** Issues come from GitHub, markdown checklists, code comments, the agent's findings, and any tracker the user has connected (Jira, Linear). Read-only. An issue leaves the Inbox when it is mapped to the work graph or dismissed; a dismissed one doesn't come back. A script compares at each start and on a button. | §6.1 |
| H5 | **The setup grilling is long and has no fixed number of questions.** It runs in chapters, in rounds of about 5 to 10, can be paused and resumed, and is over when every main part and roadmap item is clear or deliberately left open. It includes the profile. Work may start on nodes whose chapter is done. | §9.1, §9.5 |
| H6 | **Research carries the advice.** Before and during the setup grilling the agent researches current practice, architecture, security and vulnerabilities, including areas the user didn't name. Suggestions cite their sources. | §4.7 |
| H7 | **Each work node carries a workflow.** Its type gives the template: implementation, bug fix, research, prototype, decision, agent review, human review, documentation, and the user's own. A single node may deviate. Grilling is obligatory in the shipped templates and shrinks to one confirmation when nothing is open. | G5, G17 |
| H8 | **Failed tests loop back** to building or planning, at most 3 times, then to the user. Every loop is recorded with its reason. | G4 "rework = new node" |
| H9 | **Whose turn it is must be obvious:** the graph shows whether a human is involved in a node at all, and whether the next step is a human's or the agent's. Two filters count both. | §6.2 |
| H10 | **A Workflow tab** edits the templates by hand or through the chat, with a before/after view. A stage has instructions or uses an installed skill; larger ones can become skills through skill-creator. | §10 |
| H11 | **A branch holds a group of related nodes and ends in a human review.** Never one node, one branch. | §7.3, G8 |
| H12 | **The agent never touches main.** It pushes the group's branch and opens the PR; a human merges. Protecting main is the first item of every roadmap. A guard refuses the agent's commits, pushes and merges to main. | new |
| H13 | **Reviews:** an agent review can run at any time, fixes small things and adds nodes for larger ones. For a human review the agent prepares a manual: every command written out, what to look at, what needs taste or judgement, only the changes worth checking. | §4.8 |
| H14 | **Working while the user is away** starts with a switch. *Careful* stops when every path needs a human; *keep going* also works past an open review when redoing it would be cheap, never past a grilling or decision. Stop points hold in both. Sequential by default, up to 3 in parallel. | Phase 6 |
| H15 | **Usage limits:** pause at about 95 % of the 5-hour window, keep the prompt cache warm with a tiny prompt when losing it would be expensive, continue after the reset. | new |
| H16 | **Ways of working are part of caring** (context size, handover, cache, models, sequential or parallel), settled in the setup grilling and again when the user changes AI or setup. Each node starts with a fresh context; a small coordinating chat stays. | §8 |
| H17 | **The user's plan documents stay the truth.** Nodes link to them; the agent reads them in full before grilling or building, and changes them only in a documentation node or after asking. | §4.7 |
| H18 | **Answers are committed by default.** In a public repo setup says so first and offers to keep `.vision-ide/` on this computer only. | G13 |
| H19 | A System / Light / Dark switch. | §6.2 |
