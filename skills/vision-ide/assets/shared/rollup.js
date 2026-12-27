// @ts-check
/**
 * What blocks a node, and the status to show for it (design §4.5). Computed when
 * displayed, never stored.
 *
 * Dropping a parent (or putting it out of scope) ends everything under it. Otherwise a
 * parent's own stored status doesn't count: its children decide.
 */
import { NODE_STATUSES, TERMINAL_STATUSES, isLeaf, leavesUnder, lineage, storedStatus } from './graph.js';

/** @typedef {import('./graph.js').Model} Model */

/**
 * Why a node waits. `on` is the node that holds the edge or the question: the node itself,
 * or the ancestor it inherits it from.
 * @typedef {{ kind: 'dependency', on: string, node: string } | { kind: 'question', on: string, question: string }} Blocker
 */

const TERMINAL = new Set(/** @type {readonly string[]} */ (TERMINAL_STATUSES));

/** 'dropped' or 'out-of-scope' when the node or an ancestor is. @param {Model} model @param {string} id */
function ended(model, id) {
  return lineage(model, id).map((n) => storedStatus(model, n)).find((s) => s === 'dropped' || s === 'out-of-scope');
}

/**
 * Nothing left to do here: every leaf under it is done, dropped or out of scope. Dropped
 * work counts as finished, so what depended on it isn't stuck forever.
 * @param {Model} model @param {string} id
 */
export function isFinished(model, id) {
  return leavesUnder(model, id).every((leaf) => TERMINAL.has(storedStatus(model, leaf)) || ended(model, leaf) !== undefined);
}

/**
 * The unfinished `depends-on` targets and open blocking questions of the node and its
 * ancestors. A finished node waits for nothing.
 * @param {Model} model @param {string} id
 * @returns {Blocker[]}
 */
export function blockers(model, id) {
  if (isFinished(model, id)) return [];
  return lineage(model, id).flatMap((on) => [
    ...(model.edges.get(on) ?? [])
      .filter((e) => e.kind === 'depends-on' && !isFinished(model, e.to))
      .map((e) => /** @type {Blocker} */ ({ kind: 'dependency', on, node: e.to })),
    ...(model.blockingQuestions.get(on) ?? []).map((q) => /** @type {Blocker} */ ({ kind: 'question', on, question: q.id })),
  ]);
}

/**
 * The status to show: a stored status, `in-progress`, `review` or `blocked`.
 * @param {Model} model @param {string} id
 * @returns {string}
 */
export function displayStatus(model, id) {
  const end = ended(model, id);
  if (end) return end;
  const own = storedStatus(model, id);
  if (isLeaf(model, id)) {
    if (TERMINAL.has(own)) return own;
    return model.running[id] ?? (blockers(model, id).length ? 'blocked' : own);
  }
  const children = childStatuses(model, id);
  const active = children.filter((s) => !TERMINAL.has(s));
  if (!active.length) return children.includes('done') ? 'done' : children.includes('dropped') ? 'dropped' : 'out-of-scope';
  if (active.some((s) => s === 'in-progress' || s === 'review')) return 'in-progress';
  // Blocked only when nothing under it can move; otherwise the least settled child that can.
  return NODE_STATUSES.find((s) => active.includes(s)) ?? 'blocked';
}

/** @param {Model} model @param {string} id */
const childStatuses = (model, id) => (model.nodes.get(id)?.children ?? []).map((c) => displayStatus(model, c));

/**
 * How many children show each status: the parent's stacked bar.
 * @param {Model} model @param {string} id
 * @returns {Record<string, number>}
 */
export function statusCounts(model, id) {
  /** @type {Record<string, number>} */
  const counts = {};
  for (const s of childStatuses(model, id)) counts[s] = (counts[s] ?? 0) + 1;
  return counts;
}
