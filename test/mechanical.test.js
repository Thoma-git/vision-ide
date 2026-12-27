// @ts-check
// T0.8 acceptance (docs/plan.md): a node-move event changes the files and prints no
// `listen` line; the next `pending` shows it in the "since last wake" line; an answer
// writes the decision, links it, and still wakes the agent; an invalid mechanical edit
// returns an error to the page and changes nothing (design §6.2; G24).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { contentHash } from '../skills/vision-ide/scripts/lib/patch.js';
import { QUESTION } from '../skills/vision-ide/scripts/lib/schema.js';
import { applyEvents } from '../skills/vision-ide/scripts/lib/server/mechanical.js';
import { validateIndex } from '../skills/vision-ide/scripts/lib/validate.js';
import { makeVisionDir } from './helpers.js';
import { AUTH, baseModel, DEC, Q1, Q2, T, toFiles } from './model.js';
import { agent, bearer, cli, http, openStream, post, serve, sleep, snapshot, startListen, waitFor } from './server-helpers.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/server/events.js').EventInput} EventInput */

const NOW = new Date('2026-12-17T11:00:00.000Z');
const AT = '2026-12-17T11:00:00Z';
const SUG = 'q-20261217-s9gg';
const DROPPED = 'q-20261217-w7aa';

/** The base model plus a suggestion (from the concern engine) and a withdrawn question. */
function model() {
  const m = baseModel();
  m[`questions/${SUG}-add-e2e-tests.md`] = {
    schema: QUESTION,
    data: {
      id: SUG, node: 'auth-login', status: 'open', created: T, source: 'concern:e2e-tests', template: 'text-options',
      prompt: 'Add end-to-end tests for login?', options: [{ key: 'accept', label: 'Add e2e tests' }, { key: 'decline', label: 'Skip them' }],
    },
    body: '',
  };
  m[`questions/${DROPPED}-old.md`] = { schema: QUESTION, data: { id: DROPPED, status: 'withdrawn', created: T, template: 'text-options', prompt: 'Old?' }, body: '' };
  return m;
}

/** @param {import('node:test').TestContext} t */
const project = (t) => makeVisionDir(t, toFiles(model()));
/** @param {string} visionDir @param {EventInput[]} events */
const apply = (visionDir, events) => applyEvents(visionDir, events, { now: NOW });
/** @param {Awaited<ReturnType<typeof apply>>} r @returns {any} */
const ok = (r) => {
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r;
};
/** @param {string} visionDir */
const noNewErrors = (visionDir) => assert.deepEqual(validateIndex(buildIndex(visionDir)).errors, []);

// ---- answers and suggestions -----------------------------------------------------------

test('an answer writes the decision, answers the question and links the node', async (t) => {
  const visionDir = project(t);
  const r = ok(await apply(visionDir, [{ type: 'answer', payload: { question: Q2, note: 'Yes: 5 tries a minute.\nThen a captcha.' } }]));
  const d = r.effects[0].result.decision;
  assert.match(d, /^d-20261217-[0-9a-z]{4}$/);
  assert.equal(r.effects[0].summary, undefined, 'answers wake the agent; they need no summary');

  const index = buildIndex(visionDir);
  const decision = index.records.get(d);
  assert.deepEqual(decision?.data, { id: d, title: 'Yes: 5 tries a minute.', status: 'accepted', created: AT, source: Q2, chosen: 'Yes: 5 tries a minute.', nodes: ['auth-login'] });
  assert.equal(decision?.body.trim(), 'Yes: 5 tries a minute.\nThen a captcha.');
  const q = index.records.get(Q2)?.data;
  assert.deepEqual([q?.status, q?.answer, q?.decision], ['answered', { note: 'Yes: 5 tries a minute.\nThen a captcha.', at: AT }, d]);
  assert.deepEqual(index.nodes.get('auth-login')?.data.decisions, [DEC, d]);
  noNewErrors(visionDir);
});

test('answering again supersedes the earlier decision', async (t) => {
  const visionDir = project(t);
  const r = ok(await apply(visionDir, [{ type: 'answer', payload: { question: Q1, option: 'B' } }]));
  const d = r.effects[0].result.decision;
  const index = buildIndex(visionDir);
  assert.deepEqual(index.records.get(d)?.data, {
    id: d, title: 'Redis', status: 'accepted', created: AT, source: Q1, chosen: 'Redis', alternatives: ['Signed cookies'], nodes: ['backend-auth'],
  });
  const old = index.records.get(DEC)?.data;
  assert.deepEqual([old?.status, old?.superseded_by], ['superseded', d]);
  assert.deepEqual(index.records.get(Q1)?.data.answer, { option: 'B', at: AT });
  assert.deepEqual(index.nodes.get('backend-auth')?.data.decisions, [DEC, d]);
  noNewErrors(visionDir);
});

test('accept- and decline-suggestion write the decision with the concern and the reason', async (t) => {
  const visionDir = project(t);
  const r = ok(await apply(visionDir, [{ type: 'decline-suggestion', payload: { question: SUG, note: 'A prototype; the unit tests are enough.' } }]));
  const d = r.effects[0].result.decision;
  // The shipped e2e-tests concern raises its severity at production: that is when a "no" comes back (G28).
  assert.equal(r.effects[0].summary, `declined e2e-tests (${d}; back when ambition is production)`);
  const decision = buildIndex(visionDir).records.get(d);
  assert.deepEqual(decision?.data, {
    id: d, title: 'Declined: Add end-to-end tests for login?', status: 'declined', created: AT, source: SUG,
    chosen: 'Skip them', nodes: ['auth-login'], concerns: ['e2e-tests'], revisit: { profile: { ambition: ['production'] } },
  });
  assert.equal(decision?.body.trim(), 'A prototype; the unit tests are enough.');
  noNewErrors(visionDir);

  const accepted = ok(await apply(visionDir, [{ type: 'accept-suggestion', payload: { question: SUG } }]));
  assert.equal(accepted.effects[0].summary, `accepted e2e-tests (${accepted.effects[0].result.decision})`);
  assert.equal(buildIndex(visionDir).records.get(d)?.data.status, 'superseded', 'changing your mind supersedes');
});

test('answers that cannot apply are refused with a reason', async (t) => {
  const visionDir = project(t);
  const before = snapshot(visionDir);
  /** @type {[EventInput[], number, RegExp][]} */
  const cases = [
    [[{ type: 'answer', payload: { question: Q1, option: 'C' } }], 400, /^event 1 \(answer\): question q-20261217-x2pd has no option "C" \(its options: A, B\); nothing was changed$/],
    [[{ type: 'answer', payload: { question: Q2, option: 'A' } }], 400, /it has no options; answer with free text in payload\.note/],
    [[{ type: 'answer', payload: { question: Q2 } }], 400, /needs payload\.option, or free text in payload\.note/],
    [[{ type: 'answer', payload: { question: 'q-20261217-zzzz', option: 'A' } }], 400, /there is no question "q-20261217-zzzz"/],
    [[{ type: 'answer', payload: { question: DROPPED, note: 'x' } }], 400, /was withdrawn/],
    [[{ type: 'accept-suggestion', payload: { question: Q2 } }], 400, /is not a suggestion/],
    [[{ type: 'answer', payload: { question: Q2, note: 'a' } }, { type: 'answer', payload: { question: Q2, note: 'b' } }], 400, /^event 2 \(answer\): question q-20261217-aa01 is answered twice in one send/],
    [[{ type: 'answer', payload: { question: Q2, note: 'x', colour: 'red' } }], 400, /unknown payload key "colour"; answer takes "question", "option", "note"/],
  ];
  for (const [events, status, error] of cases) {
    const r = await apply(visionDir, events);
    assert.ok(!r.ok);
    assert.equal(r.status, status);
    assert.match(r.error, error);
  }
  assert.deepEqual(snapshot(visionDir), before);
});

// ---- node edits ------------------------------------------------------------------------

test('node-create makes a fog node with an id from the title that nothing else uses', async (t) => {
  const visionDir = project(t);
  const r = ok(await apply(visionDir, [
    { type: 'node-create', payload: { title: 'Threat model', parent: 'auth' } },
    { type: 'node-create', payload: { title: 'Rate limiting', graph: 'work' } },
    { type: 'node-create', payload: { title: 'Threat model', parent: 'design' } },
    { type: 'node-create', payload: { title: 'Ünïcode & more!', parent: 'design', id: 'unicode' } },
  ]));
  assert.deepEqual(r.effects.map((/** @type {any} */ e) => e.result.node), ['threat-model-2', 'rate-limiting', 'threat-model-3', 'unicode']);
  assert.deepEqual(r.effects.map((/** @type {any} */ e) => e.summary), [
    'created threat-model-2 ("Threat model") under auth',
    'created rate-limiting ("Rate limiting") at the top of the work graph',
    'created threat-model-3 ("Threat model") under design',
    'created unicode ("Ünïcode & more!") under design',
  ]);
  const index = buildIndex(visionDir);
  assert.deepEqual(
    ['threat-model-2', 'rate-limiting', 'threat-model-3'].map((id) => [index.nodes.get(id)?.file, index.nodes.get(id)?.data.status]),
    [['work/auth/threat-model-2/node.md', 'fog'], ['work/rate-limiting/node.md', 'fog'], ['work/design/threat-model-3/node.md', 'fog']],
  );
  noNewErrors(visionDir);

  for (const [payload, error] of /** @type {[Record<string, unknown>, RegExp][]} */ ([
    [{ title: 'X', parent: 'auth', graph: 'work' }, /needs payload\.parent \(a node id\), or payload\.graph/],
    [{ title: 'X', graph: 'stuff' }, /payload\.graph is "system" or "work"/],
    [{ title: '  ' }, /payload\.title must be non-empty text/],
    [{ title: 'X', parent: 'auth', id: 'Bad Id' }, /is not a node id/],
    [{ title: 'X', parent: 'auth', id: 'auth-login' }, /^event 1 \(node-create\): .*auth-login/],
    [{ title: 'X', parent: 'nowhere' }, /^event 1 \(node-create\): .*nowhere/],
  ])) {
    const bad = await apply(visionDir, [{ type: 'node-create', payload }]);
    assert.ok(!bad.ok && bad.status === 400, JSON.stringify(payload));
    assert.match(bad.error, error);
  }
});

test('node-rename and node-edit change the text; payload.expect guards against overwriting', async (t) => {
  const visionDir = project(t);
  const hash = () => contentHash(readFileSync(join(visionDir, AUTH)));
  const r = ok(await apply(visionDir, [
    { type: 'node-rename', node: 'auth', payload: { title: 'Authentication', expect: hash() } },
    { type: 'node-edit', node: 'auth', payload: { summary: 'Login, sessions and tokens.', body: 'Sessions and login.' } },
    { type: 'node-edit', node: 'threat-model', payload: { summary: 'STRIDE, quickly.' } },
    { type: 'node-edit', node: 'threat-model', payload: { summary: null } },
  ]));
  assert.deepEqual(r.effects.map((/** @type {any} */ e) => e.summary), [
    'renamed auth to "Authentication"', 'edited the summary and body of auth', 'edited the summary of threat-model', 'edited the summary of threat-model',
  ]);
  const index = buildIndex(visionDir);
  const auth = index.nodes.get('auth');
  assert.deepEqual([auth?.data.title, auth?.data.summary, auth?.body.trim()], ['Authentication', 'Login, sessions and tokens.', 'Sessions and login.']);
  assert.equal(index.nodes.get('threat-model')?.data.summary, undefined, 'null removes the summary');

  // Validation still applies: a sketched node keeps its summary.
  const required = await apply(visionDir, [{ type: 'node-edit', node: 'auth', payload: { summary: '' } }]);
  assert.ok(!required.ok);
  assert.match(required.error, /a sketched node needs a summary/);

  const before = snapshot(visionDir);
  const stale = await apply(visionDir, [{ type: 'node-edit', node: 'auth', payload: { summary: 'Mine.', expect: 'sha1:000000000000' } }]);
  assert.ok(!stale.ok);
  assert.equal(stale.status, 409);
  assert.equal(stale.errors[0].rule, 'expect-mismatch');
  assert.match(stale.error, /"auth" has changed since you read it/);
  assert.deepEqual(snapshot(visionDir), before);
});

test('an invalid edit anywhere in a send changes nothing, and the error names the event', async (t) => {
  const visionDir = project(t);
  const before = snapshot(visionDir);
  /** @type {[EventInput[], RegExp][]} */
  const cases = [
    [[{ type: 'node-rename', node: 'auth', payload: { title: 'Fine' } }, { type: 'node-move', node: 'auth', payload: { parent: 'auth-login' } }],
      /^event 2 \(node-move\): can't move "auth" into itself \("auth-login" is inside it\); nothing was changed$/],
    [[{ type: 'node-move', node: 'design', payload: { parent: 'frontend' } }], /a node stays in its graph/],
    [[{ type: 'node-move', node: 'nowhere', payload: { parent: null } }], /^event 1 \(node-move\): .*"nowhere"/],
    [[{ type: 'node-move', payload: { parent: 'design' } }], /node-move needs "node": the id of the node/],
    [[{ type: 'node-move', node: 'auth', payload: {} }], /needs payload\.parent: a node id, or null/],
    [[{ type: 'node-rename', node: 'auth', payload: { title: 'x'.repeat(81) } }], /80/],
    [[{ type: 'node-edit', node: 'auth', payload: {} }], /needs payload\.summary or payload\.body/],
    [[{ type: 'node-edit', node: 'auth', payload: { status: 'done' } }], /unknown payload key "status"/],
    [[{ type: 'thumb', node: 'auth', payload: { value: 5 } }], /payload\.value is 1 \(thumb up\) or -1/],
  ];
  for (const [events, error] of cases) {
    const r = await apply(visionDir, events);
    assert.ok(!r.ok, JSON.stringify(events));
    assert.equal(r.status, 400);
    assert.match(r.error, error);
  }
  assert.deepEqual(snapshot(visionDir), before);
});

test('a thumb is appended to signals.jsonl', async (t) => {
  const visionDir = project(t);
  const r = ok(await apply(visionDir, [
    { type: 'thumb', node: 'auth', payload: { value: -1, note: 'too vague', skill: 'vision-ide', step: 'propose' } },
    { type: 'thumb', payload: { value: 1 } },
  ]));
  assert.deepEqual(r.effects.map((/** @type {any} */ e) => e.summary), ['thumb down @auth: "too vague"', 'thumb up']);
  assert.equal(r.changed, false);
  const lines = readFileSync(join(visionDir, 'signals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines, [
    { ts: NOW.toISOString(), kind: 'thumb', node: 'auth', skill: 'vision-ide', step: 'propose', value: -1, note: 'too vague' },
    { ts: NOW.toISOString(), kind: 'thumb', value: 1 },
  ]);
});

// ---- through the server: the T0.8 acceptance list ------------------------------------------

test('a node-move event changes the files and prints no listen line; pending shows it', async (t) => {
  const { root, visionDir, info } = serve(t);
  const listen = startListen(t, root);
  await waitFor(async () => (await agent(info)).listeners === 1, 3000, 'the listener');

  const r = await post(info, [
    { type: 'node-move', node: 'threat-model', payload: { parent: 'design' } },
    { type: 'node-move', node: 'anim-research', payload: { parent: 'auth' } },
    { type: 'node-move', node: 'anim-research', payload: { parent: 'design' } },
  ]);
  assert.equal(r.status, 200, r.text);
  assert.ok(existsSync(join(visionDir, 'work/design/threat-model/node.md')));
  assert.ok(!existsSync(join(visionDir, 'work/auth/threat-model')));
  assert.ok(existsSync(join(visionDir, 'work/design/anim-research/node.md')));
  await sleep(1200);
  assert.deepEqual(listen.lines(), []);
  assert.equal((await agent(info)).status, 'waiting');

  assert.equal(cli('pending', '--dir', root).stdout, [
    'since last wake: moved threat-model under design; moved anim-research under design',
    'when handled: vision-ide ack 3',
    '',
  ].join('\n'));
});

test('an answer event writes the decision, links it, and still wakes the agent', async (t) => {
  const { root, visionDir, info } = serve(t);
  const listen = startListen(t, root);
  await waitFor(async () => (await agent(info)).listeners === 1, 3000, 'the listener');

  const r = await post(info, { type: 'answer', batch: 'b1', payload: { question: Q1, option: 'B', note: 'we run Redis already' } });
  assert.equal(r.status, 200, r.text);
  const d = JSON.parse(r.text).results[0].decision;
  await waitFor(() => listen.lines().length === 1, 3000, 'the wake line');
  assert.deepEqual(listen.lines(), ['vision-ide: 1 new (answer) → with the vision-ide skill (load it if needed), run pending']);
  assert.equal(cli('pending', '--dir', root).stdout, `#1 answer ${Q1} → B (note: "we run Redis already") ⇒ ${d}\nwhen handled: vision-ide ack 1\n`);

  const index = buildIndex(visionDir);
  assert.deepEqual([index.records.get(Q1)?.data.status, index.records.get(Q1)?.data.decision], ['answered', d]);
  assert.deepEqual(index.records.get(d)?.data.nodes, ['backend-auth']);
  assert.ok(/** @type {string[]} */ (index.nodes.get('backend-auth')?.data.decisions).includes(d));
  assert.equal(cli('validate', '--dir', root).status, 0);
});

test('an invalid mechanical edit returns an error to the page and changes nothing', async (t) => {
  const { root, visionDir, info } = serve(t);
  const listen = startListen(t, root);
  await waitFor(async () => (await agent(info)).listeners === 1, 3000, 'the listener');
  const before = snapshot(visionDir);

  const r = await post(info, [{ type: 'chat', payload: { text: 'moving auth' } }, { type: 'node-move', node: 'auth', payload: { parent: 'auth-login' } }]);
  assert.equal(r.status, 400);
  const body = JSON.parse(r.text);
  assert.equal(body.ok, false);
  assert.equal(body.error, 'event 2 (node-move): can\'t move "auth" into itself ("auth-login" is inside it); nothing was changed');
  assert.deepEqual(body.errors, [{ event: 2, rule: 'bad-move', message: 'can\'t move "auth" into itself ("auth-login" is inside it)', file: 'work/auth/node.md' }]);

  const stale = await post(info, { type: 'node-rename', node: 'auth', payload: { title: 'Mine', expect: 'sha1:000000000000' } });
  assert.equal(stale.status, 409);

  assert.deepEqual(snapshot(visionDir), before);
  assert.ok(!existsSync(join(visionDir, 'runtime', 'events.jsonl')), 'nothing was logged');
  await sleep(800);
  assert.deepEqual(listen.lines(), [], 'the chat in the refused send did not wake the agent');
});

test('the page gets the new ids at once, and a fresh state with content hashes', async (t) => {
  const { info } = serve(t);
  const stream = await openStream(info);
  t.after(() => stream.close());
  await stream.next('hello', 2000);
  const r = await post(info, { type: 'node-create', payload: { title: 'Rate limiting', parent: 'auth' } });
  assert.deepEqual(JSON.parse(r.text), { ok: true, seqs: [1], results: [{ node: 'rate-limiting' }] });

  const state = JSON.parse((await http(info, { path: '/api/state', headers: bearer(info) })).text);
  const created = state.nodes.find((/** @type {any} */ n) => n.id === 'rate-limiting');
  assert.equal(created?.parent, 'auth');
  assert.match(created?.hash, /^sha1:[0-9a-f]{12}$/);
  assert.ok(state.records.every((/** @type {any} */ rec) => /^sha1:/.test(rec.hash)));

  assert.ok(await stream.next('state', 1000), 'a state frame');
  const events = await stream.next('events', 1000);
  assert.deepEqual(events?.data.events, [{ seq: 1, type: 'node-create', wake: false, result: { node: 'rate-limiting' }, summary: 'created rate-limiting ("Rate limiting") under auth' }]);
});
