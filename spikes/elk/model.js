// Throwaway spike code (S2.1): a generated work graph of about 300 nodes in 4 levels.
// Runs in the browser and in Node. Never shipped.

/** @param {number} seed */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Areas (level 1) → features (2) → groups (3) → tasks (4, the leaves).
 * Edges run from a prerequisite to the work that depends on it, always from an earlier
 * node to a later one in pre-order, so the graph is acyclic. Most edges are between
 * tasks: sequences inside a group (these make chains), group to group, feature to
 * feature and area to area (crossing levels). A few connect features or areas directly.
 */
export function generate({ seed = 7, areas = 6, features = 4, groups = 3, tasks = [2, 4] } = {}) {
  const r = rng(seed);
  const pick = (/** @type {any[]} */ xs) => xs[Math.floor(r() * xs.length)];
  /** @type {{id: string, parent: string | null, title: string, level: number}[]} */
  const nodes = [];
  /** @type {{from: string, to: string, kind: string}[]} */
  const edges = [];
  const leavesOf = new Map(); // container id -> leaf ids in order
  const add = (id, parent, title, level) => nodes.push({ id, parent, title, level });
  const featureIds = [];
  for (let a = 1; a <= areas; a++) {
    const A = `a${a}`;
    add(A, null, `Area ${a}`, 1);
    const areaLeaves = [];
    for (let f = 1; f <= features; f++) {
      const F = `${A}.f${f}`;
      add(F, A, `Feature ${a}.${f}`, 2);
      featureIds.push(F);
      const featureLeaves = [];
      const groupLeaves = [];
      for (let g = 1; g <= groups; g++) {
        const G = `${F}.g${g}`;
        add(G, F, `Group ${a}.${f}.${g}`, 3);
        const n = tasks[0] + Math.floor(r() * (tasks[1] - tasks[0] + 1));
        const ls = [];
        for (let t = 1; t <= n; t++) {
          const T = `${G}.t${t}`;
          add(T, G, `Task ${a}.${f}.${g}.${t}`, 4);
          ls.push(T);
        }
        // Sequences inside a group: most steps follow the one before.
        for (let i = 0; i + 1 < ls.length; i++) if (r() < 0.75) edges.push({ from: ls[i], to: ls[i + 1], kind: 'depends-on' });
        groupLeaves.push(ls);
        featureLeaves.push(...ls);
        leavesOf.set(G, ls);
      }
      // Group to group inside a feature.
      for (let g = 0; g + 1 < groupLeaves.length; g++) {
        if (r() < 0.6) edges.push({ from: groupLeaves[g].at(-1), to: groupLeaves[g + 1][0], kind: 'depends-on' });
        if (r() < 0.3) edges.push({ from: pick(groupLeaves[g]), to: pick(groupLeaves[g + 1]), kind: 'depends-on' });
      }
      leavesOf.set(F, featureLeaves);
      areaLeaves.push(featureLeaves);
    }
    // Feature to feature inside an area.
    for (let f = 0; f + 1 < areaLeaves.length; f++) {
      if (r() < 0.8) edges.push({ from: pick(areaLeaves[f]), to: pick(areaLeaves[f + 1]), kind: 'depends-on' });
    }
    leavesOf.set(A, areaLeaves.flat());
  }
  // Area to area, task level: these cross every level.
  for (let i = 0; i < areas * 2; i++) {
    const a = 1 + Math.floor(r() * (areas - 1));
    const b = a + 1 + Math.floor(r() * (areas - a));
    edges.push({ from: pick(leavesOf.get(`a${a}`)), to: pick(leavesOf.get(`a${b}`)), kind: i % 3 ? 'depends-on' : 'touches' });
  }
  // A few edges declared directly between features and between areas.
  for (let i = 0; i < 5; i++) {
    const x = Math.floor(r() * (featureIds.length - 1));
    const y = x + 1 + Math.floor(r() * (featureIds.length - x - 1));
    if (featureIds[x].split('.')[0] !== featureIds[y].split('.')[0]) edges.push({ from: featureIds[x], to: featureIds[y], kind: 'depends-on' });
  }
  edges.push({ from: 'a1', to: 'a2', kind: 'depends-on' }, { from: 'a2', to: 'a4', kind: 'depends-on' });
  const seen = new Set();
  return {
    nodes,
    edges: edges.filter((e) => e.from !== e.to && !seen.has(`${e.from}>${e.to}`) && seen.add(`${e.from}>${e.to}`)),
  };
}

/** @param {{nodes: {id: string, parent: string | null}[]}} model */
export function index(model) {
  const parent = new Map(model.nodes.map((n) => [n.id, n.parent]));
  const children = new Map([[null, []]]);
  for (const n of model.nodes) {
    if (!children.has(n.id)) children.set(n.id, []);
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent).push(n.id);
  }
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  return { parent, children, byId };
}
