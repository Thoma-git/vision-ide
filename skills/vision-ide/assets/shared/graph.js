// @ts-check
/**
 * The model as the shared graph logic reads it (design §4.5, §10). The page builds it from
 * `/api/state`, the CLI and the server from the project index: both hold the same fields.
 * Everything in assets/shared/ runs in the browser and in Node, so it imports nothing from
 * outside this folder. It never throws on bad content: validate reports that.
 */

/** Stored statuses, from least to most settled; the last three end a node's life. */
export const NODE_STATUSES = /** @type {const} */ ([
  'fog', 'sketched', 'specified', 'ready', 'done', 'dropped', 'out-of-scope',
]);
/** Statuses that end a node's life; used by roll-up (design §4.5). */
export const TERMINAL_STATUSES = /** @type {const} */ (['done', 'dropped', 'out-of-scope']);

/**
 * @typedef {object} GraphNode
 * @property {string} id
 * @property {'system' | 'work'} graph
 * @property {string | null} parent
 * @property {string[]} children      in stored order
 * @property {Record<string, unknown>} data
 */
/** @typedef {{ id: string, kind: string, data: Record<string, unknown> }} GraphRecord */
/** @typedef {{ from: string, to: string, kind: string }} Edge  as stored: on `from`, pointing at `to` */
/** @typedef {Record<string, 'in-progress' | 'review'>} Running  live leaves, by node id (runtime/exec.json) */

/**
 * @typedef {object} Model
 * @property {Map<string, GraphNode>} nodes
 * @property {{ system: string[], work: string[] }} roots
 * @property {Map<string, Edge[]>} edges                each node's own edges, to nodes that exist
 * @property {Map<string, GraphRecord[]>} blockingQuestions  open blocking questions, by node
 * @property {Running} running
 * @property {Record<string, { stages: import('./flow.js').Stage[] }>} types  node types, by id
 * @property {Chapter[]} chapters          the setup grilling's chapters
 */
/** @typedef {{ id: string, title: string, status: string, order?: number, covers?: string[], summary?: string }} Chapter */

/** Types whose leaves change code: they name what they touch. */
export const CODE_TYPES = new Set(['task', 'fix']);
/** Types that are a check themselves, so they need no `done_when`. */
export const CHECK_TYPES = new Set(['agent-review', 'human-review', 'decide']);

/**
 * @param {Iterable<GraphNode>} nodes
 * @param {Iterable<GraphRecord>} [records]
 * @param {Running} [running]
 * @param {{ types?: Model['types'], chapters?: Chapter[] }} [more]
 * @returns {Model}
 */
export function makeModel(nodes, records = [], running = {}, { types = {}, chapters = [] } = {}) {
  /** @type {Model} */
  const model = { nodes: new Map(), roots: { system: [], work: [] }, edges: new Map(), blockingQuestions: new Map(), running, types, chapters };
  for (const n of nodes) {
    model.nodes.set(n.id, n);
    if (n.parent === null) model.roots[n.graph].push(n.id);
  }
  for (const n of model.nodes.values()) {
    /** @type {Edge[]} */
    const own = [];
    for (const e of Array.isArray(n.data.edges) ? n.data.edges : []) {
      const target = model.nodes.get(e?.to);
      if (!target || target.graph !== n.graph || target.id === n.id || typeof e.kind !== 'string') continue;
      own.push({ from: n.id, to: e.to, kind: e.kind });
    }
    model.edges.set(n.id, own);
  }
  for (const r of records) {
    const { node, status, blocking } = r.data;
    if (r.kind !== 'question' || status !== 'open' || blocking !== true || typeof node !== 'string') continue;
    model.blockingQuestions.set(node, [...(model.blockingQuestions.get(node) ?? []), r]);
  }
  return model;
}

/**
 * The node, then its ancestors, nearest first.
 * @param {Model} model @param {string} id
 * @returns {string[]}
 */
export function lineage(model, id) {
  /** @type {string[]} */
  const out = [];
  for (let n = model.nodes.get(id); n; n = n.parent === null ? undefined : model.nodes.get(n.parent)) out.push(n.id);
  return out;
}

/** @param {Model} model @param {string} id */
export const isLeaf = (model, id) => (model.nodes.get(id)?.children.length ?? 0) === 0;

/**
 * The leaves under a node in stored order; a leaf's own is itself.
 * @param {Model} model @param {string} id
 * @returns {string[]}
 */
export function leavesUnder(model, id) {
  const n = model.nodes.get(id);
  if (!n) return [];
  return n.children.length ? n.children.flatMap((c) => leavesUnder(model, c)) : [id];
}

/** @param {Model} model @param {string} id */
export const storedStatus = (model, id) => String(model.nodes.get(id)?.data.status ?? 'fog');
