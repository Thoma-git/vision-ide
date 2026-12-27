// @ts-check
/**
 * What one view of a graph shows (design §10; VISION §6.2): the visible nodes, the edges
 * between them, and the stubs that leave the view.
 *
 * Each stored edge is drawn between the nearest visible ancestors of its ends, and edges
 * that land on the same pair merge into one line. When a line's own two nodes hold an edge
 * themselves, that edge is drawn and the ones it implies are only listed.
 *
 * Lines point the way the work flows: `a depends-on b` is a line from b to a. Every other
 * kind points the way it is stored.
 */
import { lineage } from './graph.js';

/** @typedef {import('./graph.js').Model} Model */
/** @typedef {import('./graph.js').Edge} Edge */

/** @typedef {{ id: string, parent: string | null, leaf: boolean, expanded: boolean, chain?: string[] }} ViewNode  `parent` is null at the view's top level; `chain`: see chains.js */

/**
 * @typedef {object} Line
 * @property {string} source
 * @property {string} target
 * @property {boolean} derived    no stored edge joins these two nodes themselves
 * @property {string[]} kinds
 * @property {number} count       how many stored edges it stands for
 * @property {Edge[]} edges       those edges
 * @property {Edge[]} implied     deeper edges a real line covers, not counted
 */

/**
 * An edge that crosses the border of a drilled-in view. `node` is the visible end, or the
 * root itself; `other` is the end outside, as the highest ancestor that doesn't hold the
 * view. `in` flows into the view.
 * @typedef {{ direction: 'in' | 'out', node: string, other: string, kinds: string[], count: number, edges: Edge[] }} Stub
 */

/**
 * @typedef {object} View
 * @property {string | null} root
 * @property {ViewNode[]} nodes          parents before children, siblings in stored order
 * @property {Line[]} lines
 * @property {Stub[]} stubs
 * @property {Map<string, string[]>} [unfolded]  chains left open, chain id → steps (chains.js)
 * @property {Map<string, Edge[]>} inside  edges not drawn: both ends within this one visible node
 */

/**
 * @param {Model} model
 * @param {{ graph: 'system' | 'work', root?: string | null, expanded?: Iterable<string> }} options
 *   `root`: the node drilled into; `expanded`: the nodes opened in place
 * @returns {View}
 */
export function liftView(model, { graph, root = null, expanded = [] }) {
  const open = new Set(expanded);
  /** @type {Map<string, ViewNode>} */
  const visible = new Map();
  /** @param {string[]} ids @param {string | null} parent */
  const show = (ids, parent) => {
    for (const id of ids) {
      const children = model.nodes.get(id)?.children ?? [];
      const isOpen = open.has(id) && children.length > 0;
      visible.set(id, { id, parent, leaf: children.length === 0, expanded: isOpen });
      if (isOpen) show(children, id);
    }
  };
  show(root === null ? model.roots[graph] : model.nodes.get(root)?.children ?? [], null);

  /** @type {Map<string, Line>} */
  const lines = new Map();
  /** @type {Map<string, Stub>} */
  const stubs = new Map();
  /** @type {Map<string, Edge[]>} */
  const inside = new Map();
  const above = new Set(root === null ? [] : lineage(model, root));

  for (const n of model.nodes.values()) {
    if (n.graph !== graph) continue;
    for (const edge of model.edges.get(n.id) ?? []) {
      const [from, to] = edge.kind === 'depends-on' ? [edge.to, edge.from] : [edge.from, edge.to];
      const [fromLine, toLine] = [lineage(model, from), lineage(model, to)];
      const fromIn = root === null || fromLine.includes(root);
      const toIn = root === null || toLine.includes(root);
      if (!fromIn && !toIn) continue;
      const source = fromLine.find((x) => visible.has(x)) ?? root;
      const target = toLine.find((x) => visible.has(x)) ?? root;

      if (fromIn && toIn) {
        // One node holds both ends: the same visible node, an open parent of the other, or the root.
        const holder = source === target ? source : fromLine.includes(to) ? target : toLine.includes(from) ? source : undefined;
        if (holder !== undefined) {
          if (holder !== null) push(inside, holder, edge);
          continue;
        }
        if (source === null || target === null) continue;
        const key = `${source}>${target}`;
        const line = lines.get(key) ?? { source, target, derived: true, kinds: [], count: 0, edges: [], implied: [] };
        const real = source === from && target === to;
        if (real && line.derived) {
          line.derived = false;
          line.implied = line.edges;
          line.edges = [];
        }
        (real || line.derived ? line.edges : line.implied).push(edge);
        lines.set(key, line);
        continue;
      }

      const node = fromIn ? source : target;
      if (node === null) continue;
      const outside = fromIn ? toLine : fromLine;
      const other = outside.findLast((x) => !above.has(x)) ?? outside[0];
      const direction = fromIn ? 'out' : 'in';
      const key = `${direction} ${node} ${other}`;
      const stub = stubs.get(key) ?? { direction, node, other, kinds: [], count: 0, edges: [] };
      stub.edges.push(edge);
      stubs.set(key, stub);
    }
  }
  for (const x of [...lines.values(), ...stubs.values()]) {
    x.kinds = [...new Set(x.edges.map((e) => e.kind))];
    x.count = x.edges.length;
  }
  return { root, nodes: [...visible.values()], lines: [...lines.values()], stubs: [...stubs.values()], inside };
}

/** @param {Map<string, Edge[]>} map @param {string} key @param {Edge} edge */
function push(map, key, edge) {
  const list = map.get(key);
  if (list) list.push(edge);
  else map.set(key, [edge]);
}
