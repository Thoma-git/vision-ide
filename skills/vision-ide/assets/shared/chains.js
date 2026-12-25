// @ts-check
/**
 * Chains as one block (G4b): a run of leaves that must happen strictly one after another
 * is drawn as one block that opens on click.
 *
 * Each step has the same parent and depends on the one before, with no other line or stub
 * out of the earlier one or into the later one. So only the first can have anything coming
 * in and only the last anything going out, and folding a chain hides no line but its own.
 */

/** @typedef {import('./lift.js').View} View */
/** @typedef {import('./lift.js').Line} Line */

/** Folding fewer steps saves no room. */
export const MIN_CHAIN = 3;

/**
 * The view with its chains folded: each becomes a node `chain:<first step>` whose `chain`
 * lists the steps, in the place of its first step. `unfolded` names the ones left open.
 * @param {View} view
 * @param {{ open?: Iterable<string>, min?: number }} [options]  `open`: chain ids to leave unfolded
 * @returns {View}
 */
export function foldChains(view, { open = [], min = MIN_CHAIN } = {}) {
  const keepOpen = new Set(open);
  const nodes = new Map(view.nodes.map((n) => [n.id, n]));
  /** @type {Map<string, (Line | null)[]>} */
  const outOf = new Map();
  /** @type {Map<string, (Line | null)[]>} */
  const into = new Map();
  /** @param {Map<string, (Line | null)[]>} map @param {string} id @param {Line | null} line  null for a stub */
  const add = (map, id, line) => map.set(id, [...(map.get(id) ?? []), line]);
  for (const l of view.lines) {
    add(outOf, l.source, l);
    add(into, l.target, l);
  }
  for (const s of view.stubs) add(s.direction === 'out' ? outOf : into, s.node, null);

  /** The step after `id` in its chain, if any. @param {string} id @returns {string | undefined} */
  const next = (id) => {
    const out = outOf.get(id) ?? [];
    const line = out[0];
    if (out.length !== 1 || !line || !line.kinds.includes('depends-on') || into.get(line.target)?.length !== 1) return undefined;
    const [a, b] = [nodes.get(id), nodes.get(line.target)];
    return a?.leaf && b?.leaf && a.parent === b.parent ? b.id : undefined;
  };

  const followers = new Set(view.nodes.map((n) => next(n.id)).filter((id) => id !== undefined));
  /** @type {Map<string, string>} */
  const blockOf = new Map(); // step → chain id
  /** @type {Map<string, string[]>} */
  const chains = new Map(); // first step → steps
  /** @type {Map<string, string[]>} */
  const unfolded = new Map();
  for (const n of view.nodes) {
    if (followers.has(n.id)) continue;
    const steps = [n.id];
    for (let s = next(n.id); s !== undefined; s = next(s)) steps.push(s);
    const id = `chain:${n.id}`;
    if (steps.length < min) continue;
    if (keepOpen.has(id)) {
      unfolded.set(id, steps);
      continue;
    }
    chains.set(n.id, steps);
    for (const s of steps) blockOf.set(s, id);
  }

  const at = (/** @type {string} */ id) => blockOf.get(id) ?? id;
  return {
    ...view,
    unfolded,
    nodes: view.nodes.flatMap((n) => {
      const chain = chains.get(n.id);
      if (chain) return [{ id: at(n.id), parent: n.parent, leaf: true, expanded: false, chain }];
      return blockOf.has(n.id) ? [] : [n];
    }),
    lines: view.lines.map((l) => ({ ...l, source: at(l.source), target: at(l.target) })).filter((l) => l.source !== l.target),
    stubs: view.stubs.map((s) => ({ ...s, node: at(s.node) })),
  };
}
