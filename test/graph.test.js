// @ts-check
// T1.1: the shared graph logic (design §4.5, §10; G4): roll-up, the ready frontier, the
// critical path, edge lifting and chains, and `vi next`, which prints them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { foldChains } from '../skills/vision-ide/assets/shared/chains.js';
import { criticalEdges, criticalPath, obstacles, unfinishedLeaves } from '../skills/vision-ide/assets/shared/frontier.js';
import { makeModel } from '../skills/vision-ide/assets/shared/graph.js';
import { holdsAny, linkedNodes } from '../skills/vision-ide/assets/shared/links.js';
import { AMBITION, AUDIENCE, DATA_SENSITIVITY, LIFESPAN } from '../skills/vision-ide/scripts/lib/schema.js';
import { inboxOrder } from '../skills/vision-ide/assets/shared/inbox.js';
import { CHOICES, startMessage } from '../skills/vision-ide/assets/shared/profile.js';
import { liftView } from '../skills/vision-ide/assets/shared/lift.js';
import { blockers, displayStatus, isFinished, statusCounts } from '../skills/vision-ide/assets/shared/rollup.js';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { buildState } from '../skills/vision-ide/scripts/lib/server/app.js';
import { makeVisionDir, nodeMd } from './helpers.js';
import { baseModel, data, SHEET, toFiles } from './model.js';

/** The leaves nothing keeps from starting. @param {import('../skills/vision-ide/assets/shared/graph.js').Model} m */
const readyFrontier = (m) => unfinishedLeaves(m).filter((id) => obstacles(m, id).length === 0);
import { cli } from './server-helpers.js';

const PROTOTYPE = fileURLToPath(new URL('../evals/fixtures/prototype-with-model', import.meta.url));

/** @typedef {import('../skills/vision-ide/assets/shared/graph.js').GraphNode} GraphNode */

/**
 * A model from `path: status` pairs; a path's folders are its parents. Leaves get what
 * `ready` needs.
 * @param {Record<string, string | [string, Record<string, unknown> & { deps?: string[] }]>} spec
 * @param {{ graph?: 'system' | 'work', questions?: string[], running?: Record<string, 'in-progress' | 'review'> }} [more] questions: nodes with an open blocking question
 */
function model(spec, { graph = 'work', questions = [], running = {} } = {}) {
  /** @type {Map<string, GraphNode>} */
  const nodes = new Map();
  for (const [path, value] of Object.entries(spec)) {
    const [status, { deps = [], ...data }] = typeof value === 'string' ? [value, {}] : value;
    const [id, parent = null] = path.split('/').reverse();
    const edges = [...deps.map((to) => ({ to, kind: 'depends-on' })), .../** @type {any[]} */ (data.edges ?? [])];
    nodes.set(id, { id, graph, parent, children: [], data: { type: 'task', touches: ['app'], done_when: ['works'], ...data, status, edges } });
    if (parent) nodes.get(parent)?.children.push(id);
  }
  return makeModel(nodes.values(), questions.map((node) => ({ id: `q-${node}`, kind: 'question', data: { node, status: 'open', blocking: true } })), running);
}

// ---- roll-up ----------------------------------------------------------------------------

test('roll-up: the precedence of design §4.5', () => {
  /** @param {string[]} children @param {Record<string, 'in-progress' | 'review'>} [running] */
  const parent = (children, running) => displayStatus(model({ p: 'sketched', ...Object.fromEntries(children.map((s, i) => [`p/c${i}`, s])) }, { running }), 'p');
  assert.equal(parent(['done', 'dropped', 'out-of-scope']), 'done');
  assert.equal(parent(['dropped', 'out-of-scope']), 'dropped');
  assert.equal(parent(['out-of-scope']), 'out-of-scope');
  assert.equal(parent(['done', 'ready', 'specified']), 'specified', 'the lowest unfinished one');
  assert.equal(parent(['ready', 'fog', 'done']), 'fog');
  assert.equal(parent(['fog', 'ready'], { c1: 'review' }), 'in-progress');

  const blocked = { p: 'ready', 'p/a': 'ready', 'p/b': /** @type {[string, any]} */ (['ready', { deps: ['a'] }]) };
  assert.equal(displayStatus(model(blocked), 'p'), 'ready', 'a can still move');
  const stuck = model({ x: 'ready', p: 'ready', 'p/a': ['fog', { deps: ['x'] }], 'p/b': ['ready', { deps: ['a'] }], 'p/c': 'done' });
  assert.equal(displayStatus(stuck, 'p'), 'blocked', 'nothing under it can move');
  assert.equal(displayStatus(model(blocked, { running: { a: 'in-progress' } }), 'p'), 'in-progress', 'in progress comes first');
  assert.deepEqual(statusCounts(model(blocked), 'p'), { ready: 1, blocked: 1 });
});

test("roll-up goes through every level, and a parent's own stored status doesn't count", () => {
  const m = model({ p: 'done', 'p/q': 'fog', 'p/q/a': 'done', 'p/q/b': 'ready', 'p/r': 'done' });
  assert.equal(displayStatus(m, 'q'), 'ready');
  assert.equal(displayStatus(m, 'p'), 'ready');
  assert.equal(isFinished(m, 'p'), false);
});

test('dropping a parent ends everything under it', () => {
  const m = model({ p: 'dropped', 'p/a': 'ready', x: ['ready', { deps: ['p'] }] });
  assert.equal(displayStatus(m, 'a'), 'dropped');
  assert.deepEqual(readyFrontier(m), ['x'], 'dropped work holds nothing up');
});

test('blockers: own and inherited dependencies and questions, until the target has rolled up', () => {
  const m = model({
    design: 'sketched', 'design/sheet': 'done', 'design/wires': 'ready',
    backend: ['sketched', { deps: ['design'] }], 'backend/api': 'ready', 'backend/old': 'done',
  }, { questions: ['backend', 'old'] });
  assert.deepEqual(blockers(m, 'api'), [{ kind: 'dependency', on: 'backend', node: 'design' }, { kind: 'question', on: 'backend', question: 'q-backend' }]);
  assert.equal(displayStatus(m, 'api'), 'blocked');
  assert.deepEqual(blockers(m, 'old'), [], 'a finished leaf waits for nothing');
});

// ---- the frontier and the critical path -----------------------------------------------------

test('the ready frontier: every condition of design §4.5 keeps a leaf out', () => {
  const m = model({
    ok: 'ready',
    decide: ['ready', { type: 'decide', touches: [] }],
    sketched: 'sketched',
    untouched: ['ready', { touches: [] }],
    unchecked: ['ready', { done_when: [] }],
    after: ['ready', { deps: ['ok'] }],
    informed: ['ready', { edges: [{ to: 'ok', kind: 'informs' }] }],
    foggy: 'fog', 'foggy/leaf': 'ready',
    asked: 'ready', taken: 'ready', finished: 'done',
  }, { questions: ['asked'], running: { taken: 'in-progress' } });
  assert.deepEqual(readyFrontier(m), ['ok', 'decide', 'informed']);
  assert.deepEqual(obstacles(m, 'sketched'), [{ kind: 'status', status: 'sketched' }]);
  assert.deepEqual(obstacles(m, 'untouched'), [{ kind: 'missing', field: 'touches' }]);
  assert.deepEqual(obstacles(m, 'unchecked'), [{ kind: 'missing', field: 'done_when' }]);
  assert.deepEqual(obstacles(m, 'after'), [{ kind: 'dependency', on: 'after', node: 'ok' }]);
  assert.deepEqual(obstacles(m, 'leaf'), [{ kind: 'fog', on: 'foggy' }]);
  assert.deepEqual(obstacles(m, 'asked'), [{ kind: 'question', on: 'asked', question: 'q-asked' }]);
  assert.deepEqual(obstacles(m, 'taken'), [{ kind: 'running' }]);
});

test('the critical path counts unfinished leaves, through inherited dependencies', () => {
  const m = model({
    setup: 'done',
    design: ['sketched', { deps: ['setup'] }], 'design/sheet': 'ready', 'design/wires': ['ready', { deps: ['sheet'] }],
    build: ['sketched', { deps: ['design'] }], 'build/api': 'sketched', 'build/ui': ['fog', { deps: ['api'] }],
    docs: 'ready', later: ['fog', { edges: [{ to: 'ui', kind: 'informs' }] }],
  });
  assert.deepEqual(criticalPath(m), ['sheet', 'wires', 'api', 'ui']);
  assert.deepEqual([...criticalEdges(m, criticalPath(m))].map((e) => `${e.from} > ${e.to}`), ['wires > sheet', 'build > design', 'ui > api'],
    'the edges behind it, a parent\'s included');
  assert.deepEqual(criticalPath(model({ a: 'done' })), []);
  assert.deepEqual(criticalPath(model({ a: 'ready', b: 'ready' })), ['a'], 'a tie goes to the first');
});

test('the critical path matches a brute-force search on random graphs, and a cycle does not hang it', () => {
  let seed = 7;
  const rand = (/** @type {number} */ n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 60; round++) {
    /** @type {Record<string, [string, { deps: string[] }]>} */
    const spec = {};
    for (let g = 0; g < 4; g++) {
      const pick = (/** @type {string[]} */ from) => from.filter(() => rand(4) === 0);
      const earlier = Object.keys(spec).map((p) => /** @type {string} */ (p.split('/').at(-1)));
      spec[`g${g}`] = ['sketched', { deps: pick(earlier) }];
      for (let i = 0; i < 3; i++) {
        spec[`g${g}/g${g}l${i}`] = [rand(4) === 0 ? 'done' : 'ready', { deps: pick([...earlier, ...[0, 1, 2].slice(0, i).map((j) => `g${g}l${j}`)]) }];
      }
    }
    const m = model(spec);
    const leaves = [...m.nodes.values()].filter((n) => n.parent && n.data.status !== 'done').map((n) => n.id);
    const under = (/** @type {string} */ id) => leaves.filter((l) => l === id || m.nodes.get(l)?.parent === id);
    const before = (/** @type {string} */ id) => [id, /** @type {string} */ (m.nodes.get(id)?.parent)].flatMap((x) => (m.edges.get(x) ?? []).flatMap((e) => under(e.to)));
    /** @param {string} id @returns {number} */
    const depth = (id) => 1 + Math.max(0, ...before(id).map(depth));
    const path = criticalPath(m);
    assert.equal(path.length, Math.max(0, ...leaves.map(depth)), `round ${round}`);
    path.slice(1).forEach((id, i) => assert.ok(before(id).includes(path[i]), `round ${round}: ${path[i]} comes before ${id}`));
  }
  assert.ok(criticalPath(model({ a: ['ready', { deps: ['b'] }], b: ['ready', { deps: ['a'] }] })).length > 0);
});

// ---- lifting ------------------------------------------------------------------------------

/** @param {import('../skills/vision-ide/assets/shared/lift.js').View} v */
const lines = (v) => v.lines.map((l) => `${l.source} > ${l.target} ${l.derived ? 'derived' : 'real'} ${l.kinds.join('+')} ${l.count}`);
/** @param {import('../skills/vision-ide/assets/shared/lift.js').View} v */
const stubs = (v) => v.stubs.map((s) => `${s.direction} ${s.node} ${s.other} ${s.kinds.join('+')} ${s.count}`);

const APP = () => model({
  web: 'sketched', 'web/form': ['sketched', { edges: [{ to: 'orders', kind: 'uses' }, { to: 'users', kind: 'uses' }] }],
  'web/list': ['sketched', { edges: [{ to: 'orders', kind: 'reads-writes' }, { to: 'form', kind: 'uses' }] }],
  api: 'sketched', 'api/orders': ['sketched', { edges: [{ to: 'db', kind: 'reads-writes' }] }], 'api/users': 'sketched',
  db: ['sketched', { edges: [{ to: 'api', kind: 'emits' }] }],
}, { graph: 'system' });

test('lifting: edges go to the nearest visible ancestors and merge, with their count and kinds', () => {
  const top = liftView(APP(), { graph: 'system' });
  assert.deepEqual(top.nodes.map((n) => n.id), ['web', 'api', 'db']);
  assert.deepEqual(lines(top), ['web > api derived uses+reads-writes 3', 'api > db derived reads-writes 1', 'db > api real emits 1']);
  assert.deepEqual(top.inside.get('web'), [{ from: 'list', to: 'form', kind: 'uses' }]);
  assert.deepEqual(top.lines[0].edges[0], { from: 'form', to: 'orders', kind: 'uses' }, 'the edges behind a line');

  const open = liftView(APP(), { graph: 'system', expanded: ['api', 'db'] });
  assert.deepEqual(open.nodes.map((n) => [n.id, n.parent, n.expanded]), [['web', null, false], ['api', null, true], ['orders', 'api', false], ['users', 'api', false], ['db', null, false]]);
  assert.deepEqual(lines(open), ['web > orders derived uses+reads-writes 2', 'web > users derived uses 1', 'orders > db real reads-writes 1', 'db > api real emits 1']);
});

test('lifting: a real edge replaces the ones it implies, whichever comes first', () => {
  for (const [first, second] of [['a', 'b'], ['b', 'a']]) {
    const real = { edges: [{ to: 'b', kind: 'uses' }] };
    const m = model({ [first]: ['sketched', first === 'a' ? real : {}], [second]: ['sketched', second === 'a' ? real : {}], 'a/x': ['sketched', { edges: [{ to: 'y', kind: 'emits' }] }], 'b/y': 'sketched' }, { graph: 'system' });
    const v = liftView(m, { graph: 'system' });
    assert.deepEqual(lines(v), ['a > b real uses 1']);
    assert.deepEqual(v.lines[0].implied, [{ from: 'x', to: 'y', kind: 'emits' }]);
  }
});

test('lifting: work flows from what comes first; stubs show what a drilled-in view leaves out', () => {
  const m = model({
    setup: 'done', 'setup/repo': 'done',
    auth: ['sketched', { deps: ['setup'] }],
    'auth/db': ['ready', { deps: ['repo'] }], 'auth/login': ['ready', { deps: ['db'] }], 'auth/spike': ['ready', { edges: [{ to: 'login', kind: 'informs' }, { to: 'auth', kind: 'informs' }] }],
    share: ['fog', { deps: ['login'] }],
  });
  assert.deepEqual(lines(liftView(m, { graph: 'work' })), ['setup > auth real depends-on 1', 'auth > share derived depends-on 1']);
  const v = liftView(m, { graph: 'work', root: 'auth' });
  assert.deepEqual(lines(v), ['db > login real depends-on 1', 'spike > login real informs 1']);
  assert.deepEqual(stubs(v), ['in auth setup depends-on 1', 'in db setup depends-on 1', 'out login share depends-on 1']);
  assert.deepEqual(v.inside.get('auth'), [{ from: 'spike', to: 'auth', kind: 'informs' }]);
});

test('a stub names the end outside at the level where the view branches off', () => {
  const m = model({ a: 'fog', 'a/b': 'fog', 'b/c': ['fog', { deps: ['e', 'z'] }], 'a/d': 'fog', 'd/e': 'fog', y: 'fog', 'y/z': 'fog' });
  assert.deepEqual(stubs(liftView(m, { graph: 'work', root: 'b' })), ['in c d depends-on 1', 'in c y depends-on 1']);
});

// ---- links between the graphs ---------------------------------------------------------------

test('linked nodes: what a work node and its parts touch, and the work on a system node and its parts', (t) => {
  const index = buildIndex(makeVisionDir(t, toFiles(baseModel())));
  const m = makeModel(index.nodes.values());
  assert.deepEqual(linkedNodes(m, 'auth-login'), ['backend-auth', 'backend-database']);
  assert.deepEqual(linkedNodes(m, 'design'), ['frontend']);
  assert.deepEqual(linkedNodes(m, 'backend'), ['auth-login'], 'through its parts');
  assert.deepEqual(linkedNodes(m, 'frontend'), ['design-sheet', 'wireframes']);
  assert.deepEqual([linkedNodes(m, 'threat-model'), linkedNodes(m, 'nope')], [[], []]);
  assert.equal(holdsAny(m, new Set(['backend-auth']), 'app'), true);
  assert.equal(holdsAny(m, new Set(['backend-auth']), 'frontend'), false);
});

test('the Inbox order: blocking, then the rest, then what waits for another answer; by importance and age', () => {
  /** @param {string} id @param {Record<string, unknown>} more */
  const q = (id, more) => ({ id, kind: 'question', data: { status: 'open', created: '2026-12-17T10:00:00Z', ...more } });
  const order = inboxOrder([
    q('skim', { importance: 'skim' }), q('old', { created: '2026-12-01T10:00:00Z' }), q('check', { importance: 'check' }), q('careful', { importance: 'decide-carefully' }),
    q('after', { deps: ['block'], blocking: true }), q('settled', { deps: ['gone'] }), q('block', { blocking: true }),
    q('answered', { status: 'answered' }), { id: 'd', kind: 'decision', data: { status: 'open' } },
  ]);
  const ids = Object.fromEntries((/** @type {const} */ (['blocking', 'open', 'later', 'unsure'])).map((k) => [k, order[k].map((x) => x.id)]));
  assert.deepEqual(ids, { blocking: ['block'], open: ['careful', 'old', 'check', 'settled', 'skim'], later: ['after'], unsure: [] });
  const setup = inboxOrder([q('u', { chapter: 'users' }), q('p', { chapter: 'parts' }), q('later', { chapter: 'users', deferred: true })], [{ id: 'users', title: 'Users', order: 2 }, { id: 'parts', title: 'Parts', order: 1 }]);
  assert.deepEqual(setup.setup.map((c) => [c.title, c.questions.map((x) => x.id)]), [['Parts', ['p']], ['Users', ['u']]]);
  assert.deepEqual(setup.unsure.map((x) => x.id), ['later']);
});

test('the start form offers what the profile allows, and says what is left open', () => {
  assert.deepEqual(Object.fromEntries(CHOICES.map((c) => [c.field, c.options.map(([v]) => v)])),
    { ambition: AMBITION, lifespan: LIFESPAN, audience: AUDIENCE, data_sensitivity: DATA_SENSITIVITY });
  assert.equal(startMessage(' A blog ', { ambition: 'product', lifespan: 'years', audience: 'public', data_sensitivity: 'none' }),
    'What I want to build: A blog\n\n- ambition: product\n- lifespan: years\n- audience: public\n- data_sensitivity: none');
});

// ---- chains -------------------------------------------------------------------------------

/** @param {string[]} deps @returns {[string, { deps: string[] }]} */
const after = (...deps) => ['ready', { deps }];
/** @param {import('../skills/vision-ide/assets/shared/lift.js').View} v */
const shown = (v) => v.nodes.map((n) => (n.chain ? `${n.id}[${n.chain.join(' ')}]` : n.id));

test('chains: a strict run folds into one block at its first step, and keeps the lines at its ends', () => {
  const v = liftView(model({ x: 'ready', y: 'ready', a: after('x', 'y'), b: after('a'), c: after('b'), p: after('c'), q: after('c') }), { graph: 'work' });
  const folded = foldChains(v);
  assert.deepEqual(shown(folded), ['x', 'y', 'chain:a[a b c]', 'p', 'q']);
  assert.deepEqual(lines(folded).map((l) => l.split(' real')[0]), ['x > chain:a', 'y > chain:a', 'chain:a > p', 'chain:a > q']);
  assert.deepEqual(shown(foldChains(v, { open: ['chain:a'] })), shown(v));
  assert.deepEqual(foldChains(v, { open: ['chain:a'] }).unfolded, new Map([['chain:a', ['a', 'b', 'c']]]), 'so it can be folded again');
  assert.deepEqual(foldChains(v, { min: 4 }), { ...v, unfolded: new Map() });
});

test('chains: anything joining or leaving mid-run ends it; parents and soft edges are no steps', () => {
  /** @param {Parameters<typeof model>[0]} spec @param {string | null} [root] @param {string[]} [expanded] */
  const fold = (spec, root = null, expanded = []) => shown(foldChains(liftView(model(spec), { graph: 'work', root, expanded })));
  assert.deepEqual(fold({ a: 'ready', b: after('a'), c: after('b'), side: after('b') }), ['a', 'b', 'c', 'side']);
  assert.deepEqual(fold({ a: 'ready', b: after('a'), c: after('b'), s: ['ready', { edges: [{ to: 'b', kind: 'informs' }] }] }), ['a', 'b', 'c', 's']);
  assert.deepEqual(fold({ a: 'ready', b: after('a'), 'b/in': 'ready', c: after('b') }), ['a', 'b', 'c'], 'a parent is not a step');
  assert.deepEqual(fold({ a: ['ready', { edges: [{ to: 'b', kind: 'informs' }] }], b: ['ready', { edges: [{ to: 'c', kind: 'informs' }] }], c: 'ready' }), ['a', 'b', 'c']);
  const drilled = { o: 'ready', p: 'fog', 'p/a': 'ready', 'p/b': after('a', 'o'), 'p/c': after('b'), 'p/d': after('c') };
  assert.deepEqual(fold(drilled, 'p'), ['a', 'chain:b[b c d]'], 'a stub into the middle ends a run');
  assert.deepEqual(fold({ p: 'fog', 'p/a': 'ready', 'p/b': after('a'), c: after('b') }, null, ['p']), ['p', 'a', 'b', 'c'], 'a run stays under one parent');
});

// ---- the CLI and the page -------------------------------------------------------------------

test('vi next on the prototype fixture: the user is next everywhere, the question that blocks, the critical path', () => {
  const r = cli('next', '--dir', PROTOTYPE);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, [
    'The agent can go on: none',
    'The user is next (2):',
    '- auth: Accounts and login (task, Grill; on the critical path)',
    '- streaks: Streaks (task, Grill)',
    'Blocking questions (1):',
    '- q-20261110-w8x3: Does a streak survive a missed day? (recommended: A, "No: a missed day resets it") Holds up: streaks',
    'Not worked out yet (1):',
    '- sharing: Share with friends (task, Grill; fog; on the critical path)',
    'Critical path (2 unfinished leaves): auth (sketched) → sharing (fog)',
    '',
  ].join('\n'));
});

test('vi next: a leaf the agent can go on with, --json, and projects with nothing to pick', (t) => {
  const m = baseModel();
  data(m, SHEET).stage = 'plan';
  const dir = makeVisionDir(t, toFiles(m));
  const r = cli('next', '--dir', dir);
  assert.match(r.stdout, /^The agent can go on \(1\):\n- design-sheet: Design sheet \(task, Plan; on the critical path\)\n/);
  const json = JSON.parse(cli('next', '--json', '--dir', dir).stdout);
  assert.deepEqual(json.agent.map((/** @type {any} */ l) => l.id), ['design-sheet']);
  assert.deepEqual(json.criticalPath, [{ id: 'design-sheet', status: 'ready' }, { id: 'auth-login', status: 'ready' }]);

  assert.match(cli('next', '--dir', makeVisionDir(t, { 'README.md': '# x\n' })).stdout, /^The work graph is empty/);
  const done = nodeMd({ id: 'a', title: 'A', graph: 'work', status: 'dropped', summary: 'A.' });
  assert.match(cli('next', '--dir', makeVisionDir(t, { 'work/a/node.md': done })).stdout, /^Every leaf of the work graph is finished/);
});

test("the page's state and the project index give the same answers, and the shared files import only each other", (t) => {
  const dir = makeVisionDir(t, toFiles(baseModel()));
  const index = buildIndex(dir);
  const state = JSON.parse(JSON.stringify(buildState(dir, 1)));
  const [viaIndex, viaPage] = [makeModel(index.nodes.values(), index.records.values()), makeModel(state.nodes, state.records)];
  assert.deepEqual(readyFrontier(viaPage), readyFrontier(viaIndex));
  assert.deepEqual(liftView(viaPage, { graph: 'system' }), liftView(viaIndex, { graph: 'system' }));

  const shared = new URL('../skills/vision-ide/assets/shared/', import.meta.url);
  for (const f of readdirSync(shared)) {
    for (const [, from] of readFileSync(new URL(f, shared), 'utf8').matchAll(/^(?:import|export)\b[^\n]*from '([^']+)'/gm)) assert.match(from, /^\.\/[a-z]+\.js$/, f);
  }
});
