// Throwaway spike code (S2.1): a view → an ELK graph, and positions back out. Never shipped.

export const SIZE = { leaf: [150, 34], closed: [170, 46], chain: [170, 40] };

export const BASE = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.spacing.nodeNode': '14',
  'elk.layered.spacing.nodeNodeBetweenLayers': '36',
  'elk.spacing.edgeNode': '10',
  'elk.json.edgeCoords': 'ROOT',
};

export const VARIANTS = {
  default: {},
  modelOrder: { 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES' },
  forceOrder: { 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES', 'elk.layered.crossingMinimization.forceNodeModelOrder': 'true' },
  semiInteractive: { 'elk.layered.crossingMinimization.semiInteractive': 'true' },
  interactive: {
    'elk.hierarchyHandling': 'SEPARATE_CHILDREN',
    'elk.layered.layering.strategy': 'INTERACTIVE',
    'elk.layered.crossingMinimization.strategy': 'INTERACTIVE',
    'elk.layered.cycleBreaking.strategy': 'INTERACTIVE',
  },
};

/**
 * @param {ReturnType<typeof import('./view.js').makeView>} view
 * @param {{variant?: keyof typeof VARIANTS, hints?: Map<string, {x: number, y: number}>}} opts
 *   hints: previous absolute positions; given to nodes that had one (the interactive variants)
 */
export function toElk(view, { variant = 'default', hints } = {}) {
  const { ix, visible, expanded, blocks } = view;
  const inBlock = new Map();
  for (const b of blocks) for (const m of b.members) inBlock.set(m, b.id);
  /** @type {Map<string | null, any>} */
  const box = new Map();
  const root = { id: 'root', layoutOptions: { ...BASE, ...VARIANTS[variant] }, children: [], edges: [] };
  box.set(view.root, root);
  /** @type {Map<string, string | null>} where each drawn node sits */
  const parentOf = new Map();
  const place = (/** @type {string | null} */ p) => {
    for (const c of ix.children.get(p) ?? []) {
      if (!visible.has(c)) continue;
      const b = inBlock.get(c);
      if (b) {
        if (b === `chain:${c}`) {
          const block = blocks.find((x) => x.id === b);
          box.get(p).children.push({ id: b, width: SIZE.chain[0], height: SIZE.chain[1], labels: [{ text: `${block?.members.length} steps` }] });
          parentOf.set(b, p);
        }
        continue;
      }
      const open = expanded.has(c) && (ix.children.get(c) ?? []).length > 0;
      const leaf = (ix.children.get(c) ?? []).length === 0;
      const n = open
        ? { id: c, labels: [{ text: ix.byId.get(c).title }], children: [], edges: [], layoutOptions: { 'elk.padding': '[top=26,left=10,bottom=10,right=10]' } }
        : { id: c, labels: [{ text: ix.byId.get(c).title }], width: (leaf ? SIZE.leaf : SIZE.closed)[0], height: (leaf ? SIZE.leaf : SIZE.closed)[1] };
      box.get(p).children.push(n);
      box.set(c, n);
      parentOf.set(c, p);
      if (open) place(c);
    }
  };
  place(view.root);
  // Each edge goes into the lowest common container of its ends.
  const chainOf = (/** @type {string} */ id) => id;
  const up = (/** @type {string} */ id) => {
    const out = [];
    for (let p = parentOf.get(id); p !== undefined; p = p === null ? undefined : parentOf.get(p)) {
      out.push(p);
      if (p === view.root) break;
    }
    return out;
  };
  for (const e of view.edges) {
    const s = chainOf(e.source);
    const t = chainOf(e.target);
    const as = up(s);
    const at = new Set(up(t));
    const lca = as.find((x) => at.has(x)) ?? view.root;
    box.get(lca).edges.push({ id: e.id, sources: [s], targets: [t], count: e.count, real: e.real });
  }
  if (hints) {
    // ELK reads x/y relative to the parent; hints are absolute.
    const abs = new Map();
    const walk = (/** @type {any} */ n, /** @type {string | null} */ p) => {
      for (const c of n.children ?? []) {
        const h = hints.get(c.id);
        const ph = p ? hints.get(p) : { x: 0, y: 0 };
        if (h && ph) { c.x = h.x - ph.x; c.y = h.y - ph.y; }
        abs.set(c.id, h);
        walk(c, c.id);
      }
    };
    walk(root, null);
  }
  return root;
}

/** Absolute positions of every node in a laid-out graph. @param {any} g */
export function positions(g) {
  /** @type {Map<string, {x: number, y: number, w: number, h: number, depth: number}>} */
  const out = new Map();
  const walk = (/** @type {any} */ n, /** @type {number} */ ox, /** @type {number} */ oy, /** @type {number} */ depth) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      out.set(c.id, { x, y, w: c.width, h: c.height, depth });
      walk(c, x, y, depth + 1);
    }
  };
  walk(g, 0, 0, 0);
  return out;
}

/** Every edge with its sections (coordinates are absolute: edgeCoords ROOT). @param {any} g */
export function allEdges(g) {
  const out = [];
  const walk = (/** @type {any} */ n) => {
    for (const e of n.edges ?? []) out.push(e);
    for (const c of n.children ?? []) walk(c);
  };
  walk(g);
  return out;
}

export function countNodes(/** @type {any} */ g) {
  let n = 0;
  const walk = (/** @type {any} */ x) => { for (const c of x.children ?? []) { n++; walk(c); } };
  walk(g);
  return n;
}

/**
 * How far the nodes present in both layouts moved.
 * @param {Map<string, {x: number, y: number}>} a @param {Map<string, {x: number, y: number}>} b
 * @param {(id: string) => boolean} [only]
 */
export function displacement(a, b, only = () => true) {
  const d = [];
  const both = [];
  for (const [id, p] of a) {
    const q = b.get(id);
    if (q && only(id)) { d.push(Math.hypot(q.x - p.x, q.y - p.y)); both.push([p, q]); }
  }
  // Order kept: of all pairs, the share whose left/right and above/below relation (by
  // centre, 10 px tolerance) is the same before and after.
  const rel = (/** @type {number} */ u, /** @type {number} */ v) => (Math.abs(u - v) < 10 ? 0 : Math.sign(u - v));
  const cx = (/** @type {any} */ n) => n.x + (n.w ?? 0) / 2;
  const cy = (/** @type {any} */ n) => n.y + (n.h ?? 0) / 2;
  let pairs = 0;
  let kept = 0;
  for (let i = 0; i < both.length; i++) for (let j = i + 1; j < both.length; j++) {
    const [p1, q1] = both[i];
    const [p2, q2] = both[j];
    pairs++;
    if (rel(cx(p1), cx(p2)) === rel(cx(q1), cx(q2)) && rel(cy(p1), cy(p2)) === rel(cy(q1), cy(q2))) kept++;
  }
  d.sort((x, y) => x - y);
  const q = (/** @type {number} */ f) => d.length ? Math.round(d[Math.min(d.length - 1, Math.floor(f * d.length))]) : 0;
  return {
    nodes: d.length,
    unmoved: d.filter((x) => x < 1).length,
    movedOver50: d.filter((x) => x > 50).length,
    orderKept: pairs ? Math.round((kept / pairs) * 1000) / 10 : 100,
    median: q(0.5),
    p90: q(0.9),
    max: Math.round(d.at(-1) ?? 0),
  };
}
