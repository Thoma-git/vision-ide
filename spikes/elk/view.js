// Throwaway spike code (S2.1): what one view shows. Edge lifting (VISION §6.2) and
// chains of strictly sequential leaves (G4b), rough prototypes of shared/lift.js and
// shared/chains.js. Never shipped.

import { index } from './model.js';

/**
 * A view: `root` is the node drilled into (null = the whole graph); `expanded` are the
 * nodes opened in place. Visible: the children of root, and the children of every
 * visible expanded node.
 * @param {{nodes: any[], edges: {from: string, to: string, kind: string}[]}} model
 * @param {{root?: string | null, expanded?: Iterable<string>, chains?: boolean, minChain?: number}} opts
 */
export function makeView(model, { root = null, expanded = [], chains = false, minChain = 3 } = {}) {
  const ix = index(model);
  const open = new Set(expanded);
  /** @type {Set<string>} */
  const visible = new Set();
  const walk = (/** @type {string | null} */ p) => {
    for (const c of ix.children.get(p) ?? []) {
      visible.add(c);
      if (open.has(c)) walk(c);
    }
  };
  walk(root);
  const within = (/** @type {string} */ id) => {
    for (let p = ix.parent.get(id); p !== undefined; p = ix.parent.get(p)) {
      if (p === root) return true;
      if (p === null) return root === null;
    }
    return false;
  };
  const nearest = (/** @type {string} */ id) => {
    let x = id;
    while (x != null && !visible.has(x)) x = ix.parent.get(x) ?? null;
    return x;
  };
  const isAncestor = (/** @type {string} */ a, /** @type {string} */ b) => {
    for (let p = ix.parent.get(b); p != null; p = ix.parent.get(p)) if (p === a) return true;
    return false;
  };
  // Lifting: each edge goes to the nearest visible ancestors; duplicates merge into one
  // edge with a count and kinds; an edge inside one visible node, or between a node and
  // its own ancestor, is not drawn.
  /** @type {Map<string, {id: string, source: string, target: string, count: number, kinds: string[], real: boolean}>} */
  const merged = new Map();
  let hidden = 0;
  for (const e of model.edges) {
    if (!within(e.from) || !within(e.to)) continue; // drill-in: edges leaving the view become stubs (not drawn here)
    const s = nearest(e.from);
    const t = nearest(e.to);
    if (!s || !t || s === t || isAncestor(s, t) || isAncestor(t, s)) { hidden++; continue; }
    const key = `${s}>${t}`;
    const m = merged.get(key) ?? { id: `e:${key}`, source: s, target: t, count: 0, kinds: [], real: false };
    m.count++;
    if (!m.kinds.includes(e.kind)) m.kinds.push(e.kind);
    if (s === e.from && t === e.to) m.real = true;
    merged.set(key, m);
  }
  let edges = [...merged.values()];
  const reversedPairs = edges.filter((e) => merged.has(`${e.target}>${e.source}`)).length / 2;
  const isLeaf = (/** @type {string} */ id) => (ix.children.get(id) ?? []).length === 0;
  const vparent = (/** @type {string} */ id) => ix.parent.get(id) ?? null;
  /** @type {{id: string, parent: string | null, members: string[]}[]} */
  let blocks = [];
  if (chains) ({ blocks, edges } = collapseChains([...visible], edges, isLeaf, vparent, minChain));
  return { root, visible, expanded: open, edges, blocks, hidden, reversedPairs, ix };
}

/**
 * A chain: leaves n1 → … → nk (k ≥ minChain) with the same parent, where each step is
 * the only edge out of the one before and the only edge into the one after. Its first
 * node may have other edges in, its last other edges out. It becomes one block.
 * @param {string[]} nodes
 * @param {{id: string, source: string, target: string, count: number, kinds: string[], real: boolean}[]} edges
 * @param {(id: string) => boolean} isLeaf
 * @param {(id: string) => string | null} parentOf
 * @param {number} minChain
 */
export function collapseChains(nodes, edges, isLeaf, parentOf, minChain) {
  const out = new Map(nodes.map((n) => [n, /** @type {string[]} */ ([])]));
  const inn = new Map(nodes.map((n) => [n, /** @type {string[]} */ ([])]));
  for (const e of edges) { out.get(e.source)?.push(e.target); inn.get(e.target)?.push(e.source); }
  const continues = (/** @type {string} */ a, /** @type {string} */ b) =>
    isLeaf(a) && isLeaf(b) && parentOf(a) === parentOf(b) && out.get(a)?.length === 1 && out.get(a)?.[0] === b && inn.get(b)?.length === 1;
  const blocks = [];
  const member = new Map();
  for (const n of nodes) {
    if (!isLeaf(n)) continue;
    const pred = inn.get(n)?.length === 1 ? inn.get(n)?.[0] : undefined;
    if (pred && continues(pred, n)) continue; // not the start of a chain
    const run = [n];
    let cur = n;
    while (out.get(cur)?.length === 1) {
      const nxt = /** @type {string} */ (out.get(cur)?.[0]);
      if (!continues(cur, nxt)) break;
      run.push(nxt);
      cur = nxt;
    }
    if (run.length >= minChain) {
      const id = `chain:${run[0]}`;
      blocks.push({ id, parent: parentOf(n), members: run });
      for (const m of run) member.set(m, id);
    }
  }
  /** @type {Map<string, any>} */
  const merged = new Map();
  for (const e of edges) {
    const s = member.get(e.source) ?? e.source;
    const t = member.get(e.target) ?? e.target;
    if (s === t) continue;
    const key = `${s}>${t}`;
    const m = merged.get(key) ?? { id: `e:${key}`, source: s, target: t, count: 0, kinds: [], real: e.real };
    m.count += e.count;
    for (const k of e.kinds) if (!m.kinds.includes(k)) m.kinds.push(k);
    merged.set(key, m);
  }
  return { blocks, edges: [...merged.values()] };
}
