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
import { CHAPTER, CONCERN, NODE_TYPE } from '../skills/vision-ide/scripts/lib/schema.js';
import { countSentences, validateIndex } from '../skills/vision-ide/scripts/lib/validate.js';
import { makeVisionDir } from './helpers.js';
import {
  ANIM, AUTH, CON, DEC, DECF, DESIGN, LOGIN, Q1F, Q2, Q2F, RES, RESF, SHEET, TM, WF, baseModel, data, move, node, show, toFiles,
} from './model.js';

/** @typedef {import('./model.js').Model} Model */
/** @typedef {import('./model.js').Entry} Entry */

/** @param {import('node:test').TestContext} t @param {Model} m */
const validateModel = (t, m) => validateIndex(buildIndex(makeVisionDir(t, toFiles(m))));

test('the valid project passes with no errors and no warnings', (t) => {
  const result = validateModel(t, baseModel());
  assert.deepEqual(result.errors, [], show(result.errors));
  assert.deepEqual(result.warnings, [], show(result.warnings));
  assert.ok(result.ok);
  assert.deepEqual(result.stats, { system: 5, work: 7, decisions: 1, questions: 2, research: 1, workflows: 1, concerns: 1 });
});

test('fields of your own starting with x- are allowed', (t) => {
  const m = baseModel();
  data(m, TM)['x-estimate'] = '3h';
  assert.ok(validateModel(t, m).ok);
});

const STAGE = { id: 'look', title: 'Look', who: 'agent', do: 'Look at it.' };
/** The auth nodes as a branch group with its review. @param {Model} m @param {string} branch */
function group(m, branch) {
  data(m, AUTH).branch = branch;
  m['work/auth/review/node.md'] = node({ id: 'auth-review', title: 'Review', graph: 'work', status: 'sketched', summary: 'Look at it.', type: 'human-review' });
}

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
  { rule: 'missing-type', change: (m) => { delete data(m, ANIM).type; } },
  { rule: 'unknown-type', change: (m) => { data(m, ANIM).type = 'spike'; } },
  { rule: 'unknown-stage', change: (m) => { data(m, ANIM).stage = 'build'; } },
  { rule: 'duplicate-stage', change: (m) => { data(m, ANIM).stages = [STAGE, STAGE]; } },
  { rule: 'bad-on-fail', change: (m) => { data(m, ANIM).stages = [{ ...STAGE, on_fail: 'later' }, { ...STAGE, id: 'later' }]; } },
  { rule: 'bad-branch', change: (m) => { group(m, 'main'); } },
  { rule: 'branch-on-leaf', change: (m) => { data(m, ANIM).branch = 'feat/x'; } },
  { rule: 'nested-branch', change: (m) => { group(m, 'feat/auth'); m['work/top/node.md'] = node({ id: 'top', title: 'Top', graph: 'work', status: 'sketched', summary: 'All.', branch: 'feat/top' }); for (const p of Object.keys(m).filter((k) => k.startsWith('work/auth/'))) move(m, p, p.replace('work/', 'work/top/')); } },
  { rule: 'missing-field', name: 'a node type without stages', change: (m) => { m['nodes/spike.yaml'] = { schema: NODE_TYPE, data: { id: 'spike', title: 'Spike', summary: 'Try it.', stages: [] }, body: '' }; } },
  { rule: 'dangling-ref', name: 'chapter', change: (m) => { data(m, Q2F).chapter = 'users'; } },
  { rule: 'dangling-ref', name: 'chapter covers', change: (m) => { m['chapters/users.yaml'] = { schema: CHAPTER, data: { id: 'users', title: 'Users', status: 'open', covers: ['nope'] }, body: '' }; } },
  { rule: 'bad-inferred', change: (m) => { data(m, 'project.md').inferred = ['colour']; } },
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
  { rule: 'duplicate-step', change: (m) => { data(m, WF).steps.push({ id: 'context', do: 'builtin/grill' }); } },
  { rule: 'unknown-step-target', change: (m) => { data(m, WF).steps[1].do = 'builtin/propose-children'; } },
  { rule: 'missing-do', change: (m) => { delete data(m, WF).steps[0].do; } },
  { rule: 'bad-pattern', change: (m) => { data(m, CON).detectors[0].pattern = 'rateLimit('; } },
  { rule: 'disabled-without-decision', change: (m) => { data(m, CON).enabled = false; } },
  { rule: 'unknown-graph-rule', change: (m) => { data(m, CON).detectors.push({ type: 'graph_check', rule: 'every-node-is-pretty' }); } },
];

/** @type {{ rule: string, file?: string, change: (m: Model) => void }[]} */
const WARNING_CASES = [
  { rule: 'wide-leaf', change: (m) => { data(m, LOGIN).touches = ['app', 'frontend', 'backend', 'backend-auth', 'backend-database']; } },
  { rule: 'no-runnable-check', change: (m) => { data(m, SHEET).done_when = ['looks good to the owner']; } },
  { rule: 'parent-done-when', change: (m) => { data(m, AUTH).done_when = ['all children done']; } },
  // Turning off a concern the skill doesn't ship (rate-limiting, the base model's, is shipped too).
  { rule: 'unknown-concern', change: (m) => { m['concerns/hand-written.yaml'] = { schema: CONCERN, data: { id: 'hand-written', enabled: false, decision: DEC }, body: '' }; } },
  { rule: 'parent-ready', change: (m) => { data(m, DESIGN).status = 'ready'; } },
  {
    rule: 'crowded-level', file: TM,
    change: (m) => {
      for (let i = 0; i < 41; i++) m[`work/auth/threat-model/t${i}/node.md`] = node({ id: `tm-${i}`, title: `Threat ${i}`, graph: 'work', status: 'fog' });
    },
  },
  { rule: 'branch-without-review', change: (m) => { data(m, AUTH).branch = 'feat/auth'; } },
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
  // The index and the workflow step checks report rules as `rule: '…'` objects.
  const others = ['index.js', 'workflows.js'].map((f) => readFileSync(join(lib, f), 'utf8')).join('\n');
  const inCode = new Set([
    ...[...source.matchAll(/(?:\berror|\bwarn|\breport|\))\('([a-z][a-z-]+)'/g)].map((x) => x[1]),
    ...[...others.matchAll(/rule: '([a-z][a-z-]+)'/g)].map((x) => x[1]),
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
