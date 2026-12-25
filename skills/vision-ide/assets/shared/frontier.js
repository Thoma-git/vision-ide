// @ts-check
/**
 * What can start now, and what decides how long the rest takes (design §4.5).
 */
import { isLeaf, leavesUnder, lineage, storedStatus } from './graph.js';
import { blockers, isFinished } from './rollup.js';

/** @typedef {import('./graph.js').Model} Model */
/** @typedef {import('./rollup.js').Blocker} Blocker */

/**
 * Why a leaf can't start yet: a blocker, or
 * - `status`: it isn't `ready`;  - `running`: someone is on it;
 * - `fog`: the ancestor `on` is still fog;  - `missing`: it lacks `field`.
 * @typedef {Blocker | { kind: 'status', status: string } | { kind: 'running' } | { kind: 'fog', on: string } | { kind: 'missing', field: string }} Obstacle
 */

/** @param {unknown} v */
const filled = (v) => Array.isArray(v) && v.length > 0;

/**
 * Every unfinished work leaf, in stored order.
 * @param {Model} model
 * @returns {string[]}
 */
export function unfinishedLeaves(model) {
  return model.roots.work.flatMap((r) => leavesUnder(model, r)).filter((id) => !isFinished(model, id));
}

/**
 * What keeps an unfinished work leaf from starting; empty when it can start now.
 * @param {Model} model @param {string} id
 * @returns {Obstacle[]}
 */
export function obstacles(model, id) {
  const data = model.nodes.get(id)?.data ?? {};
  const status = storedStatus(model, id);
  /** @type {Obstacle[]} */
  const out = [...blockers(model, id)];
  if (model.running[id]) out.push({ kind: 'running' });
  for (const a of lineage(model, id).slice(1)) if (storedStatus(model, a) === 'fog') out.push({ kind: 'fog', on: a });
  if (status !== 'ready') out.push({ kind: 'status', status });
  else {
    if (!filled(data.done_when)) out.push({ kind: 'missing', field: 'done_when' });
    if (data.type === 'task' && !filled(data.touches)) out.push({ kind: 'missing', field: 'touches' });
  }
  return out;
}

/**
 * The ready frontier: the work leaves that can start now, in stored order.
 * @param {Model} model
 * @returns {string[]}
 */
export function readyFrontier(model) {
  return unfinishedLeaves(model).filter((id) => obstacles(model, id).length === 0);
}

/**
 * The critical path: the longest chain of unfinished leaves through `depends-on` edges,
 * inherited ones included, first to last. Counted in leaves; of equally long chains, the
 * first in stored order. Linear in the size of the model.
 * @param {Model} model
 * @returns {string[]}
 */
export function criticalPath(model) {
  /** @typedef {{ leaf: string, length: number, before: Step | null }} Step */
  /** @type {Map<string, Step | null>} */
  const memo = new Map();
  /**
   * In an invalid model with a cycle, a step that is still being worked out counts as null.
   * @param {string} key @param {() => Step | null} compute
   */
  const once = (key, compute) => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    memo.set(key, null);
    const step = compute();
    memo.set(key, step);
    return step;
  };
  /** @param {(Step | null)[]} steps @returns {Step | null} */
  const longest = (steps) => steps.reduce((best, s) => (s && (!best || s.length > best.length) ? s : best), null);

  /** The longest chain that ends at a leaf under `id`. @param {string} id @returns {Step | null} */
  const endingIn = (id) => once(`in:${id}`, () => {
    if (!isLeaf(model, id)) return longest((model.nodes.get(id)?.children ?? []).map(endingIn));
    if (isFinished(model, id)) return null;
    const before = waitsFor(id);
    return { leaf: id, length: (before?.length ?? 0) + 1, before };
  });
  /** The longest chain `id` waits for, itself or through an ancestor. @param {string} id @returns {Step | null} */
  const waitsFor = (id) => once(`for:${id}`, () => {
    const parent = model.nodes.get(id)?.parent ?? null;
    const own = (model.edges.get(id) ?? []).filter((e) => e.kind === 'depends-on').map((e) => endingIn(e.to));
    return longest([...own, parent === null ? null : waitsFor(parent)]);
  });

  /** @type {string[]} */
  const path = [];
  for (let s = longest(model.roots.work.map(endingIn)); s; s = s.before) path.unshift(s.leaf);
  return path;
}

/**
 * The stored edges that make the critical path a chain: between two steps in a row, each
 * `depends-on` of the later one, or of an ancestor, that waits for the earlier one.
 * @param {Model} model
 * @param {string[]} path  from criticalPath
 * @returns {Set<import('./graph.js').Edge>}
 */
export function criticalEdges(model, path) {
  return new Set(path.slice(1).flatMap((leaf, i) => {
    const before = lineage(model, path[i]);
    return lineage(model, leaf).flatMap((n) => (model.edges.get(n) ?? []).filter((e) => e.kind === 'depends-on' && before.includes(e.to)));
  }));
}
