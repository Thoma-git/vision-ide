// @ts-check
// T1.2: a lifted view through the vendored elkjs and back to positions (design §10), in
// Node: nesting, borders, counts as labels, and stability when a view changes (S2.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { HEADER, readLayout, toElk } from '../skills/vision-ide/assets/ui/graph/elk-graph.js';
import { liftView } from '../skills/vision-ide/assets/shared/lift.js';
import { makeModel } from '../skills/vision-ide/assets/shared/graph.js';

/** @typedef {import('../skills/vision-ide/assets/shared/graph.js').GraphNode} GraphNode */
/** @typedef {import('../skills/vision-ide/assets/ui/graph/elk-graph.js').Box} Box */

const require = createRequire(import.meta.url);
const ELK = require('../skills/vision-ide/assets/vendor/elkjs/elk-api.js').default;
const { Worker } = require('../skills/vision-ide/assets/vendor/elkjs/elk-worker.min.js');
const elk = new ELK({ workerUrl: 'in-process', workerFactory: (/** @type {string} */ url) => new /** @type {any} */ (Worker)(url) });

/** @param {Record<string, string[]>} spec path → the ids it depends on */
function model(spec) {
  /** @type {Map<string, GraphNode>} */
  const nodes = new Map();
  for (const [path, deps] of Object.entries(spec)) {
    const [id, parent = null] = path.split('/').reverse();
    nodes.set(id, { id, graph: 'work', parent, children: [], data: { edges: deps.map((to) => ({ to, kind: 'depends-on' })) } });
    if (parent) nodes.get(parent)?.children.push(id);
  }
  return makeModel(nodes.values());
}

/**
 * @param {ReturnType<typeof model>} m
 * @param {{ root?: string | null, expanded?: string[], direction?: 'RIGHT' | 'DOWN', widthOf?: (id: string) => number }} [options]
 */
async function layout(m, { direction = 'RIGHT', widthOf = () => 140, ...options } = {}) {
  const view = liftView(m, { graph: 'work', ...options });
  return readLayout(await elk.layout(toElk(view, { direction, widthOf })), view);
}

/** @param {Map<string, Box>} nodes @param {string} id @returns {Box} */
const box = (nodes, id) => nodes.get(id) ?? assert.fail(`no box for ${id}`);
/** @param {Box} outer @param {Box} inner */
const holds = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y + HEADER
  && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

const PLAN = { design: [], 'design/wires': [], 'design/sheet': ['wires'], auth: ['design'], 'auth/db': ['sheet'], 'auth/login': ['db', 'wires'], docs: [] };

test('work flows left to right (or down); an open node holds its parts below its header, and lines meet the boxes', async () => {
  for (const direction of /** @type {const} */ (['RIGHT', 'DOWN'])) {
    const { nodes, routes, width, height } = await layout(model(PLAN), { expanded: ['design', 'auth'], direction, widthOf: (id) => (id === 'auth' ? 420 : 140) });
    const [design, auth] = [box(nodes, 'design'), box(nodes, 'auth')];
    if (direction === 'RIGHT') assert.ok(design.x + design.width < auth.x);
    else assert.ok(design.y + design.height < auth.y);
    for (const [outer, id] of /** @type {const} */ ([[design, 'wires'], [design, 'sheet'], [auth, 'db'], [auth, 'login']])) assert.ok(holds(outer, box(nodes, id)), `${direction}: ${id}`);
    assert.ok(auth.width >= 420, `${direction}: an open node is as wide as its header needs, got ${auth.width}`);

    assert.ok(routes.length >= 4);
    for (const { line, points } of routes) {
      if (!('source' in line)) continue;
      for (const [id, p] of /** @type {const} */ ([[line.source, points[0]], [line.target, points.at(-1)]])) {
        const b = box(nodes, id);
        assert.ok(p && p.x >= b.x - 1 && p.x <= b.x + b.width + 1 && p.y >= b.y - 1 && p.y <= b.y + b.height + 1, `${direction}: the line touches ${id}`);
      }
      for (const p of points) assert.ok(p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height);
    }
  }
});

test('a line that stands for several edges has its count as a label with a place of its own', async () => {
  const { nodes, routes } = await layout(model({ a: [], 'a/x': [], 'a/y': [], b: [], 'b/z': ['x', 'y'] }));
  assert.equal(routes.length, 1);
  const { label } = routes[0];
  assert.equal(label?.text, '×2');
  assert.ok(label && label.x > box(nodes, 'a').x + 140 && label.x + label.width < box(nodes, 'b').x, 'between the two boxes');
});

test('stubs sit on the border: what comes first at the start, what follows at the end; the root\'s own are left out', async () => {
  const m = model({ ...PLAN, ship: ['login'], sell: ['login'] });
  const { nodes, border, routes } = await layout(m, { root: 'auth' });
  assert.deepEqual([...nodes.keys()], ['db', 'login']);
  assert.deepEqual(border.map((b) => [b.direction, b.other]), [['in', 'design'], ['out', 'ship'], ['out', 'sell']], 'one node for the two edges from design');
  const [first, ...last] = border;
  for (const n of nodes.values()) {
    assert.ok(first.x + first.width < n.x);
    for (const b of last) assert.ok(n.x + n.width < b.x);
  }
  assert.equal(routes.filter((r) => r.stub).length, 4);
});

test('the order holds when a node is added and when one opens', async () => {
  /** @type {Record<string, string[]>} */
  const spec = { start: [] };
  for (let i = 0; i < 12; i++) spec[`f${i}`] = ['start'];
  spec['f5/part'] = [];
  /** @param {Map<string, Box>} nodes */
  const order = (nodes) => [...nodes].filter(([id]) => /^f\d+$/.test(id) && id !== 'f12').sort((a, b) => a[1].y - b[1].y).map(([id]) => id);
  const before = order((await layout(model(spec))).nodes);
  assert.deepEqual(before, Array.from({ length: 12 }, (_, i) => `f${i}`), 'the stored order');
  assert.deepEqual(order((await layout(model({ ...spec, f12: ['start'] }))).nodes), before);
  assert.deepEqual(order((await layout(model(spec), { expanded: ['f5'] })).nodes), before);
});
