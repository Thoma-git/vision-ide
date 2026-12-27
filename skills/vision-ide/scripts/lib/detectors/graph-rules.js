// @ts-check
/**
 * Named checks on the model, for `graph_check` detectors (design §8.2). A concern names a
 * rule; the rule is code, so a concern file can't make the engine run anything new. An
 * unknown name is a validate error (`unknown-graph-rule`).
 *
 * Each rule returns a detector result. `present` means the practice holds for every node
 * it is about; `unknown` means there is nothing to judge yet. Dropped and out-of-scope
 * nodes are never counted.
 */
import { isLeaf } from '../index.js';
import { listOf } from './scan.js';

/** @typedef {import('../index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('../index.js').IndexedNode} IndexedNode */
/** @typedef {{ state: 'present' | 'absent' | 'unknown', evidence: string[], confidence: number }} Detection */
/** @typedef {{ about: string, check: (index: ProjectIndex) => Detection }} GraphRule */

/** A done_when sentence that names a test. */
const TEST_WORDS = /\b(tests?|tested|specs?|e2e|end-to-end)\b/i;

/** @param {ProjectIndex} index @param {'system' | 'work'} graph @returns {IndexedNode[]} */
const liveLeaves = (index, graph) => [...index.nodes.values()]
  .filter((n) => n.graph === graph && isLeaf(index, n.id) && n.data.status !== 'dropped' && n.data.status !== 'out-of-scope');

/**
 * @param {IndexedNode[]} nodes   the nodes the rule is about
 * @param {(n: IndexedNode) => boolean} ok
 * @param {{ none: string, all: string, missing: string }} words
 * @returns {Detection}
 */
function everyNode(nodes, ok, words) {
  if (!nodes.length) return { state: 'unknown', evidence: [words.none], confidence: 0 };
  const bad = nodes.filter((n) => !ok(n)).map((n) => n.id);
  if (!bad.length) return { state: 'present', evidence: [`${words.all} (${nodes.length}: ${listOf(nodes.map((n) => n.id))})`], confidence: 1 };
  return { state: 'absent', evidence: [`${words.missing}: ${listOf(bad)}`], confidence: 1 };
}

/** @type {Readonly<Record<string, GraphRule>>} */
export const GRAPH_RULES = Object.freeze({
  'code-leaves-have-test-done-when': {
    about: 'every ready or done task leaf that touches the system has a test in done_when (a sentence naming a test, or a {cmd} check)',
    check: (index) => everyNode(
      liveLeaves(index, 'work').filter((n) => n.data.type === 'task' && Array.isArray(n.data.touches) && n.data.touches.length > 0
        && (n.data.status === 'ready' || n.data.status === 'done')),
      (n) => Array.isArray(n.data.done_when) && n.data.done_when.some((d) => (typeof d === 'string' ? TEST_WORDS.test(d) : true)),
      { none: 'no ready or done task leaf touches the system yet', all: 'every code leaf has a test in done_when', missing: 'no test in done_when' },
    ),
  },
  'system-nodes-have-code': {
    about: 'every done system leaf names its code (code: globs), so drift can be checked',
    check: (index) => everyNode(
      liveLeaves(index, 'system').filter((n) => n.data.status === 'done'),
      (n) => Array.isArray(n.data.code) && n.data.code.length > 0,
      { none: 'no system leaf is done yet', all: 'every done system leaf names its code', missing: 'done system leaves with no code globs' },
    ),
  },
});
