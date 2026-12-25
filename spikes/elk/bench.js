// Throwaway spike code (S2.1): the measurements, run in the page. ?mode=boot|cold|warm|stability|show
import { generate } from './model.js';
import { makeView } from './view.js';
import { toElk, positions, displacement, countNodes, VARIANTS } from './elkgraph.js';
import { svg } from './render.js';

const q = new URLSearchParams(location.search);
// @ts-ignore: global from elk-api.js
const newElk = () => new ELK({ workerUrl: '/vendor/elk-worker.min.js' });
const model = generate();
const containers = model.nodes.filter((n) => model.nodes.some((m) => m.parent === n.id)).map((n) => n.id);

/** @param {any} m */
const viewOf = (name, m = model) => {
  const all = m.nodes.filter((n) => m.nodes.some((x) => x.parent === n.id)).map((n) => n.id);
  switch (name) {
    case 'top': return makeView(m);
    case 'area': return makeView(m, { root: 'a3' });
    case 'feature': return makeView(m, { root: 'a3.f2' });
    case 'expand1': return makeView(m, { expanded: ['a3'] });
    case 'expand2': return makeView(m, { expanded: ['a3', 'a3.f2'] });
    case 'area-all': return makeView(m, { root: 'a3', expanded: all });
    case 'all': return makeView(m, { expanded: all });
    case 'allChains': return makeView(m, { expanded: all, chains: true });
    default: throw new Error(`no view ${name}`);
  }
};
const median = (/** @type {number[]} */ xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const ms = (/** @type {number} */ t) => Math.round((performance.now() - t) * 10) / 10;

async function boot() {
  const t = performance.now();
  await newElk().layout({ id: 'r', children: [{ id: 'n', width: 10, height: 10 }], edges: [] });
  return { bootMs: ms(t) };
}

async function cold() {
  const name = q.get('view') ?? 'all';
  const g = toElk(viewOf(name));
  const t = performance.now();
  await newElk().layout(g);
  return { view: name, nodes: countNodes(g), coldMs: ms(t) };
}

async function warm() {
  const elk = newElk();
  for (let i = 0; i < 3; i++) await elk.layout(toElk(viewOf('all')));
  const out = {};
  for (const name of ['top', 'area', 'feature', 'expand1', 'expand2', 'area-all', 'all', 'allChains']) {
    const t0 = performance.now();
    const v = viewOf(name);
    const g = toElk(v);
    const buildMs = ms(t0);
    const times = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      await elk.layout(toElk(v));
      times.push(ms(t));
    }
    out[name] = { nodes: countNodes(g), edges: v.edges.length, chains: v.blocks.length, buildMs, medianMs: median(times), maxMs: Math.max(...times) };
  }
  // One level at a time: every drill-in view, each a flat graph.
  const perLevel = [];
  for (const root of [null, ...containers]) {
    const v = makeView(model, { root });
    const t = performance.now();
    await elk.layout(toElk(v));
    perLevel.push({ root, nodes: v.visible.size, ms: ms(t) });
  }
  out.perLevel = {
    views: perLevel.length,
    totalMs: Math.round(perLevel.reduce((s, x) => s + x.ms, 0)),
    medianMs: median(perLevel.map((x) => x.ms)),
    maxMs: Math.max(...perLevel.map((x) => x.ms)),
    maxNodes: Math.max(...perLevel.map((x) => x.nodes)),
  };
  return out;
}

/** A copy of the model with one more task. */
function withTask(/** @type {string} */ group, /** @type {string} */ from) {
  const m = structuredClone(model);
  const id = `${group}.t9`;
  m.nodes.push({ id, parent: group, title: `Task ${group.slice(1).replace(/\.[fg]/g, '.')}.9`, level: 4 });
  m.edges.push({ from, to: id, kind: 'depends-on' });
  return m;
}

async function stability() {
  const elk = newElk();
  const ops = {
    // a task appended to a group, after the group's last task
    addTask: () => ({ before: viewOf('all'), after: viewOf('all', withTask('a3.f2.g2', model.nodes.filter((n) => n.parent === 'a3.f2.g2').at(-1)?.id ?? '')) }),
    // a task whose prerequisite sits in another area
    addCrossTask: () => ({ before: viewOf('all'), after: viewOf('all', withTask('a5.f1.g1', 'a2.f3.g1.t1')) }),
    // expand one area in place, then one of its features
    expandArea: () => ({ before: viewOf('top'), after: viewOf('expand1') }),
    expandFeature: () => ({ before: viewOf('expand1'), after: viewOf('expand2') }),
  };
  const out = {};
  for (const variant of /** @type {(keyof VARIANTS)[]} */ (Object.keys(VARIANTS))) {
    out[variant] = {};
    for (const [op, make] of Object.entries(ops)) {
      try {
        const { before, after } = make();
        const a = positions(await elk.layout(toElk(before, { variant })));
        let hints;
        if (variant !== 'default' && variant !== 'modelOrder') {
          hints = new Map(a);
          // the new task starts just right of its prerequisite
          for (const e of after.edges) if (!a.has(e.target) && a.has(e.source)) {
            const p = /** @type {any} */ (a.get(e.source));
            hints.set(e.target, { ...p, x: p.x + 190 });
          }
        }
        const t = performance.now();
        const b = positions(await elk.layout(toElk(after, { variant, hints })));
        out[variant][op] = { ...displacement(a, b, (id) => !op.startsWith('expand') || !id.includes('.') || before.visible.has(id)), ms: ms(t) };
      } catch (e) {
        out[variant][op] = { error: String(e?.message ?? e).slice(0, 200) };
      }
    }
  }
  return out;
}

/** One big flat level: an area with 40 features, drilled into; one feature is added. */
async function flat() {
  const elk = newElk();
  const big = generate({ seed: 11, areas: 2, features: 40, groups: 2, tasks: [2, 3] });
  const plus = structuredClone(big);
  plus.nodes.push({ id: 'a1.f41', parent: 'a1', title: 'Feature 1.41', level: 2 }, { id: 'a1.f41.g1', parent: 'a1.f41', title: 'Group 1.41.1', level: 3 }, { id: 'a1.f41.g1.t1', parent: 'a1.f41.g1', title: 'Task 1.41.1.1', level: 4 });
  plus.edges.push({ from: 'a1.f20.g2.t1', to: 'a1.f41.g1.t1', kind: 'depends-on' });
  const before = makeView(big, { root: 'a1' });
  const after = makeView(plus, { root: 'a1' });
  const out = { nodes: before.visible.size, edges: before.edges.length };
  for (const variant of /** @type {(keyof VARIANTS)[]} */ (Object.keys(VARIANTS))) {
    try {
      const a = positions(await elk.layout(toElk(before, { variant })));
      let hints;
      if (variant === 'interactive' || variant === 'semiInteractive') {
        hints = new Map(a);
        const p = /** @type {any} */ (a.get('a1.f20'));
        hints.set('a1.f41', { ...p, x: p.x + 210 });
      }
      const t = performance.now();
      const b = positions(await elk.layout(toElk(after, { variant, hints })));
      out[variant] = { ...displacement(a, b), ms: ms(t) };
    } catch (e) {
      out[variant] = { error: String(e?.message ?? e).slice(0, 160) };
    }
  }
  return out;
}

async function show() {
  const name = q.get('view') ?? 'top';
  const variant = /** @type {keyof VARIANTS} */ (q.get('variant') ?? 'default');
  const v = viewOf(name);
  const r = await newElk().layout(toElk(v, { variant }));
  document.body.innerHTML = svg(r, { title: q.get('title') ?? name });
  const s = document.querySelector('svg');
  return { width: Number(s?.getAttribute('width')), height: Number(s?.getAttribute('height')) };
}

// @ts-ignore
window.__ready = ({ boot, cold, warm, stability, flat, show })[q.get('mode') ?? 'warm']().catch((e) => ({ error: String(e?.stack ?? e) }));
