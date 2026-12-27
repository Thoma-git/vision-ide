// @ts-check
/**
 * validate: every check on a project model (docs/design.md §5.1, §4.5, §4.8).
 *
 * It works on a ProjectIndex, not on the disk, so `patch` (T0.4) can validate the state
 * a patch *would* produce before writing anything. Errors make the model invalid;
 * warnings point at things worth a look (they never block a patch).
 *
 * Every issue has a stable rule id. test/validate.test.js has one failing fixture per
 * rule; add one there when you add a rule here.
 */
import { basename } from 'node:path';
import { CHECK_TYPES, CODE_TYPES } from '../../assets/shared/graph.js';
import { ancestors, descendants } from './index.js';
import { nodeTypes } from './node-types.js';
import { isNodeId, isRecordId, parseRecordFileName, recordKindOf } from './ids.js';
import { shippedConcerns } from './concerns.js';
import { GRAPH_RULES } from './detectors/graph-rules.js';
import {
  CHAPTER, CONCERN, DETECTOR_PARAMS, DETECTOR_REGEX_PARAMS, DETECTOR_TYPES, NODE, NODE_TYPE, PROFILE, RECORD_DIRS, SCHEMAS, SYSTEM_EDGE_KINDS, WORK_EDGE_KINDS, WORKFLOW,
} from './schema.js';
import { checkSteps, effectiveWorkflows, SKILL_DIR } from './workflows.js';

/** @typedef {import('./schema.js').FieldSpec} FieldSpec */
/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('./index.js').IndexedNode} IndexedNode */
/** @typedef {import('./index.js').IndexedRecord} IndexedRecord */
/** @typedef {import('./ids.js').RecordKind} RecordKind */

/** @typedef {{ severity: 'error' | 'warning', file: string, rule: string, message: string }} Issue */

/**
 * @typedef {object} ValidationResult
 * @property {boolean} ok                  no errors (warnings allowed)
 * @property {Issue[]} errors
 * @property {Issue[]} warnings
 * @property {{ system: number, work: number, decisions: number, questions: number, research: number, workflows: number, concerns: number }} stats
 */

/** @typedef {{ skillDir?: string }} ValidateOptions  skillDir: where the shipped workflows and concerns are (tests) */

/** Thresholds for the softer rules (design §4.5, §4.8). */
export const LIMITS = Object.freeze({ summarySentences: 2, wideLeafTouches: 4, levelSize: 40 });

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const INACTIVE = new Set(['fog', 'dropped', 'out-of-scope']);

/** @type {Record<NonNullable<FieldSpec['format']>, { test: (v: string) => boolean, name: string }>} */
const FORMATS = {
  'node-id': { test: isNodeId, name: 'node id (lowercase letters, digits and single hyphens)' },
  'record-id': { test: (v) => isRecordId(v), name: 'record id' },
  'decision-id': { test: (v) => isRecordId(v, 'decision'), name: 'decision id (d-yyyymmdd-xxxx)' },
  'question-id': { test: (v) => isRecordId(v, 'question'), name: 'question id (q-yyyymmdd-xxxx)' },
  'research-id': { test: (v) => isRecordId(v, 'research'), name: 'research id (r-yyyymmdd-xxxx)' },
  slug: { test: isNodeId, name: 'slug (lowercase letters, digits and single hyphens)' },
};

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @returns {v is unknown[]} */
const hasItems = (v) => Array.isArray(v) && v.length > 0;
/** @param {string} path @param {string} key */
const at = (path, key) => (path ? `${path}.${key}` : key);

/** @param {string} s @returns {boolean} */
function isRealDate(s) {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/**
 * Count sentences: an end mark followed by whitespace and a capital/digit, or the end.
 * ("e.g. the" doesn't count; abbreviations before a capital do, which is rare.)
 * @param {string} text
 */
export function countSentences(text) {
  return (text.trim().match(/[.!?]+["')\]]*(?=\s+[A-Z0-9"'(]|\s*$)/g) ?? []).length || (text.trim() ? 1 : 0);
}

/**
 * Collects issues for one file.
 * @param {Issue[]} sink
 * @param {string} file
 * @param {'error' | 'warning'} [severity]
 */
const reporter = (sink, file, severity = 'error') =>
  /** @param {string} rule @param {string} message */
  (rule, message) => {
    sink.push({ severity, file, rule, message });
  };

// ---- generic schema checks ------------------------------------------------------------

/**
 * @param {unknown} value
 * @param {FieldSpec} spec
 * @param {string} path
 * @param {(rule: string, message: string) => void} report
 */
function checkValue(value, spec, path, report) {
  switch (spec.type) {
    case 'string': {
      if (typeof value !== 'string') {
        const hint = typeof value === 'number' || typeof value === 'boolean' ? ' (put it in quotes)' : '';
        return report('wrong-type', `${path} must be text${hint}`);
      }
      if (spec.maxLength !== undefined && value.length > spec.maxLength) {
        report('too-long', `${path} is ${value.length} characters; the limit is ${spec.maxLength}`);
      }
      if (spec.format && !FORMATS[spec.format].test(value)) {
        report('bad-format', `${path} "${value}" is not a valid ${FORMATS[spec.format].name}`);
      }
      return;
    }
    case 'integer': {
      if (typeof value !== 'number' || !Number.isInteger(value)) return report('wrong-type', `${path} must be a whole number`);
      if ((spec.min !== undefined && value < spec.min) || (spec.max !== undefined && value > spec.max)) {
        const range = spec.max === undefined ? `at least ${spec.min}` : `between ${spec.min} and ${spec.max}`;
        report('out-of-range', `${path} is ${value}; it must be ${range}`);
      }
      return;
    }
    case 'boolean':
      if (typeof value !== 'boolean') report('wrong-type', `${path} must be true or false`);
      return;
    case 'date':
      if (typeof value !== 'string' || !isRealDate(value)) report('bad-format', `${path} "${String(value)}" is not a date (yyyy-mm-dd)`);
      return;
    case 'datetime':
      if (typeof value !== 'string' || !DATETIME_RE.test(value) || !isRealDate(value.slice(0, 10)) || Number.isNaN(Date.parse(value))) {
        report('bad-format', `${path} "${String(value)}" is not a timestamp (e.g. 2026-12-17T10:01:02Z)`);
      }
      return;
    case 'enum':
      if (typeof value !== 'string' || !(spec.values ?? []).includes(value)) {
        report('bad-enum', `${path} "${String(value)}" must be one of: ${(spec.values ?? []).join(', ')}`);
      }
      return;
    case 'list': {
      if (!Array.isArray(value)) return report('wrong-type', `${path} must be a list`);
      if (spec.maxItems !== undefined && value.length > spec.maxItems) {
        report('too-many', `${path} has ${value.length} entries; the limit is ${spec.maxItems}`);
      }
      const of = spec.of;
      if (of) value.forEach((item, i) => checkValue(item, of, `${path}[${i}]`, report));
      return;
    }
    case 'map':
      if (!isMap(value)) return report('wrong-type', `${path} must be a map ({key: value})`);
      if (spec.fields) checkFields(value, spec.fields, path, report);
      return;
    case 'union': {
      const member = (spec.anyOf ?? []).find((m) => (m.type === 'map') === isMap(value));
      if (!member) return report('wrong-type', `${path} must be text or a map such as {cmd: "…"}`);
      checkValue(value, member, path, report);
    }
  }
}

/**
 * @param {Record<string, unknown>} obj
 * @param {Readonly<Record<string, FieldSpec>>} fields
 * @param {string} path
 * @param {(rule: string, message: string) => void} report
 */
function checkFields(obj, fields, path, report) {
  for (const [key, spec] of Object.entries(fields)) {
    const v = obj[key];
    if (v === undefined || v === null || v === '') {
      if (spec.required) report('missing-field', `${at(path, key)} is required`);
      continue;
    }
    checkValue(v, spec, at(path, key), report);
  }
  for (const key of Object.keys(obj)) {
    if (!(key in fields) && !key.startsWith('x-')) {
      report('unknown-key', `unknown field "${at(path, key)}" (fields of your own must start with "x-")`);
    }
  }
}

// ---- the model -------------------------------------------------------------------------

/**
 * Validate a whole project model.
 * @param {ProjectIndex} index
 * @param {ValidateOptions} [options]
 * @returns {ValidationResult}
 */
export function validateIndex(index, { skillDir = SKILL_DIR } = {}) {
  /** @type {Issue[]} */
  const issues = index.problems.map((p) => ({ severity: /** @type {const} */ ('error'), ...p }));

  for (const node of index.nodes.values()) checkNode(index, node, issues);
  checkLevels(index, issues);
  checkCycles(index, issues);
  for (const record of index.records.values()) checkRecord(index, record, issues);
  checkProfile(index, issues);
  checkWorkflows(index, issues, skillDir);
  checkConcerns(index, issues, skillDir);
  checkTypesAndChapters(index, issues);

  /** @param {Issue} a @param {Issue} b */
  const order = (a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule) || a.message.localeCompare(b.message);
  const errors = issues.filter((i) => i.severity === 'error').sort(order);
  const warnings = issues.filter((i) => i.severity === 'warning').sort(order);
  const nodes = [...index.nodes.values()];
  const records = [...index.records.values()];
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      system: nodes.filter((n) => n.graph === 'system').length,
      work: nodes.filter((n) => n.graph === 'work').length,
      decisions: records.filter((r) => r.kind === 'decision').length,
      questions: records.filter((r) => r.kind === 'question').length,
      research: records.filter((r) => r.kind === 'research').length,
      workflows: index.workflows.length,
      concerns: index.concerns.length,
    },
  };
}

// ---- nodes ------------------------------------------------------------------------------

/**
 * @param {ProjectIndex} index
 * @param {IndexedNode} node
 * @param {Issue[]} issues
 */
function checkNode(index, node, issues) {
  const error = reporter(issues, node.file);
  const warn = reporter(issues, node.file, 'warning');
  const d = node.data;
  const graph = node.graph; // the folder decides; `graph:` in the file must agree
  const isLeaf = node.children.length === 0;

  // Fields that belong to the other graph (checked first: the folder graph is authoritative).
  for (const [key, spec] of Object.entries(NODE.fields)) {
    if (spec.graph && spec.graph !== graph && d[key] !== undefined && d[key] !== null) {
      error('field-not-for-graph', `"${key}" is only used on ${spec.graph} nodes; this is a ${graph} node`);
    }
  }
  checkFields(d, NODE.fields, '', error);
  if (typeof d.graph === 'string' && d.graph !== graph && (d.graph === 'system' || d.graph === 'work')) {
    error('graph-mismatch', `graph is "${d.graph}" but the node lives in ${graph}/`);
  }
  checkBody(node.body, NODE.bodyMax, error);

  const status = typeof d.status === 'string' && NODE.fields.status.values?.includes(d.status) ? d.status : undefined;
  const summary = typeof d.summary === 'string' ? d.summary : '';
  if (status && status !== 'fog' && !summary) error('missing-summary', `a ${status} node needs a summary (one or two sentences)`);
  if (summary && countSentences(summary) > LIMITS.summarySentences) {
    error('summary-sentences', `summary has ${countSentences(summary)} sentences; keep it to ${LIMITS.summarySentences} and put details in the body`);
  }

  const type = typeof d.type === 'string' ? d.type : '';
  if (graph === 'work' && isLeaf && status && !INACTIVE.has(status) && !type) {
    error('missing-type', `a ${status} work leaf needs a type: ${Object.keys(nodeTypes(index)).join(', ')}`);
  }
  if (graph === 'work' && isLeaf && (status === 'ready' || status === 'done') && !hasItems(d.done_when) && !CHECK_TYPES.has(type)) {
    error('missing-done-when', `a ${status} work leaf needs done_when: how to check that it is finished`);
  }
  if (graph === 'work' && isLeaf && status === 'ready' && CODE_TYPES.has(type) && !hasItems(d.touches)) {
    error('missing-touches', `a ready ${type} leaf needs touches: the system nodes it changes`);
  }
  if (graph === 'work') checkFlow(index, node, error, warn);

  if (!isLeaf && hasItems(d.done_when)) warn('parent-done-when', 'done_when on a parent is never checked; only leaves are executed');
  if (!isLeaf && status === 'ready') warn('parent-ready', 'a parent cannot be executed; mark its leaves ready instead');
  if (graph === 'work' && isLeaf && Array.isArray(d.touches) && d.touches.length > LIMITS.wideLeafTouches) {
    warn('wide-leaf', `touches ${d.touches.length} system nodes; consider splitting the leaf (more than ${LIMITS.wideLeafTouches} is a lot for one session)`);
  }
  if (graph === 'work' && isLeaf && CODE_TYPES.has(type) && (status === 'ready' || status === 'done') && hasItems(d.done_when)
    && !d.done_when.some((c) => isMap(c) && typeof c.cmd === 'string')) {
    warn('no-runnable-check', 'done_when has no runnable check ({cmd: "…"}), so "done" can only be judged, not verified');
  }

  checkEdges(index, node, error);
  if (Array.isArray(d.touches)) {
    d.touches.forEach((t, i) => {
      if (typeof t !== 'string' || !isNodeId(t)) return;
      const target = index.nodes.get(t);
      if (!target) error('dangling-ref', `touches[${i}] "${t}" is not a node`);
      else if (target.graph !== 'system') error('touches-not-system', `touches[${i}] "${t}" is a work node; touches lists system nodes`);
    });
  }
  checkRecordRefs(index, d.decisions, 'decision', 'decisions', error);
  checkRecordRefs(index, d.questions, 'question', 'questions', error);
}

/**
 * A node's workflow and its branch group (design §16.4, §16.5).
 * @param {ProjectIndex} index
 * @param {IndexedNode} node
 * @param {(rule: string, message: string) => void} error
 * @param {(rule: string, message: string) => void} warn
 */
function checkFlow(index, node, error, warn) {
  const d = node.data;
  const types = nodeTypes(index);
  if (typeof d.type === 'string' && isNodeId(d.type) && !types[d.type]) {
    error('unknown-type', `type "${d.type}" is not a node type; use one of ${Object.keys(types).join(', ')}, or create it (kind: node-type)`);
  }
  if (hasItems(d.stages)) checkStages(d.stages, error);
  const stages = hasItems(d.stages) ? d.stages.filter(isMap) : types[String(d.type)]?.stages ?? [];
  if (typeof d.stage === 'string' && stages.length && !stages.some((s) => s.id === d.stage)) {
    error('unknown-stage', `stage "${d.stage}" is not in this node's workflow (${stages.map((s) => String(s.id)).join(', ')})`);
  }
  if (typeof d.branch !== 'string') return;
  if (!/^(?!-)(?!.*(\.\.|\/\/|@\{|\.lock$|[/.]$))[A-Za-z0-9._/-]+$/.test(d.branch) || ['main', 'master', 'HEAD'].includes(d.branch)) {
    error('bad-branch', `branch "${d.branch}" can't be used: give a new branch name like "feat/billing", never the main branch`);
  }
  if (node.children.length === 0) error('branch-on-leaf', 'a branch belongs to a group of related nodes, not to one node: set it on their parent');
  else if (!descendants(index, node.id).some((n) => index.nodes.get(n)?.data.type === 'human-review')) {
    warn('branch-without-review', 'a branch ends in a human review: add a human-review node that depends on the others');
  }
  const above = ancestors(index, node.id).find((a) => index.nodes.get(a)?.data.branch);
  if (above) error('nested-branch', `"${above}" above it already has a branch; a node belongs to one branch`);
}

/** @param {unknown} list @param {(rule: string, message: string) => void} error */
function checkStages(list, error) {
  if (!Array.isArray(list)) return;
  const ids = list.filter(isMap).map((s) => s.id);
  list.forEach((s, i) => {
    if (!isMap(s)) return;
    if (ids.indexOf(s.id) !== i) error('duplicate-stage', `stage id "${String(s.id)}" appears twice`);
    if (s.on_fail === undefined || s.on_fail === null) return;
    const to = ids.indexOf(s.on_fail);
    if (to === -1 || to > i) error('bad-on-fail', `stage "${String(s.id)}": on_fail "${String(s.on_fail)}" must be this stage or an earlier one`);
  });
}

/** Node types and setup chapters (design §16.3, §16.4). @param {ProjectIndex} index @param {Issue[]} issues */
function checkTypesAndChapters(index, issues) {
  for (const [docs, schema] of /** @type {const} */ ([[index.nodeTypes, NODE_TYPE], [index.chapters, CHAPTER]])) {
    for (const doc of docs) {
      const error = reporter(issues, doc.file);
      checkFields(doc.data, schema.fields, '', error);
      if (typeof doc.data.id === 'string' && basename(doc.file) !== `${doc.data.id}.yaml`) error('filename-mismatch', `the file must be named after its id: ${doc.data.id}.yaml`);
      if (schema === NODE_TYPE) checkStages(doc.data.stages, error);
      else if (Array.isArray(doc.data.covers)) doc.data.covers.forEach((n, i) => checkNodeRef(index, n, `covers[${i}]`, error));
    }
  }
}

/**
 * @param {ProjectIndex} index
 * @param {IndexedNode} node
 * @param {(rule: string, message: string) => void} error
 */
function checkEdges(index, node, error) {
  const edges = node.data.edges;
  if (!Array.isArray(edges)) return;
  const allowed = /** @type {readonly string[]} */ (node.graph === 'system' ? SYSTEM_EDGE_KINDS : WORK_EDGE_KINDS);
  const seen = new Set();
  edges.forEach((e, i) => {
    if (!isMap(e) || typeof e.to !== 'string' || typeof e.kind !== 'string') return; // schema reported it
    const where = `edges[${i}] (${e.kind} → ${e.to})`;
    const key = `${e.kind}\u0000${e.to}`;
    if (seen.has(key)) return error('duplicate-edge', `${where} appears twice`);
    seen.add(key);
    if (e.to === node.id) return error('self-edge', `${where} points at the node itself`);
    if (!isNodeId(e.to)) return; // bad-format already reported
    const target = index.nodes.get(e.to);
    if (!target) return error('dangling-ref', `${where}: there is no node "${e.to}"`);
    if (![...SYSTEM_EDGE_KINDS, ...WORK_EDGE_KINDS].includes(/** @type {never} */ (e.kind))) return; // bad-enum already reported
    if (!allowed.includes(e.kind)) {
      return error('edge-kind-graph', `${where}: "${e.kind}" is not a ${node.graph} edge; use one of ${allowed.join(', ')}`);
    }
    if (target.graph !== node.graph) {
      return error('cross-graph-edge', `${where}: edges stay within one graph; link work to system nodes with touches`);
    }
    if (e.kind === 'depends-on' && (ancestors(index, node.id).includes(e.to) || ancestors(index, e.to).includes(node.id))) {
      error('depends-on-lineage', `${where}: a node can't depend on its own ancestor or descendant`);
    }
  });
}

/**
 * Warn about levels with too many nodes to read as a graph (design §4.8).
 * @param {ProjectIndex} index
 * @param {Issue[]} issues
 */
function checkLevels(index, issues) {
  /** @param {string} file @param {number} count */
  const check = (file, count) => {
    if (count > LIMITS.levelSize) {
      reporter(issues, file, 'warning')('crowded-level', `${count} nodes on one level; more than ${LIMITS.levelSize} is hard to read, consider grouping them`);
    }
  };
  for (const graph of /** @type {const} */ (['system', 'work'])) check(`${graph}/`, index.roots[graph].length);
  for (const node of index.nodes.values()) check(node.file, node.children.length);
}

/**
 * Find dependency cycles, counting dependencies inherited from parents.
 *
 * "A depends-on B" means every leaf under A waits for every leaf under B. On a graph
 * with two vertices per node: `up:n` ("something in n waits") and `down:n` ("waiting
 * for n"), with edges child-up → parent-up, a-up → b-down for each dependency,
 * parent-down → child-down, and leaf-down → leaf-up, a cycle exists exactly when some
 * leaves wait for each other in a circle. That's linear in the size of the model.
 * @param {ProjectIndex} index
 * @param {Issue[]} issues
 */
function checkCycles(index, issues) {
  /** @type {Map<string, string[]>} */
  const next = new Map();
  /** @param {string} from @param {string} to */
  const link = (from, to) => (next.get(from) ?? next.set(from, []).get(from) ?? []).push(to);

  const work = [...index.nodes.values()].filter((n) => n.graph === 'work');
  for (const n of work) {
    if (n.parent) link(`up:${n.id}`, `up:${n.parent}`);
    for (const c of n.children) link(`down:${n.id}`, `down:${c}`);
    if (n.children.length === 0) link(`down:${n.id}`, `up:${n.id}`);
    for (const e of Array.isArray(n.data.edges) ? n.data.edges : []) {
      if (!isMap(e) || e.kind !== 'depends-on' || typeof e.to !== 'string' || e.to === n.id) continue;
      const target = index.nodes.get(e.to);
      if (!target || target.graph !== 'work') continue;
      if (ancestors(index, n.id).includes(e.to) || ancestors(index, e.to).includes(n.id)) continue; // lineage rule
      link(`up:${n.id}`, `down:${e.to}`);
    }
  }

  // Iterative DFS; every back edge closes a cycle. Report each distinct cycle once.
  /** @type {Map<string, 0 | 1 | 2>} */
  const state = new Map(); // 0/undefined = new, 1 = on the stack, 2 = finished
  const reported = new Set();
  for (const start of next.keys()) {
    if (state.get(start)) continue;
    /** @type {{ v: string, i: number }[]} */
    const stack = [{ v: start, i: 0 }];
    state.set(start, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const out = next.get(top.v) ?? [];
      if (top.i >= out.length) {
        state.set(top.v, 2);
        stack.pop();
        continue;
      }
      const w = out[top.i++];
      if (state.get(w) === 1) {
        const path = stack.slice(stack.findIndex((f) => f.v === w)).map((f) => f.v);
        reportCycle(index, path, reported, issues);
      } else if (!state.get(w)) {
        state.set(w, 1);
        stack.push({ v: w, i: 0 });
      }
    }
  }
}

/**
 * @param {ProjectIndex} index
 * @param {string[]} path vertices of the cycle, in order
 * @param {Set<string>} reported
 * @param {Issue[]} issues
 */
function reportCycle(index, path, reported, issues) {
  /** @type {[string, string][]} */
  const deps = [];
  path.forEach((v, i) => {
    const w = path[(i + 1) % path.length];
    if (v.startsWith('up:') && w.startsWith('down:')) deps.push([v.slice(3), w.slice(5)]);
  });
  const key = deps.map(([a, b]) => `${a}>${b}`).sort().join(',');
  if (reported.has(key) || deps.length === 0) return;
  reported.add(key);
  // Start the chain at the alphabetically first node, so the report doesn't depend on
  // where the search happened to begin.
  const start = deps.reduce((best, d, i) => (d[0] < deps[best][0] ? i : best), 0);
  deps.push(...deps.splice(0, start));
  const first = index.nodes.get(deps[0][0]);
  const chain = deps.map(([a, b]) => `${a} depends-on ${b}`).join('; ');
  reporter(issues, first?.file ?? 'work/')('work-cycle', `dependency cycle (counting parents' dependencies): ${chain}`);
}

// ---- records ----------------------------------------------------------------------------

/**
 * @param {ProjectIndex} index
 * @param {unknown} list
 * @param {RecordKind} kind
 * @param {string} path
 * @param {(rule: string, message: string) => void} error
 */
function checkRecordRefs(index, list, kind, path, error) {
  if (!Array.isArray(list)) return;
  list.forEach((id, i) => checkRecordRef(index, id, kind, `${path}[${i}]`, error));
}

/**
 * @param {ProjectIndex} index
 * @param {unknown} id
 * @param {RecordKind} kind
 * @param {string} path
 * @param {(rule: string, message: string) => void} error
 */
function checkRecordRef(index, id, kind, path, error) {
  if (typeof id === 'string' && isRecordId(id, kind) && !index.records.has(id) && !index.archived.has(id)) {
    error('dangling-ref', `${path} "${id}": there is no such ${kind}`);
  }
}

/**
 * @param {ProjectIndex} index
 * @param {unknown} id
 * @param {string} path
 * @param {(rule: string, message: string) => void} error
 */
function checkNodeRef(index, id, path, error) {
  if (typeof id === 'string' && isNodeId(id) && !index.nodes.has(id)) error('dangling-ref', `${path} "${id}": there is no such node`);
}

/**
 * @param {ProjectIndex} index
 * @param {IndexedRecord} record
 * @param {Issue[]} issues
 */
function checkRecord(index, record, issues) {
  const error = reporter(issues, record.file);
  const d = record.data;
  const kindById = recordKindOf(record.id);
  const kind = kindById ?? record.kind;
  const schema = SCHEMAS[kind];

  if (kindById && kindById !== record.kind) {
    error('wrong-folder', `${record.id} is a ${kindById} but lives in ${RECORD_DIRS[record.kind]}/; move it to ${RECORD_DIRS[kindById]}/`);
  }
  const parsedName = parseRecordFileName(basename(record.file));
  if (!parsedName || parsedName.id !== record.id) {
    error('filename-mismatch', `the file name must start with the id: ${record.id}-<slug>.md`);
  }
  checkFields(d, schema.fields, '', error);
  checkBody(record.body, schema.bodyMax, error);

  if (kind === 'decision') {
    checkRecordRefs(index, d.research, 'research', 'research', error);
    checkRecordRef(index, d.superseded_by, 'decision', 'superseded_by', error);
    if (Array.isArray(d.nodes)) d.nodes.forEach((n, i) => checkNodeRef(index, n, `nodes[${i}]`, error));
    if (d.status === 'superseded' && !d.superseded_by) error('missing-superseded-by', 'a superseded decision must name the decision that replaced it (superseded_by)');
    if (isMap(d.revisit)) {
      checkNodeRef(index, d.revisit.node_done, 'revisit.node_done', error);
      checkRevisitProfile(d.revisit.profile, error);
    }
  } else if (kind === 'question') {
    checkNodeRef(index, d.node, 'node', error);
    checkRecordRefs(index, d.deps, 'question', 'deps', error);
    checkRecordRefs(index, d.research, 'research', 'research', error);
    checkRecordRef(index, d.decision, 'decision', 'decision', error);
    if (typeof d.chapter === 'string' && !index.chapters.some((c) => c.data.id === d.chapter)) error('dangling-ref', `chapter "${d.chapter}": there is no such chapter`);
    if (d.status === 'answered' && (!d.decision || !isMap(d.answer))) {
      error('answered-without-decision', 'an answered question needs its answer and the decision it produced');
    }
    if (typeof d.recommended === 'string' && Array.isArray(d.options)) {
      const keys = d.options.filter(isMap).map((o) => o.key);
      if (!keys.includes(d.recommended)) error('bad-recommended', `recommended "${d.recommended}" is not one of the option keys (${keys.join(', ')})`);
    }
  } else if (kind === 'research') {
    if (Array.isArray(d.nodes)) d.nodes.forEach((n, i) => checkNodeRef(index, n, `nodes[${i}]`, error));
  }
}

/**
 * revisit.profile: profile dimensions mapped to lists of allowed values.
 * @param {unknown} profile
 * @param {(rule: string, message: string) => void} error
 */
function checkRevisitProfile(profile, error) {
  if (!isMap(profile)) return;
  for (const [dim, values] of Object.entries(profile)) {
    const spec = PROFILE.fields[dim];
    if (!spec) {
      error('bad-revisit', `revisit.profile.${dim} is not a profile dimension (${Object.keys(PROFILE.fields).join(', ')})`);
      continue;
    }
    const list = Array.isArray(values) ? values : [values];
    for (const v of list) {
      if (spec.type === 'enum' && !(spec.values ?? []).includes(/** @type {string} */ (v))) {
        error('bad-revisit', `revisit.profile.${dim} "${String(v)}" must be one of: ${(spec.values ?? []).join(', ')}`);
      }
    }
  }
}

/**
 * @param {string} body
 * @param {number | undefined} max
 * @param {(rule: string, message: string) => void} error
 */
function checkBody(body, max, error) {
  if (max !== undefined && body.length > max) {
    error('body-too-long', `the text below the frontmatter is ${body.length} characters; the budget is ${max} (move detail into child nodes or research notes)`);
  }
}

// ---- profile and workflows ----------------------------------------------------------------

/**
 * @param {ProjectIndex} index
 * @param {Issue[]} issues
 */
function checkProfile(index, issues) {
  if (!index.profile) {
    if (!index.problems.some((p) => p.file === 'project.md')) {
      reporter(issues, 'project.md', 'warning')('missing-profile', 'no project profile yet; concerns cannot be calibrated without it');
    }
    return;
  }
  const error = reporter(issues, index.profile.file);
  checkFields(index.profile.data, PROFILE.fields, '', error);
  for (const f of Array.isArray(index.profile.data.inferred) ? index.profile.data.inferred : []) {
    if (f === 'inferred' || !(f in PROFILE.fields)) error('bad-inferred', `inferred "${String(f)}" is not a profile field`);
  }
  checkBody(index.profile.body, PROFILE.bodyMax, error);
}

/**
 * @param {ProjectIndex} index
 * @param {Issue[]} issues
 * @param {string} skillDir
 */
function checkWorkflows(index, issues, skillDir) {
  /** @type {Map<string, string>} */
  const byId = new Map();
  /** @type {Set<string> | undefined} */
  let ids;
  for (const wf of index.workflows) {
    const error = reporter(issues, wf.file);
    checkFields(wf.data, WORKFLOW.fields, '', error);
    const id = wf.data.id;
    if (typeof id !== 'string') continue;
    if (basename(wf.file) !== `${id}.yaml`) error('filename-mismatch', `a workflow file must be named after its id: ${id}.yaml`);
    const other = byId.get(id);
    if (other) error('duplicate-id', `workflow id "${id}" is already used by ${other}`);
    else byId.set(id, wf.file);
    if (Array.isArray(wf.data.steps)) {
      const seen = new Set();
      for (const step of wf.data.steps) {
        if (!isMap(step) || typeof step.id !== 'string') continue;
        if (seen.has(step.id)) error('duplicate-step', `step id "${step.id}" appears twice`);
        seen.add(step.id);
      }
    }
    // A step's `do` names a section of the shipped reference with this id, or another
    // workflow (lib/workflows.js).
    ids ??= new Set(effectiveWorkflows(index, skillDir).keys());
    for (const p of checkSteps(id, wf.data.steps, ids, skillDir)) error(p.rule, p.message);
  }
}

// ---- concerns (design §8.1) ---------------------------------------------------------------

/** A file that turns a concern off needs only its id and the decision (checked below). */
const CONCERN_OFF_FIELDS = Object.freeze(Object.fromEntries(Object.entries(CONCERN.fields)
  .map(([key, spec]) => [key, key === 'id' ? spec : { ...spec, required: false }])));

/** @type {FieldSpec} */
const DETECTOR_TYPE = { type: 'enum', values: DETECTOR_TYPES, required: true };

/**
 * The checks on one concern file that need nothing else from the project: the schema,
 * each detector's parameters for its type, and the regular expressions. A test runs it on
 * the shipped library.
 * @param {Record<string, unknown>} data
 * @param {(rule: string, message: string) => void} error
 */
export function checkConcernData(data, error) {
  checkFields(data, data.enabled === false ? CONCERN_OFF_FIELDS : CONCERN.fields, '', error);
  if (!Array.isArray(data.detectors)) return;
  data.detectors.forEach((det, i) => {
    const path = `detectors[${i}]`;
    if (!isMap(det)) return;
    const type = /** @type {keyof typeof DETECTOR_PARAMS} */ (det.type);
    const params = typeof type === 'string' && Object.hasOwn(DETECTOR_PARAMS, type) ? DETECTOR_PARAMS[type] : null;
    if (!params) return checkValue(det.type ?? null, DETECTOR_TYPE, `${path}.type`, (rule, message) => error(det.type === undefined ? 'missing-field' : rule, det.type === undefined ? `${path}.type is required` : message));
    checkFields(det, { type: DETECTOR_TYPE, ...params }, path, error);
    if (type === 'graph_check' && typeof det.rule === 'string' && !Object.hasOwn(GRAPH_RULES, det.rule)) {
      error('unknown-graph-rule', `${path}.rule "${det.rule}" is not a graph rule; the rules are: ${Object.keys(GRAPH_RULES).join(', ')}`);
    }
    for (const key of DETECTOR_REGEX_PARAMS) {
      if (!(key in params) || typeof det[key] !== 'string') continue;
      try {
        new RegExp(/** @type {string} */ (det[key]));
      } catch (err) {
        error('bad-pattern', `${path}.${key} is not a regular expression JavaScript can read: ${/** @type {Error} */ (err).message}`);
      }
    }
  });
}

/**
 * @param {ProjectIndex} index
 * @param {Issue[]} issues
 * @param {string} skillDir
 */
function checkConcerns(index, issues, skillDir) {
  /** @type {Map<string, string>} */
  const byId = new Map();
  /** @type {Set<string> | undefined} */
  let shipped;
  for (const doc of index.concerns) {
    const error = reporter(issues, doc.file);
    const d = doc.data;
    checkConcernData(d, error);
    const id = d.id;
    if (typeof id !== 'string') continue;
    if (basename(doc.file) !== `${id}.yaml`) error('filename-mismatch', `a concern file must be named after its id: ${id}.yaml`);
    const other = byId.get(id);
    if (other) error('duplicate-id', `concern id "${id}" is already used by ${other}`);
    else byId.set(id, doc.file);
    if (d.enabled === false) {
      if (d.decision === undefined || d.decision === null || d.decision === '') {
        error('disabled-without-decision', `turning "${id}" off needs the decision that says why (decision: d-…); record it first`);
      }
      checkRecordRef(index, d.decision, 'decision', 'decision', error);
      shipped ??= new Set(shippedConcerns(skillDir).map((c) => c.id));
      if (!shipped.has(id)) {
        reporter(issues, doc.file, 'warning')('unknown-concern', `the skill has no concern "${id}" to turn off; check the id`);
      }
    } else {
      checkRecordRef(index, d.decision, 'decision', 'decision', error);
    }
  }
}

// ---- output -------------------------------------------------------------------------------

/**
 * Compact text for people and agents.
 * @param {ValidationResult} result
 * @returns {string}
 */
export function formatResult(result) {
  const lines = [
    ...result.errors.map((i) => `error ${i.file} [${i.rule}] ${i.message}`),
    ...result.warnings.map((i) => `warn  ${i.file} [${i.rule}] ${i.message}`),
  ];
  const s = result.stats;
  const counts = `${s.system} system + ${s.work} work nodes, ${s.decisions + s.questions + s.research} records`;
  const warnings = result.warnings.length ? `, ${result.warnings.length} warning${result.warnings.length === 1 ? '' : 's'}` : '';
  lines.push(result.ok
    ? `validate: ok (${counts}${warnings})`
    : `validate: ${result.errors.length} error${result.errors.length === 1 ? '' : 's'}${warnings} (${counts})`);
  return `${lines.join('\n')}\n`;
}
