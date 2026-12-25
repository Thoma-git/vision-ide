// @ts-check
/**
 * How the two graphs hang together (VISION §4.2): a work leaf `touches` system nodes.
 */
import { lineage } from './graph.js';

/** @typedef {import('./graph.js').Model} Model */

/** @param {Model} model @param {string} id @returns {string[]} */
const touches = (model, id) => {
  const t = model.nodes.get(id)?.data.touches;
  return Array.isArray(t) ? t.filter((x) => model.nodes.get(x)?.graph === 'system') : [];
};

/**
 * The nodes of the other graph linked to this one, in stored order: what a work node or
 * anything under it touches, or the work that touches a system node or anything under it.
 * @param {Model} model @param {string} id
 * @returns {string[]}
 */
export function linkedNodes(model, id) {
  const graph = model.nodes.get(id)?.graph;
  if (!graph) return [];
  const work = [...model.nodes.values()].filter((n) => n.graph === 'work').map((n) => n.id);
  if (graph === 'system') return work.filter((w) => touches(model, w).some((s) => lineage(model, s).includes(id)));
  const touched = new Set(work.filter((w) => lineage(model, w).includes(id)).flatMap((w) => touches(model, w)));
  return [...model.nodes.keys()].filter((n) => touched.has(n));
}

/**
 * Is this node, or something under it, in the set? For a closed node that stands for all it
 * holds.
 * @param {Model} model @param {ReadonlySet<string>} set @param {string} id
 */
export function holdsAny(model, set, id) {
  for (const x of set) if (lineage(model, x).includes(id)) return true;
  return false;
}
