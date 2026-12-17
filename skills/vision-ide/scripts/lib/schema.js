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
 * @property {'node-id'|'record-id'|'decision-id'|'question-id'|'research-id'} [format]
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
export const NODE_STATUSES = /** @type {const} */ ([
  'fog', 'sketched', 'specified', 'ready', 'done', 'dropped', 'out-of-scope',
]);
/** Statuses that end a node's life; used by roll-up (design §4.5). */
export const TERMINAL_STATUSES = /** @type {const} */ (['done', 'dropped', 'out-of-scope']);
export const WORK_TYPES = /** @type {const} */ (['research', 'prototype', 'decide', 'task']);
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
    type: oneOf(WORK_TYPES, { graph: 'work' }),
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

/** All schemas by kind. */
export const SCHEMAS = Object.freeze({ node: NODE, decision: DECISION, question: QUESTION, research: RESEARCH, profile: PROFILE, workflow: WORKFLOW });
