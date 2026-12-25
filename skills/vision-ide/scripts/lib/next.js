// @ts-check
/**
 * What to work on next (`vi next`; design §4.5, §7): the ready frontier, the blocking
 * questions that hold leaves up, the leaves to work out next, and the critical path. The
 * answers come from assets/shared/, so the page shows the same.
 */
import { criticalPath, obstacles, unfinishedLeaves } from '../../assets/shared/frontier.js';
import { makeModel } from '../../assets/shared/graph.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('../../assets/shared/frontier.js').Obstacle} Obstacle */

/** @typedef {{ id: string, title: string, status: string, type?: string, mode?: string, critical: boolean, obstacles: Obstacle[] }} Leaf */
/** @typedef {{ id: string, node: string, prompt: string, recommended?: string, holds: string[] }} HoldingQuestion */

/**
 * @typedef {object} Next
 * @property {number} leaves              every work leaf, finished ones included
 * @property {Leaf[]} ready               can start now
 * @property {HoldingQuestion[]} questions  open blocking questions that hold up leaves
 * @property {Leaf[]} shape               nothing blocks them, but they aren't ready yet
 * @property {Leaf[]} waiting             the other unfinished leaves
 * @property {{ id: string, status: string }[]} criticalPath  first to last
 */

/** Lines per list in the text output; `--json` has them all. */
const MAX_LINES = 10;

/**
 * @param {ProjectIndex} index
 * @returns {Next}
 */
export function whatNext(index) {
  const model = makeModel(index.nodes.values(), index.records.values());
  const path = criticalPath(model);
  const critical = new Set(path);
  const statusOf = (/** @type {string} */ id) => String(index.nodes.get(id)?.data.status ?? 'fog');
  /** @type {Next} */
  const next = {
    leaves: [...index.nodes.values()].filter((n) => n.graph === 'work' && n.children.length === 0).length,
    ready: [], questions: [], shape: [], waiting: [],
    criticalPath: path.map((id) => ({ id, status: statusOf(id) })),
  };
  /** @type {Map<string, HoldingQuestion>} */
  const questions = new Map();
  for (const id of unfinishedLeaves(model)) {
    const data = index.nodes.get(id)?.data ?? {};
    const why = obstacles(model, id);
    /** @type {Leaf} */
    const leaf = {
      id, title: String(data.title ?? id), status: statusOf(id),
      ...(typeof data.type === 'string' ? { type: data.type } : {}), ...(typeof data.mode === 'string' ? { mode: data.mode } : {}),
      critical: critical.has(id), obstacles: why,
    };
    const blocked = why.some((o) => o.kind === 'dependency' || o.kind === 'question' || o.kind === 'running');
    (why.length === 0 ? next.ready : blocked ? next.waiting : next.shape).push(leaf);
    for (const o of why) {
      if (o.kind !== 'question') continue;
      const q = questions.get(o.question) ?? holding(index, o.question, o.on);
      q.holds.push(id);
      questions.set(q.id, q);
    }
  }
  next.questions = [...questions.values()];
  return next;
}

/**
 * @param {ProjectIndex} index @param {string} id @param {string} node
 * @returns {HoldingQuestion}
 */
function holding(index, id, node) {
  const data = index.records.get(id)?.data ?? {};
  const options = Array.isArray(data.options) ? data.options : [];
  const label = options.find((o) => o?.key === data.recommended)?.label;
  return {
    id, node, prompt: String(data.prompt ?? ''),
    ...(typeof data.recommended === 'string' ? { recommended: label ? `${data.recommended}, "${label}"` : data.recommended } : {}),
    holds: [],
  };
}

/**
 * @param {Next} next
 * @returns {string}
 */
export function formatNext(next) {
  if (next.leaves === 0) return 'The work graph is empty: there is nothing to pick from yet.\n';
  if (!next.criticalPath.length) return 'Every leaf of the work graph is finished.\n';
  /** @type {string[]} */
  const lines = [];
  /** @param {string} title @param {string[]} items */
  const section = (title, items) => {
    lines.push(items.length ? `${title} (${items.length}):` : `${title}: none`, ...items.slice(0, MAX_LINES).map((i) => `- ${i}`));
    if (items.length > MAX_LINES) lines.push(`- … and ${items.length - MAX_LINES} more (--json lists them all)`);
  };
  /** @param {Leaf} l @param {string[]} facts */
  const line = (l, facts) => `${l.id}: ${l.title} (${[...facts, ...(l.critical ? ['on the critical path'] : [])].join('; ')})`;

  section('Ready to start', next.ready.map((l) => line(l, [[l.type, l.mode].filter(Boolean).join(', ') || l.status])));
  if (next.questions.length) {
    section('Blocking questions', next.questions.map((q) => `${q.id}: ${q.prompt}${q.recommended ? ` (recommended: ${q.recommended})` : ''} Holds up: ${q.holds.join(', ')}`));
  }
  if (next.shape.length) section('Not blocked, but not ready yet: work these out', next.shape.map((l) => line(l, shapeFacts(l))));
  if (next.waiting.length) lines.push(`Waiting for other work or an answer: ${next.waiting.length}`);
  const n = next.criticalPath.length;
  lines.push(`Critical path (${n} unfinished ${n === 1 ? 'leaf' : 'leaves'}): ${next.criticalPath.map((s) => `${s.id} (${s.status})`).join(' → ')}`);
  return `${lines.join('\n')}\n`;
}

/** @param {Leaf} leaf @returns {string[]} */
function shapeFacts(leaf) {
  return [leaf.status, ...leaf.obstacles.flatMap((o) => (o.kind === 'fog' ? [`${o.on} above it is fog`] : o.kind === 'missing' ? [`no ${o.field}`] : []))];
}
