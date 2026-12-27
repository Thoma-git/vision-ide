// @ts-check
/**
 * A lifted view (shared/lift.js) → an ELK graph, and ELK's result → plain positions
 * (design §10). No DOM, so the tests run it in Node.
 *
 * Children go in their stored order and ELK keeps that order (`considerModelOrder`), which
 * is what keeps a view stable from one layout to the next (spike S2.1). Line counts are ELK
 * labels, so ELK finds room for them. Stubs are small nodes pinned to the first or last
 * layer: the border of the view.
 */

/** @typedef {import('../../shared/lift.js').View} View */
/** @typedef {import('../../shared/lift.js').Line} Line */
/** @typedef {import('../../shared/lift.js').Stub} Stub */
/** @typedef {{ x: number, y: number, width: number, height: number }} Box */
/** @typedef {{ x: number, y: number }} Point */

/** An end outside the view. One border node stands for all stubs to it in one direction. @typedef {Box & { id: string, direction: 'in' | 'out', other: string }} BorderNode */
/** @typedef {{ id: string, line: Line | Stub, stub: boolean, points: Point[], label: (Box & { text: string }) | null }} Route */
/** @typedef {{ width: number, height: number, nodes: Map<string, Box>, border: BorderNode[], routes: Route[] }} Layout */

export const HEADER = 50;
/** A node that shows whose turn it is has a line more. */
export const TURN_HEIGHT = 74;
export const STUB_HEIGHT = 26;
const PAD = 14;

/** Not inherited by nested boxes, so every container gets them. */
const SPACING = {
  'elk.spacing.nodeNode': '18',
  'elk.layered.spacing.nodeNodeBetweenLayers': '40',
  'elk.spacing.edgeNode': '12',
  'elk.spacing.edgeLabel': '4',
};
const OPTIONS = {
  ...SPACING,
  'elk.algorithm': 'layered',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.padding': '[top=16,left=16,bottom=16,right=16]',
  'elk.json.edgeCoords': 'ROOT',
};

/** @param {Stub} s */
const borderId = (s) => `stub:${s.direction}:${s.other}`;

/** Stubs of the root itself have no node to end at; the page names them above the view. @param {View} view */
const drawnStubs = (view) => view.stubs.filter((s) => s.node !== view.root);

/**
 * @param {View} view
 * @param {{ direction: 'RIGHT' | 'DOWN', widthOf: (id: string) => number, heightOf?: (id: string) => number }} options
 *   `widthOf`: the width a node's header needs; also asked for a stub's `other`
 * @returns {any} an ELK graph
 */
export function toElk(view, { direction, widthOf, heightOf = () => HEADER }) {
  const root = { id: 'root', layoutOptions: { ...OPTIONS, 'elk.direction': direction }, children: /** @type {any[]} */ ([]), edges: /** @type {any[]} */ ([]) };
  /** @type {Map<string | null, any>} */
  const boxes = new Map([[null, root]]);
  const parents = new Map(view.nodes.map((n) => [n.id, n.parent]));
  const stubs = drawnStubs(view);
  /** @param {'in' | 'out'} side */
  const addBorder = (side) => {
    for (const other of new Set(stubs.filter((s) => s.direction === side).map((s) => s.other))) {
      root.children.push({
        id: `stub:${side}:${other}`, width: widthOf(other), height: STUB_HEIGHT,
        layoutOptions: { 'elk.layered.layering.layerConstraint': side === 'in' ? 'FIRST_SEPARATE' : 'LAST_SEPARATE' },
      });
    }
  };

  addBorder('in');
  for (const n of view.nodes) {
    const width = widthOf(n.id);
    const box = n.expanded
      ? {
        id: n.id, children: [], edges: [],
        layoutOptions: {
          ...SPACING,
          'elk.padding': `[top=${HEADER + 8},left=${PAD},bottom=${PAD},right=${PAD}]`,
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          // ELK turns a DOWN layout on its side, the minimum size of a nested box included.
          'elk.nodeSize.minimum': direction === 'DOWN' ? `(${HEADER},${width})` : `(${width},${HEADER})`,
        },
      }
      : { id: n.id, width, height: heightOf(n.id) };
    boxes.get(n.parent).children.push(box);
    boxes.set(n.id, box);
  }
  addBorder('out');

  /** The boxes around a node, nearest first. @param {string} id */
  const around = (id) => {
    /** @type {(string | null)[]} */
    const out = [];
    for (let p = parents.get(id) ?? null; p !== null; p = parents.get(p) ?? null) out.push(p);
    return [...out, null];
  };
  /** @param {string} id @param {string} source @param {string} target @param {number} count @param {string | null} holder */
  const addEdge = (id, source, target, count, holder) => {
    const text = `×${count}`;
    boxes.get(holder).edges.push({
      id, sources: [source], targets: [target],
      ...(count > 1 ? { labels: [{ text, width: 8 + 7 * text.length, height: 16 }] } : {}),
    });
  };
  view.lines.forEach((l, i) => {
    const target = around(l.target);
    addEdge(`line:${i}`, l.source, l.target, l.count, around(l.source).find((b) => target.includes(b)) ?? null);
  });
  stubs.forEach((s, i) => {
    const [from, to] = s.direction === 'in' ? [borderId(s), s.node] : [s.node, borderId(s)];
    addEdge(`stubline:${i}`, from, to, s.count, null);
  });
  return root;
}

/**
 * ELK's result with every position relative to the whole drawing.
 * @param {any} laid  what ELK returned for `toElk(view)`
 * @param {View} view
 * @returns {Layout}
 */
export function readLayout(laid, view) {
  const stubs = drawnStubs(view);
  /** @type {Layout} */
  const out = { width: laid.width, height: laid.height, nodes: new Map(), border: [], routes: [] };
  /** @param {any} box @param {number} ox @param {number} oy */
  const walk = (box, ox, oy) => {
    for (const c of box.children ?? []) {
      const at = { x: ox + c.x, y: oy + c.y, width: c.width, height: c.height };
      const border = /^stub:(in|out):(.+)$/.exec(c.id);
      if (border) out.border.push({ ...at, id: c.id, direction: /** @type {'in' | 'out'} */ (border[1]), other: border[2] });
      else out.nodes.set(c.id, at);
      walk(c, at.x, at.y);
    }
    for (const e of box.edges ?? []) {
      const [kind, i] = e.id.split(':');
      const stub = kind === 'stubline';
      const line = stub ? stubs[Number(i)] : view.lines[Number(i)];
      const label = e.labels?.[0];
      for (const s of e.sections ?? []) {
        out.routes.push({
          id: e.id, line, stub,
          points: [s.startPoint, ...(s.bendPoints ?? []), s.endPoint],
          label: label ? { x: label.x, y: label.y, width: label.width, height: label.height, text: label.text } : null,
        });
      }
    }
  };
  walk(laid, 0, 0);
  return out;
}
