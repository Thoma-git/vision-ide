// @ts-check
// T0.3 acceptance: one failing fixture per rule, each producing exactly one error (or
// warning) with the right rule id; the valid fixture passes cleanly (design §5.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { countSentences, validateIndex } from '../skills/vision-ide/scripts/lib/validate.js';
import { serializeFrontmatterDoc, serializeYamlFile } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { DECISION, NODE, PROFILE, QUESTION, RESEARCH, WORKFLOW } from '../skills/vision-ide/scripts/lib/schema.js';
import { makeVisionDir } from './helpers.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/schema.js').RecordSchema} RecordSchema */
/** @typedef {{ schema: RecordSchema, data: Record<string, any>, body: string }} Entry */
/** @typedef {Record<string, Entry | string>} Model  path → structured entry, or raw file text */

const T = '2026-12-17T10:00:00Z';
const DEC = 'd-20261217-k3f9';
const Q1 = 'q-20261217-x2pd';
const Q2 = 'q-20261217-aa01';
const RES = 'r-20261216-9cvb';

// Paths used by the cases below.
const DESIGN = 'work/design/node.md';
const SHEET = 'work/design/sheet/node.md';
const AUTH = 'work/auth/node.md';
const LOGIN = 'work/auth/login/node.md';
const TM = 'work/auth/threat-model/node.md';
const ANIM = 'work/anim-research/node.md';
const DECF = `decisions/${DEC}-use-signed-cookies.md`;
const Q1F = `questions/${Q1}-session-storage.md`;
const RESF = `research/${RES}-animation-libraries.md`;
const WF = 'workflows/expand-node.yaml';

/** @param {Record<string, any>} data @param {string} [body] @returns {Entry} */
const node = (data, body = '') => ({ schema: NODE, data, body });

/** A small but complete, valid project: both graphs 3 levels deep, records, profile, workflow. */
function baseModel() {
  /** @type {Model} */
  const m = {
    'project.md': {
      schema: PROFILE,
      data: { ambition: 'product', lifespan: 'years', audience: 'public', team_size: 3, parallel_agents: 2, data_sensitivity: 'personal', platforms: ['web'], stack: ['typescript'] },
      body: '# Invoice app\n\nInvoicing for freelancers.',
    },
    [WF]: {
      schema: WORKFLOW,
      data: { id: 'expand-node', when: 'user asks to break down a node', steps: [{ id: 'context', do: 'builtin/render-context' }, { id: 'propose', do: 'builtin/propose-children' }] },
      body: '',
    },
    'system/app/node.md': node({ id: 'app', title: 'App', graph: 'system', status: 'sketched', summary: 'The whole invoicing app.' }),
    'system/app/frontend/node.md': node({ id: 'frontend', title: 'Frontend', graph: 'system', status: 'specified', summary: 'Web UI.', edges: [{ to: 'backend', kind: 'uses' }] }),
    'system/app/backend/node.md': node({ id: 'backend', title: 'Backend', graph: 'system', status: 'specified', summary: 'API server.' }),
    'system/app/backend/auth/node.md': node({
      id: 'backend-auth', title: 'Authentication', graph: 'system', status: 'specified', summary: 'Sessions for every request.',
      edges: [{ to: 'backend-database', kind: 'reads-writes' }], code: ['src/auth/**'], level: 'component', decisions: [DEC],
    }),
    'system/app/backend/database/node.md': node({ id: 'backend-database', title: 'Database', graph: 'system', status: 'specified', summary: 'Postgres.' }),
    [DESIGN]: node({ id: 'design', title: 'Design', graph: 'work', status: 'sketched', summary: 'Look and feel.' }),
    [SHEET]: node({
      id: 'design-sheet', title: 'Design sheet', graph: 'work', status: 'ready', summary: 'Tokens and components.',
      type: 'task', mode: 'hitl', touches: ['frontend'], done_when: [{ cmd: 'npm run lint:tokens' }],
    }),
    'work/design/wireframes/node.md': node({
      id: 'wireframes', title: 'Wireframes', graph: 'work', status: 'done', summary: 'Key screens.',
      type: 'prototype', mode: 'hitl', touches: ['frontend'], done_when: ['owner approved the wireframes'],
    }),
    [AUTH]: node({ id: 'auth', title: 'Auth', graph: 'work', status: 'sketched', summary: 'Login and sessions.', edges: [{ to: 'design', kind: 'depends-on' }] }),
    [LOGIN]: node({
      id: 'auth-login', title: 'Login endpoints', graph: 'work', status: 'ready', summary: 'Login, logout and refresh.',
      type: 'task', mode: 'afk', touches: ['backend-auth', 'backend-database'],
      done_when: ['endpoints pass integration tests', { cmd: 'npm test -- auth' }], decisions: [DEC], questions: [Q2],
    }, 'Use signed cookies.'),
    [TM]: node({ id: 'threat-model', title: 'Threat model', graph: 'work', status: 'fog' }),
    [ANIM]: node({
      id: 'anim-research', title: 'Animation library', graph: 'work', status: 'specified', summary: 'Pick an animation library.',
      type: 'research', mode: 'afk', edges: [{ to: 'design', kind: 'informs' }],
    }),
    [DECF]: {
      schema: DECISION,
      data: {
        id: DEC, title: 'Use signed cookies', status: 'accepted', created: T, source: Q1, chosen: 'Signed cookies',
        nodes: ['backend-auth'], research: [RES], durable: true, revisit: { profile: { ambition: ['production'] }, node_done: 'auth-login' },
      },
      body: 'Stateless; nothing extra to run.',
    },
    [Q1F]: {
      schema: QUESTION,
      data: {
        id: Q1, node: 'backend-auth', status: 'answered', created: T, round: 1, importance: 'decide-carefully', blocking: true,
        template: 'text-options', prompt: 'Where should sessions live?',
        options: [{ key: 'A', label: 'Signed cookies', ratings: { ux: 4, correctness: 4, risk: 2, cost: 1 } }, { key: 'B', label: 'Redis' }],
        recommended: 'A', reason: 'Prototype stage.', answer: { option: 'A', at: T }, decision: DEC,
      },
      body: '',
    },
    [`questions/${Q2}-rate-limit.md`]: {
      schema: QUESTION,
      data: { id: Q2, node: 'auth-login', status: 'open', created: T, deps: [Q1], blocking: false, template: 'text-options', prompt: 'Rate-limit login?' },
      body: '',
    },
    [RESF]: {
      schema: RESEARCH,
      data: { id: RES, question: 'Which animation library?', created: T, recheck_after: '2027-03-16', sources: [{ url: 'https://motion.dev', title: 'Motion' }], nodes: ['frontend'] },
      body: 'Motion is the common default.',
    },
  };
  return m;
}

/** @param {Model} m @param {string} path @returns {Record<string, any>} */
function data(m, path) {
  const e = m[path];
  assert.ok(typeof e === 'object', `no structured entry at ${path}`);
  return e.data;
}

/** @param {Model} m @param {string} from @param {string} to */
function move(m, from, to) {
  m[to] = m[from];
  delete m[from];
}

/** @param {Model} m @returns {Record<string, string>} */
function toFiles(m) {
  return Object.fromEntries(Object.entries(m).map(([path, e]) => {
    if (typeof e === 'string') return [path, e];
    return [path, e.schema.container === 'yaml' ? serializeYamlFile(e.data, e.schema) : serializeFrontmatterDoc(e.data, e.body, e.schema)];
  }));
}

/** @param {import('node:test').TestContext} t @param {Model} m */
const validateModel = (t, m) => validateIndex(buildIndex(makeVisionDir(t, toFiles(m))));

/** @param {import('../skills/vision-ide/scripts/lib/validate.js').Issue[]} issues */
const show = (issues) => issues.map((i) => `${i.file} [${i.rule}] ${i.message}`).join('\n') || '(none)';

test('the valid project passes with no errors and no warnings', (t) => {
  const result = validateModel(t, baseModel());
  assert.deepEqual(result.errors, [], show(result.errors));
  assert.deepEqual(result.warnings, [], show(result.warnings));
  assert.ok(result.ok);
  assert.deepEqual(result.stats, { system: 5, work: 7, decisions: 1, questions: 2, research: 1, workflows: 1 });
});

test('fields of your own starting with x- are allowed', (t) => {
  const m = baseModel();
  data(m, TM)['x-estimate'] = '3h';
  assert.ok(validateModel(t, m).ok);
});

/** @type {{ rule: string, name?: string, file?: string, change: (m: Model) => void }[]} */
const ERROR_CASES = [
  { rule: 'parse-error', file: TM, change: (m) => { m[TM] = '---\nid: threat-model\ntitle: [unclosed\n---\n'; } },
  { rule: 'orphan-folder', file: 'work/stray', change: (m) => { m['work/stray/notes.txt'] = 'not a node'; } },
  { rule: 'missing-id', change: (m) => { m['work/anon/node.md'] = node({ title: 'Anonymous', graph: 'work', status: 'fog' }); } },
  { rule: 'duplicate-id', file: 'work/dup/node.md', change: (m) => { m['work/dup/node.md'] = node({ id: 'threat-model', title: 'Copy', graph: 'work', status: 'fog' }); } },
  { rule: 'unknown-key', file: TM, change: (m) => { data(m, TM).colour = 'red'; } },
  { rule: 'missing-field', change: (m) => { delete data(m, TM).title; } },
  { rule: 'wrong-type', change: (m) => { data(m, TM).title = 2027; } },
  { rule: 'bad-enum', change: (m) => { data(m, ANIM).status = 'wip'; } },
  { rule: 'bad-format', name: 'node id', change: (m) => { data(m, TM).id = 'Threat_Model'; } },
  { rule: 'bad-format', name: 'impossible date', file: RESF, change: (m) => { data(m, RESF).recheck_after = '2027-13-01'; } },
  { rule: 'too-long', change: (m) => { data(m, TM).title = 'x'.repeat(81); } },
  { rule: 'too-many', change: (m) => { data(m, LOGIN).done_when = ['a', 'b', 'c', 'd', 'e', { cmd: 'npm test' }]; } },
  { rule: 'out-of-range', file: 'project.md', change: (m) => { data(m, 'project.md').team_size = 0; } },
  { rule: 'body-too-long', change: (m) => { /** @type {Entry} */ (m[TM]).body = 'x'.repeat(4001); } },
  { rule: 'graph-mismatch', change: (m) => { data(m, TM).graph = 'system'; } },
  { rule: 'field-not-for-graph', file: LOGIN, change: (m) => { data(m, LOGIN).code = ['src/**']; } },
  { rule: 'missing-summary', change: (m) => { delete data(m, ANIM).summary; } },
  { rule: 'summary-sentences', change: (m) => { data(m, ANIM).summary = 'One thing. Another thing. A third thing.'; } },
  { rule: 'missing-type-mode', change: (m) => { delete data(m, ANIM).mode; } },
  { rule: 'missing-done-when', file: SHEET, change: (m) => { delete data(m, SHEET).done_when; } },
  { rule: 'missing-touches', change: (m) => { delete data(m, LOGIN).touches; } },
  { rule: 'dangling-ref', name: 'edge', change: (m) => { data(m, LOGIN).edges = [{ to: 'nope', kind: 'depends-on' }]; } },
  { rule: 'dangling-ref', name: 'decision', change: (m) => { data(m, LOGIN).decisions = ['d-20261217-zzzz']; } },
  { rule: 'dangling-ref', name: 'question dep', change: (m) => { data(m, `questions/${Q2}-rate-limit.md`).deps = ['q-20261217-zzzz']; } },
  { rule: 'self-edge', change: (m) => { data(m, LOGIN).edges = [{ to: 'auth-login', kind: 'depends-on' }]; } },
  { rule: 'duplicate-edge', change: (m) => { data(m, AUTH).edges.push({ to: 'design', kind: 'depends-on' }); } },
  { rule: 'edge-kind-graph', change: (m) => { data(m, LOGIN).edges = [{ to: 'threat-model', kind: 'uses' }]; } },
  { rule: 'cross-graph-edge', change: (m) => { data(m, LOGIN).edges = [{ to: 'backend-auth', kind: 'depends-on' }]; } },
  { rule: 'touches-not-system', change: (m) => { data(m, LOGIN).touches.push('threat-model'); } },
  { rule: 'depends-on-lineage', change: (m) => { data(m, LOGIN).edges = [{ to: 'auth', kind: 'depends-on' }]; } },
  {
    // auth depends-on design, so auth-login (under auth) waits for design-sheet (under design).
    rule: 'work-cycle', name: 'only through inherited parent edges', file: AUTH,
    change: (m) => { data(m, SHEET).edges = [{ to: 'auth-login', kind: 'depends-on' }]; },
  },
  { rule: 'work-cycle', name: 'direct', change: (m) => { data(m, DESIGN).edges = [{ to: 'auth', kind: 'depends-on' }]; } },
  { rule: 'filename-mismatch', name: 'record', change: (m) => { move(m, DECF, 'decisions/d-20261217-zzzz-use-signed-cookies.md'); } },
  { rule: 'filename-mismatch', name: 'workflow', change: (m) => { move(m, WF, 'workflows/expand.yaml'); } },
  { rule: 'wrong-folder', change: (m) => { move(m, RESF, `decisions/${RES}-animation-libraries.md`); } },
  { rule: 'answered-without-decision', change: (m) => { delete data(m, Q1F).decision; } },
  { rule: 'bad-recommended', change: (m) => { data(m, Q1F).recommended = 'C'; } },
  { rule: 'missing-superseded-by', change: (m) => { data(m, DECF).status = 'superseded'; } },
  { rule: 'bad-revisit', change: (m) => { data(m, DECF).revisit.profile = { ambition: ['enterprise'] }; } },
  { rule: 'duplicate-step', change: (m) => { data(m, WF).steps.push({ id: 'context', do: 'builtin/other' }); } },
];

/** @type {{ rule: string, file?: string, change: (m: Model) => void }[]} */
const WARNING_CASES = [
  { rule: 'wide-leaf', change: (m) => { data(m, LOGIN).touches = ['app', 'frontend', 'backend', 'backend-auth', 'backend-database']; } },
  { rule: 'no-runnable-check', change: (m) => { data(m, SHEET).done_when = ['looks good to the owner']; } },
  { rule: 'parent-done-when', change: (m) => { data(m, AUTH).done_when = ['all children done']; } },
  { rule: 'parent-ready', change: (m) => { data(m, DESIGN).status = 'ready'; } },
  {
    rule: 'crowded-level', file: TM,
    change: (m) => {
      for (let i = 0; i < 41; i++) m[`work/auth/threat-model/t${i}/node.md`] = node({ id: `tm-${i}`, title: `Threat ${i}`, graph: 'work', status: 'fog' });
    },
  },
  { rule: 'missing-profile', change: (m) => { delete m['project.md']; } },
];

for (const c of ERROR_CASES) {
  test(`error ${c.rule}${c.name ? ` (${c.name})` : ''}`, (t) => {
    const m = baseModel();
    c.change(m);
    const result = validateModel(t, m);
    assert.equal(result.errors.length, 1, `expected exactly one error, got:\n${show(result.errors)}`);
    assert.equal(result.errors[0].rule, c.rule, show(result.errors));
    if (c.file) assert.equal(result.errors[0].file, c.file);
    assert.equal(result.ok, false);
  });
}

for (const c of WARNING_CASES) {
  test(`warning ${c.rule}`, (t) => {
    const m = baseModel();
    c.change(m);
    const result = validateModel(t, m);
    assert.deepEqual(result.errors, [], show(result.errors));
    assert.equal(result.warnings.length, 1, `expected exactly one warning, got:\n${show(result.warnings)}`);
    assert.equal(result.warnings[0].rule, c.rule);
    if (c.file) assert.equal(result.warnings[0].file, c.file);
    assert.ok(result.ok, 'warnings never make the model invalid');
  });
}

test('every rule in the code has a test case (add one when you add a rule)', () => {
  const lib = fileURLToPath(new URL('../skills/vision-ide/scripts/lib/', import.meta.url));
  const source = readFileSync(join(lib, 'validate.js'), 'utf8');
  const indexSource = readFileSync(join(lib, 'index.js'), 'utf8');
  const inCode = new Set([
    ...[...source.matchAll(/(?:\berror|\bwarn|\breport|\))\('([a-z][a-z-]+)'/g)].map((x) => x[1]),
    ...[...indexSource.matchAll(/rule: '([a-z][a-z-]+)'/g)].map((x) => x[1]),
  ]);
  const tested = new Set([...ERROR_CASES, ...WARNING_CASES].map((c) => c.rule));
  assert.deepEqual([...inCode].filter((r) => !tested.has(r)).sort(), [], 'rules without a test case');
  assert.deepEqual([...tested].filter((r) => !inCode.has(r)).sort(), [], 'test cases for rules that no longer exist');
});

test('sentence counting ignores lowercase abbreviations', () => {
  assert.equal(countSentences('Uses cookies, e.g. signed ones.'), 1);
  assert.equal(countSentences('One. Two.'), 2);
  assert.equal(countSentences('No final period'), 1);
  assert.equal(countSentences(''), 0);
});

// ---- the CLI -----------------------------------------------------------------------------

const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));
/** @param {string[]} args */
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('vision-ide validate: exit 0 and a one-line summary on a valid project', (t) => {
  const root = dirname(makeVisionDir(t, toFiles(baseModel())));
  const r = cli('validate', '--dir', root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, 'validate: ok (5 system + 7 work nodes, 4 records)\n');
});

test('vision-ide validate: exit 1 and one line per error; --json gives the full result', (t) => {
  const m = baseModel();
  delete data(m, SHEET).done_when;
  const root = dirname(makeVisionDir(t, toFiles(m)));
  const r = cli('validate', '--dir', root);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^error work\/design\/sheet\/node\.md \[missing-done-when\] /m);
  assert.match(r.stdout, /^validate: 1 error /m);
  const json = JSON.parse(cli('validate', '--json', '--dir', root).stdout);
  assert.equal(json.ok, false);
  assert.equal(json.errors[0].rule, 'missing-done-when');
});

test('vision-ide validate: usage errors and a missing .vision-ide/ exit 1 with a message', (t) => {
  const r = cli('validate', '--frobnicate');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage: validate/);

  const empty = mkdtempSync(join(tmpdir(), 'vision-ide-empty-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  mkdirSync(join(empty, '.git')); // stop the upward search here
  const r2 = cli('validate', '--dir', empty);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /no \.vision-ide\/ folder/);
});
