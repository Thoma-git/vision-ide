// @ts-check
/**
 * Schemas for the files in .vision-ide/ (docs/design.md §4.3–4.4), as plain data.
 *
 * - yaml-io uses them for the canonical form: key order (the order of `fields`) and
 *   collection style (`style: 'flow'` = one line).
 * - validate (T0.3) uses them for types, enums, formats and text budgets. Rules that
 *   depend on other fields (e.g. "done_when is required once a work leaf is ready")
 *   live in validate, not here.
 */
import { NODE_STATUSES, TERMINAL_STATUSES } from '../../assets/shared/graph.js';

/**
 * @typedef {object} FieldSpec
 * @property {'string'|'integer'|'boolean'|'date'|'datetime'|'enum'|'list'|'map'|'union'} type
 * @property {readonly string[]} [values]    enum values
 * @property {FieldSpec} [of]                list item spec
 * @property {readonly FieldSpec[]} [anyOf]  union members (one scalar, at most one map)
 * @property {Readonly<Record<string, FieldSpec>>} [fields]  map fields in canonical order;
 *   omitted = free-form map
 * @property {'flow'|'block'} [style]        collection style; default block
 * @property {boolean} [required]            always required (conditional rules: validate)
 * @property {'system'|'work'} [graph]       node fields that belong to one graph only
 * @property {'node-id'|'record-id'|'decision-id'|'question-id'|'research-id'|'slug'} [format]
 * @property {number} [maxLength]            characters, for strings
 * @property {number} [maxItems]             for lists
 * @property {number} [min]                  for integers
 * @property {number} [max]                  for integers
 */

/**
 * @typedef {object} RecordSchema
 * @property {string} kind
 * @property {'frontmatter'|'yaml'} container  markdown with frontmatter, or a plain YAML file
 * @property {number} [bodyMax]                body budget in characters (frontmatter files)
 * @property {Readonly<Record<string, FieldSpec>>} fields
 */

// ---- enums -------------------------------------------------------------------------

export const GRAPHS = /** @type {const} */ (['system', 'work']);
export { NODE_STATUSES, TERMINAL_STATUSES };
/** Who does a stage of a node's workflow (design §16.4). */
export const ACTORS = /** @type {const} */ (['human', 'agent']);
export const CHAPTER_STATUSES = /** @type {const} */ (['open', 'covered', 'left-open']);
export const MODES = /** @type {const} */ (['afk', 'hitl']);
export const SYSTEM_EDGE_KINDS = /** @type {const} */ (['uses', 'reads-writes', 'emits', 'deploys-to']);
export const WORK_EDGE_KINDS = /** @type {const} */ (['depends-on', 'informs']);
export const LEVELS = /** @type {const} */ (['context', 'container', 'component']);
export const OWNERS = /** @type {const} */ (['human', 'agent']);

export const DECISION_STATUSES = /** @type {const} */ (['accepted', 'declined', 'superseded']);
export const QUESTION_STATUSES = /** @type {const} */ (['open', 'answered', 'withdrawn']);
export const IMPORTANCE = /** @type {const} */ (['skim', 'check', 'decide-carefully', 'your-call']);
export const TEMPLATES = /** @type {const} */ ([
  'text-options', 'visual-options', 'tradeoff-matrix', 'architecture-diff', 'flow', 'explainer', 'prototype',
]);

export const AMBITION = /** @type {const} */ (['throwaway', 'prototype', 'personal-tool', 'product', 'production']);
export const LIFESPAN = /** @type {const} */ (['days', 'months', 'years']);
export const AUDIENCE = /** @type {const} */ (['me', 'team', 'public']);
export const DATA_SENSITIVITY = /** @type {const} */ (['none', 'personal', 'regulated']);

/** When concerns are checked (design §8.3); workflow steps name one with `moment`. */
export const MOMENTS = /** @type {const} */ (['init', 'profile-change', 'expand', 'preflight', 'postflight', 'review']);

export const SEVERITIES = /** @type {const} */ (['low', 'medium', 'high', 'critical']);
export const COSTS = /** @type {const} */ (['low', 'medium', 'high']);
export const REVERSIBILITY = /** @type {const} */ (['one-way', 'two-way']);
export const DETECTOR_TYPES = /** @type {const} */ ([
  'file_exists', 'config_contains', 'ci_step', 'code_pattern', 'command_passes', 'graph_check', 'decision_exists', 'reviewer_rubric',
]);

/** Folders under .vision-ide/ that hold one record per file. */
export const RECORD_DIRS = Object.freeze({ decision: 'decisions', question: 'questions', research: 'research' });

// ---- small builders (keep the schemas below readable) --------------------------------

/** @param {Partial<FieldSpec>} [extra] @returns {FieldSpec} */
const str = (extra = {}) => ({ type: 'string', ...extra });
/** @param {readonly string[]} values @param {Partial<FieldSpec>} [extra] @returns {FieldSpec} */
const oneOf = (values, extra = {}) => ({ type: 'enum', values, ...extra });
/** @param {Partial<FieldSpec>} [extra] @returns {FieldSpec} */
const flowList = (extra = {}) => ({ type: 'list', style: 'flow', of: str(), ...extra });
/** @param {FieldSpec} of @param {Partial<FieldSpec>} [extra] @returns {FieldSpec} */
const blockList = (of, extra = {}) => ({ type: 'list', style: 'block', of, ...extra });
/** @param {Readonly<Record<string, FieldSpec>>} [fields] @returns {FieldSpec} */
const flowMap = (fields) => ({ type: 'map', style: 'flow', ...(fields ? { fields } : {}) });
/** @type {FieldSpec} */
const int = { type: 'integer' };
/** @type {FieldSpec} */
const rating = { type: 'integer', min: 1, max: 5 };
/** @type {FieldSpec} */
const bool = { type: 'boolean' };
/** @type {FieldSpec} */
const date = { type: 'date' };
/** @type {FieldSpec} */
const datetime = { type: 'datetime' };

// ---- node.md (design §4.3) ------------------------------------------------------------

/** @type {FieldSpec} */
const EDGE = flowMap({
  to: str({ required: true, format: 'node-id' }),
  kind: oneOf([...SYSTEM_EDGE_KINDS, ...WORK_EDGE_KINDS], { required: true }),
});

/** One stage of a node's workflow (design §16.4). @type {FieldSpec} */
const STAGE = {
  type: 'map',
  style: 'block',
  fields: {
    id: str({ required: true, format: 'slug' }),
    title: str({ required: true, maxLength: 24 }),
    who: oneOf(ACTORS, { required: true }),
    early: bool,
    skill: str({ maxLength: 80 }),
    on_fail: str({ maxLength: 48 }),
    do: str({ required: true, maxLength: 1200 }),
  },
};

/** A done_when entry: a sentence, or a runnable check `{cmd: "..."}`. */
/** @type {FieldSpec} */
const DONE_WHEN_ITEM = {
  type: 'union',
  anyOf: [str({ maxLength: 200 }), flowMap({ cmd: str({ required: true, maxLength: 200 }) })],
};

/** @type {RecordSchema} */
export const NODE = Object.freeze({
  kind: 'node',
  container: 'frontmatter',
  bodyMax: 4000,
  fields: Object.freeze({
    id: str({ required: true, format: 'node-id' }),
    title: str({ required: true, maxLength: 80 }),
    graph: oneOf(GRAPHS, { required: true }),
    status: oneOf(NODE_STATUSES, { required: true }),
    summary: str({ maxLength: 280 }),
    type: str({ graph: 'work', format: 'slug' }), // a node type: lib/node-types.js
    stage: str({ graph: 'work', maxLength: 48 }),
    stages: blockList(STAGE, { graph: 'work', maxItems: 12 }),
    loops: blockList(flowMap({ from: str({ required: true }), to: str({ required: true }), why: str({ required: true, maxLength: 300 }), at: datetime }), { graph: 'work' }),
    branch: str({ graph: 'work', maxLength: 100 }),
    pr: str({ graph: 'work', maxLength: 300 }),
    stop: /** @type {FieldSpec} */ ({ ...bool, graph: 'work' }),
    docs: flowList({ of: str({ maxLength: 300 }) }),
    mode: oneOf(MODES, { graph: 'work' }),
    tags: flowList(),
    edges: blockList(EDGE),
    touches: flowList({ graph: 'work', of: str({ format: 'node-id' }) }),
    done_when: blockList(DONE_WHEN_ITEM, { graph: 'work', maxItems: 5 }),
    code: flowList({ graph: 'system' }),
    reconciled: /** @type {FieldSpec} */ ({ ...date, graph: 'system' }),
    level: oneOf(LEVELS, { graph: 'system' }),
    decisions: flowList({ of: str({ format: 'decision-id' }) }),
    questions: flowList({ of: str({ format: 'question-id' }) }),
    owner: oneOf(OWNERS, { graph: 'work' }),
    inferred: bool,
  }),
});

// ---- decisions, questions, research (design §4.4) -------------------------------------

/** @type {RecordSchema} */
export const DECISION = Object.freeze({
  kind: 'decision',
  container: 'frontmatter',
  bodyMax: 2500,
  fields: Object.freeze({
    id: str({ required: true, format: 'decision-id' }),
    title: str({ required: true, maxLength: 80 }),
    status: oneOf(DECISION_STATUSES, { required: true }),
    created: { ...datetime, required: true },
    source: str(),
    chosen: str(),
    alternatives: flowList(),
    nodes: flowList({ of: str({ format: 'node-id' }) }),
    concerns: flowList(),
    research: flowList({ of: str({ format: 'research-id' }) }),
    durable: bool,
    revisit: flowMap({
      profile: flowMap(),
      date,
      node_done: str({ format: 'node-id' }),
    }),
    superseded_by: str({ format: 'decision-id' }),
  }),
});

/** @type {FieldSpec} */
const RATINGS = flowMap({
  ux: rating,
  correctness: rating,
  risk: rating,
  cost: rating,
});

/** @type {RecordSchema} */
export const QUESTION = Object.freeze({
  kind: 'question',
  container: 'frontmatter',
  bodyMax: 1500,
  fields: Object.freeze({
    id: str({ required: true, format: 'question-id' }),
    node: str({ format: 'node-id' }),
    status: oneOf(QUESTION_STATUSES, { required: true }),
    created: { ...datetime, required: true },
    source: str(),
    round: { ...int, min: 1 },
    chapter: str({ format: 'slug' }),
    deferred: bool,
    importance: oneOf(IMPORTANCE),
    blocking: bool,
    deps: flowList({ of: str({ format: 'question-id' }) }),
    template: oneOf(TEMPLATES, { required: true }),
    prompt: str({ required: true, maxLength: 1200 }),
    options: blockList({
      type: 'map',
      style: 'block',
      fields: {
        key: str({ required: true }),
        label: str({ required: true, maxLength: 120 }),
        detail: str({ maxLength: 600 }),
        ratings: RATINGS,
      },
    }),
    recommended: str(),
    reason: str({ maxLength: 600 }),
    // the research notes behind the options; answering copies them into the decision
    research: flowList({ of: str({ format: 'research-id' }) }),
    answer: flowMap({ option: str(), note: str(), at: datetime }),
    decision: str({ format: 'decision-id' }),
  }),
});

/** @type {RecordSchema} */
export const RESEARCH = Object.freeze({
  kind: 'research',
  container: 'frontmatter',
  bodyMax: 1500,
  fields: Object.freeze({
    id: str({ required: true, format: 'research-id' }),
    question: str({ required: true, maxLength: 300 }),
    created: { ...datetime, required: true },
    recheck_after: { ...date, required: true },
    sources: blockList(flowMap({ url: str({ required: true }), title: str(), accessed: date })),
    nodes: flowList({ of: str({ format: 'node-id' }) }),
  }),
});

// ---- project.md profile (design §4.4) and workflow recipes (design §9.1) ---------------

/** @type {RecordSchema} */
export const PROFILE = Object.freeze({
  kind: 'profile',
  container: 'frontmatter',
  bodyMax: 4000,
  fields: Object.freeze({
    ambition: oneOf(AMBITION),
    lifespan: oneOf(LIFESPAN),
    audience: oneOf(AUDIENCE),
    team_size: { ...int, min: 1 },
    parallel_agents: { ...int, min: 0 },
    data_sensitivity: oneOf(DATA_SENSITIVITY),
    platforms: flowList(),
    stack: flowList(),
    taste: blockList(str()),
    constraints: blockList(str()),
    // fields the agent worked out and the user hasn't confirmed yet
    inferred: flowList(),
  }),
});

/** @type {FieldSpec} */
const WORKFLOW_ROUND = flowMap({ skills: flowList(), applies_if: flowMap() });

/** @type {RecordSchema} */
export const WORKFLOW = Object.freeze({
  kind: 'workflow',
  container: 'yaml',
  fields: Object.freeze({
    id: str({ required: true }),
    when: str({ required: true }),
    steps: blockList(
      flowMap({
        id: str({ required: true }),
        do: str(),
        moment: oneOf(MOMENTS),
        applies_if: flowMap(),
        skills: flowList(),
        rounds: { type: 'list', style: 'flow', of: WORKFLOW_ROUND },
      }),
      { required: true },
    ),
  }),
});

// ---- node types and setup chapters (design §16.3, §16.4) ----------------------------------

/** @type {RecordSchema} */
export const NODE_TYPE = Object.freeze({
  kind: 'node-type',
  container: 'yaml',
  fields: Object.freeze({
    id: str({ required: true, format: 'node-id' }),
    title: str({ required: true, maxLength: 40 }),
    summary: str({ required: true, maxLength: 200 }),
    stages: blockList(STAGE, { required: true, maxItems: 12 }),
  }),
});

/** @type {RecordSchema} */
export const CHAPTER = Object.freeze({
  kind: 'chapter',
  container: 'yaml',
  fields: Object.freeze({
    id: str({ required: true, format: 'node-id' }),
    title: str({ required: true, maxLength: 80 }),
    order: { ...int, min: 0 },
    status: oneOf(CHAPTER_STATUSES, { required: true }),
    covers: flowList({ of: str({ format: 'node-id' }) }),
    summary: str({ maxLength: 1500 }),
  }),
});

// ---- concern files (design §8.1; VISION §4.4) ---------------------------------------------

/**
 * The profile dimensions a concern can match on (`applies_when`, `severity_when`): each
 * maps to the values that match. Every listed dimension must match (design §8.3).
 */
const PROFILE_MATCH_FIELDS = Object.freeze({
  ambition: flowList({ of: oneOf(AMBITION) }),
  lifespan: flowList({ of: oneOf(LIFESPAN) }),
  audience: flowList({ of: oneOf(AUDIENCE) }),
  data_sensitivity: flowList({ of: oneOf(DATA_SENSITIVITY) }),
  platforms: flowList(),
  stack: flowList(),
});

/** @param {'flow' | 'block'} style @param {Partial<FieldSpec>} [extra] @returns {FieldSpec} */
const profileMatch = (style, extra = {}) => ({ type: 'map', style, fields: PROFILE_MATCH_FIELDS, ...extra });

/**
 * The parameters of each detector type (design §8.2). validate checks a detector against
 * the entry for its `type`; the regex parameters must compile.
 * @type {Readonly<Record<typeof DETECTOR_TYPES[number], Readonly<Record<string, FieldSpec>>>>}
 */
export const DETECTOR_PARAMS = Object.freeze({
  file_exists: { path: str({ required: true }) },
  config_contains: { file: str({ required: true }), pattern: str({ required: true }) },
  ci_step: { matches: str({ required: true }) },
  code_pattern: { glob: str({ required: true }), pattern: str({ required: true }), expect: oneOf(['present', 'absent']) },
  command_passes: { cmd: str({ required: true, maxLength: 200 }), timeout: { ...int, min: 1, max: 600 } },
  graph_check: { rule: str({ required: true }) },
  decision_exists: {},
  reviewer_rubric: { rubric: str({ required: true, maxLength: 600 }) },
});

/** Detector parameters that are regular expressions. */
export const DETECTOR_REGEX_PARAMS = Object.freeze(['pattern', 'matches']);

/**
 * A concern file: `concerns/<id>.yaml` in the skill, or `.vision-ide/concerns/<id>.yaml`,
 * which replaces the shipped one with the same id. A file with `enabled: false` turns a
 * concern off and needs only `id` and `decision` (validate relaxes the other requirements).
 * @type {RecordSchema}
 */
export const CONCERN = Object.freeze({
  kind: 'concern',
  container: 'yaml',
  fields: Object.freeze({
    id: str({ required: true, format: 'node-id' }),
    title: str({ required: true, maxLength: 80 }),
    group: str({ required: true, format: 'slug' }),
    applies_when: profileMatch('block'),
    severity: oneOf(SEVERITIES, { required: true }),
    severity_when: blockList(flowMap({
      when: profileMatch('flow', { required: true }),
      severity: oneOf(SEVERITIES, { required: true }),
    })),
    cost_now: oneOf(COSTS, { required: true }),
    retrofit_cost: oneOf(COSTS, { required: true }),
    reversibility: oneOf(REVERSIBILITY, { required: true }),
    skip_risk: str({ required: true, maxLength: 300 }),
    // doing it now, on the axes of a question's options (VISION §4.4): 1–5 each
    ratings: RATINGS,
    when_to_raise: flowList({ of: oneOf(MOMENTS), required: true }),
    sources: blockList(str({ maxLength: 200 })),
    detectors: blockList(flowMap()),
    skill_search_hints: flowList(),
    research_hints: flowList(),
    enabled: bool,
    decision: str({ format: 'decision-id' }),
  }),
});

/** All schemas by kind. */
export const SCHEMAS = Object.freeze({ node: NODE, decision: DECISION, question: QUESTION, research: RESEARCH, profile: PROFILE, workflow: WORKFLOW, concern: CONCERN, 'node-type': NODE_TYPE, chapter: CHAPTER });
