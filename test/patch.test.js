// @ts-check
// T0.4 acceptance (docs/plan.md): an invalid patch changes nothing; concurrent patches
// run one after the other; move keeps edges and ids; delete refuses while referenced
// unless cascade; placeholders resolve; an expect mismatch reports the current hashes;
// and the Phase 0 goal: both graphs built through patch alone pass validate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { applyPatch, contentHash } from '../skills/vision-ide/scripts/lib/patch.js';
import { findRefs, removeRefs } from '../skills/vision-ide/scripts/lib/refs.js';
import { DECISION, NODE } from '../skills/vision-ide/scripts/lib/schema.js';
import { validateIndex } from '../skills/vision-ide/scripts/lib/validate.js';
import { parseFrontmatterDoc } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { makeVisionDir } from './helpers.js';
import { AUTH, DEC, DECF, LOGIN, Q1, Q1F, Q2, Q2F, TM, baseModel, data, show, toFiles } from './model.js';

/** @typedef {import('./model.js').Model} Model */
/** @typedef {import('../skills/vision-ide/scripts/lib/patch.js').PatchResult} PatchResult */

const NOW = new Date('2026-12-17T12:00:00Z');
const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/patches/', import.meta.url));

/** @param {import('node:test').TestContext} t @param {Model} [m] @returns {string} the .vision-ide/ folder */
const project = (t, m = baseModel()) => makeVisionDir(t, toFiles(m));

/** @param {string} visionDir @param {unknown} p @param {object} [options] */
const patch = (visionDir, p, options = {}) => applyPatch(visionDir, p, { now: NOW, ...options });

/** @param {string} visionDir @param {string} rel */
const bytes = (visionDir, rel) => readFileSync(join(visionDir, rel));
/** @param {string} visionDir @param {string} rel @returns {Record<string, any>} */
const fields = (visionDir, rel) => parseFrontmatterDoc(bytes(visionDir, rel).toString('utf8')).data;
/** @param {string} visionDir */
const validateDir = (visionDir) => validateIndex(buildIndex(visionDir));

/** @param {PatchResult} r */
const issues = (r) => show(r.errors.map((e) => ({ severity: 'error', ...e, file: e.op ? `op ${e.op}` : e.file })));

/** Hash of every file and folder under .vision-ide/, except runtime/. @param {string} visionDir */
function treeHash(visionDir) {
  const h = createHash('sha256');
  /** @param {string} dir */
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(dir, e.name);
      const rel = relative(visionDir, p);
      if (rel === 'runtime') continue;
      h.update(`${e.isDirectory() ? 'd' : 'f'} ${rel}\n`);
      if (e.isDirectory()) walk(p);
      else h.update(readFileSync(p));
    }
  };
  walk(visionDir);
  return h.digest('hex');
}

// ---- create, update, placeholders ---------------------------------------------------------

test('a $d1 created and referenced in one patch resolves; only changed files are written', async (t) => {
  const m = baseModel();
  m[TM] = '---\n# a hand-written comment\nid: threat-model\ntitle:   Threat model\ngraph: work\nstatus: fog\n---\n';
  const dir = project(t, m);
  const tmBefore = bytes(dir, TM);

  const r = await patch(dir, {
    ops: [
      { op: 'create', kind: 'decision', ref: '$d1', set: { title: 'Rate-limit logins', status: 'accepted', nodes: ['backend-auth'] } },
      { op: 'update', id: Q2, set: { status: 'answered', answer: { option: 'yes' }, decision: '$d1' } },
      { op: 'update', id: 'auth-login', add: { decisions: ['$d1', DEC], tags: ['security'] } },
      { op: 'create', kind: 'node', parent: 'auth', id: 'auth-rate-limit', folder: 'rate-limit', set: { title: 'Rate limiting' } },
    ],
  });
  assert.ok(r.ok, issues(r));
  assert.equal(r.applied, true);
  const id = r.created.$d1;
  assert.match(id, /^d-20261217-[0-9a-z]{4}$/);
  const decisionFile = `decisions/${id}-rate-limit-logins.md`;
  assert.deepEqual(r.wrote, [decisionFile, Q2F, LOGIN, 'work/auth/rate-limit/node.md'].sort());
  assert.deepEqual(r.removed, []);

  assert.deepEqual(fields(dir, LOGIN).decisions, [DEC, id], 'add skips values already in the list');
  assert.deepEqual(fields(dir, LOGIN).tags, ['security']);
  assert.equal(fields(dir, Q2F).decision, id);
  assert.equal(fields(dir, decisionFile).created, '2026-12-17T12:00:00Z');
  assert.equal(fields(dir, 'work/auth/rate-limit/node.md').status, 'fog', 'a new node starts in fog');
  assert.equal(r.hashes[id], contentHash(bytes(dir, decisionFile)));
  assert.deepEqual(bytes(dir, TM), tmBefore, 'a file the patch did not change is left as it was');
  assert.ok(validateDir(dir).ok);
});

test('the profile is created and updated through patch', async (t) => {
  const m = baseModel();
  delete m['project.md'];
  const dir = project(t, m);
  const created = await patch(dir, { ops: [{ op: 'create', kind: 'profile', set: { ambition: 'prototype', team_size: 1 }, body: '# Vision' }] });
  assert.ok(created.ok, issues(created));
  const updated = await patch(dir, { ops: [{ op: 'update', kind: 'profile', set: { ambition: 'product' }, add: { stack: ['go'] } }] });
  assert.ok(updated.ok, issues(updated));
  assert.deepEqual(fields(dir, 'project.md'), { ambition: 'product', team_size: 1, stack: ['go'] });
  assert.equal(updated.hashes['project.md'], contentHash(bytes(dir, 'project.md')));
});

// ---- invalid patches ------------------------------------------------------------------------

/** @type {{ name: string, rule: string, patch: unknown }[]} */
const INVALID = [
  { name: 'not an object', rule: 'bad-patch', patch: [] },
  { name: 'ops not a list', rule: 'bad-patch', patch: { ops: {} } },
  { name: 'unknown top-level key', rule: 'bad-patch', patch: { ops: [], force: true } },
  { name: 'unknown op', rule: 'bad-op', patch: { ops: [{ op: 'rename', id: 'auth' }] } },
  { name: 'unknown key in an op', rule: 'bad-op', patch: { ops: [{ op: 'update', id: 'auth', sets: { title: 'x' } }] } },
  { name: 'changing an id', rule: 'bad-op', patch: { ops: [{ op: 'update', id: 'auth', set: { id: 'authentication' } }] } },
  { name: 'setting created', rule: 'bad-op', patch: { ops: [{ op: 'create', kind: 'decision', set: { title: 'x', status: 'accepted', created: '2020-01-01T00:00:00Z' } }] } },
  { name: 'add to a field that is not a list', rule: 'bad-op', patch: { ops: [{ op: 'update', id: 'auth', add: { title: ['x'] } }] } },
  { name: 'one field in set and add', rule: 'bad-op', patch: { ops: [{ op: 'update', id: 'auth', set: { tags: [] }, add: { tags: ['x'] } }] } },
  { name: 'folder outside the tree', rule: 'bad-op', patch: { ops: [{ op: 'create', kind: 'node', parent: 'auth', id: 'escape', folder: '../../escape', set: { title: 'x' } }] } },
  { name: 'bad node id', rule: 'bad-op', patch: { ops: [{ op: 'create', kind: 'node', graph: 'work', id: 'Bad Id', set: { title: 'x' } }] } },
  { name: 'top-level node without graph', rule: 'bad-op', patch: { ops: [{ op: 'create', kind: 'node', id: 'loose', set: { title: 'x' } }] } },
  { name: 'update of a missing id', rule: 'not-found', patch: { ops: [{ op: 'update', id: 'backend-autth', set: { status: 'ready' } }] } },
  { name: 'node id already used', rule: 'exists', patch: { ops: [{ op: 'create', kind: 'node', graph: 'work', id: 'auth', set: { title: 'x' } }] } },
  { name: 'folder already used', rule: 'folder-taken', patch: { ops: [{ op: 'create', kind: 'node', parent: 'auth', id: 'auth-login-2', folder: 'login', set: { title: 'x' } }] } },
  { name: 'undefined placeholder', rule: 'unknown-ref', patch: { ops: [{ op: 'update', id: 'auth', add: { decisions: ['$d9'] } }] } },
  { name: 'remove of a value not in the list', rule: 'not-in-list', patch: { ops: [{ op: 'update', id: 'auth-login', remove: { touches: ['frontend'] } }] } },
  { name: 'move into its own child', rule: 'bad-move', patch: { ops: [{ op: 'move', id: 'auth', parent: 'auth-login' }] } },
  { name: 'move to the other graph', rule: 'bad-move', patch: { ops: [{ op: 'move', id: 'auth', parent: 'app' }] } },
  { name: 'delete of a node with children', rule: 'has-children', patch: { ops: [{ op: 'delete', id: 'auth' }] } },
  { name: 'delete of a referenced node', rule: 'referenced', patch: { ops: [{ op: 'delete', id: 'backend-database' }] } },
  { name: 'stale expect', rule: 'expect-mismatch', patch: { ops: [{ op: 'update', id: 'auth', add: { tags: ['x'] } }], expect: { auth: 'sha1:000000000000' } } },
  { name: 'result misses a required field', rule: 'missing-done-when', patch: { ops: [{ op: 'update', id: 'design-sheet', unset: ['done_when'] }] } },
  { name: 'result has a bad value', rule: 'bad-enum', patch: { ops: [{ op: 'update', id: 'auth', set: { status: 'wip' } }] } },
  { name: 'archive of an open question', rule: 'not-archivable', patch: { ops: [{ op: 'archive', id: Q2 }] } },
  { name: 'archive of a decision', rule: 'not-archivable', patch: { ops: [{ op: 'archive', id: DEC }] } },
  { name: 'cascade would break a record', rule: 'answered-without-decision', patch: { ops: [{ op: 'delete', id: DEC, cascade: true }] } },
  {
    name: 'a later op fails after earlier ones succeeded', rule: 'not-found',
    patch: { ops: [{ op: 'create', kind: 'node', graph: 'work', id: 'later', set: { title: 'Later' } }, { op: 'delete', id: 'nope' }] },
  },
];

for (const c of INVALID) {
  test(`invalid patch changes nothing: ${c.name} [${c.rule}]`, async (t) => {
    const dir = project(t);
    const before = treeHash(dir);
    const r = await patch(dir, c.patch);
    assert.equal(r.ok, false);
    assert.equal(r.applied, false);
    assert.equal(r.errors.length, 1, issues(r));
    assert.equal(r.errors[0].rule, c.rule, issues(r));
    assert.equal(treeHash(dir), before, 'the tree is unchanged');
  });
}

test('several broken ops are all reported in one go, each with its op number', async (t) => {
  const dir = project(t);
  const r = await patch(dir, { ops: [{ op: 'update', id: 'nope-1', set: {} }, { op: 'update', id: 'auth', set: { title: 'ok' } }, { op: 'delete', id: 'nope-2' }] });
  assert.deepEqual(r.errors.map((e) => [e.op, e.rule]), [[1, 'not-found'], [3, 'not-found']]);
});

test('every patch rule has a test case (add one when you add a rule)', () => {
  const source = readFileSync(fileURLToPath(new URL('../skills/vision-ide/scripts/lib/patch.js', import.meta.url)), 'utf8');
  const inCode = new Set([
    'bad-op', 'bad-patch',
    ...[...source.matchAll(/OpError\('([a-z-]+)'/g)].map((x) => x[1]),
    ...[...source.matchAll(/rule: '([a-z-]+)'/g)].map((x) => x[1]),
  ]);
  const tested = new Set([...INVALID.map((c) => c.rule), 'unsupported-file', 'lock-timeout']); // the last two: own tests below
  assert.deepEqual([...inCode].filter((r) => !tested.has(r)).sort(), []);
});

// ---- move -------------------------------------------------------------------------------

test('move keeps ids, edges and bytes, and takes the whole folder along', async (t) => {
  const m = baseModel();
  m['work/auth/notes.md'] = 'free-form notes\n';
  m['work/auth/.editor-state'] = '{}\n';
  const dir = project(t, m);
  const authBefore = bytes(dir, AUTH);
  const loginBefore = bytes(dir, LOGIN);

  const r = await patch(dir, {
    ops: [
      { op: 'create', kind: 'node', graph: 'work', id: 'security', set: { title: 'Security', status: 'sketched', summary: 'Keeping data safe.' } },
      { op: 'move', id: 'auth', parent: 'security' },
      { op: 'move', id: 'threat-model', parent: 'security', folder: 'threats' },
    ],
  });
  assert.ok(r.ok, issues(r));
  assert.deepEqual(bytes(dir, 'work/security/auth/node.md'), authBefore);
  assert.deepEqual(bytes(dir, 'work/security/auth/login/node.md'), loginBefore);
  assert.equal(bytes(dir, 'work/security/auth/notes.md').toString(), 'free-form notes\n');
  assert.ok(existsSync(join(dir, 'work/security/auth/.editor-state')));
  assert.equal(fields(dir, 'work/security/threats/node.md').id, 'threat-model');
  assert.equal(existsSync(join(dir, 'work/auth')), false, 'the old folder is gone');

  const index = buildIndex(dir);
  assert.equal(index.nodes.get('auth')?.parent, 'security');
  assert.equal(index.nodes.get('auth-login')?.parent, 'auth');
  assert.deepEqual(index.nodes.get('auth')?.data.edges, [{ to: 'design', kind: 'depends-on' }]);
  assert.ok(validateDir(dir).ok);
});

test('folders freed in a patch can be reused in the same patch (a swap)', async (t) => {
  const dir = project(t);
  const r = await patch(dir, {
    ops: [
      { op: 'move', id: 'auth-login', parent: 'auth', folder: 'tmp' },
      { op: 'move', id: 'threat-model', parent: 'auth', folder: 'login' },
      { op: 'move', id: 'auth-login', parent: 'auth', folder: 'threat-model' },
    ],
  });
  assert.ok(r.ok, issues(r));
  assert.equal(fields(dir, LOGIN).id, 'threat-model');
  assert.equal(fields(dir, TM).id, 'auth-login');
  assert.equal(existsSync(join(dir, 'work/auth/tmp')), false);
  assert.ok(validateDir(dir).ok);
});

test('a symbolic link in a folder that would move is refused [unsupported-file]', async (t) => {
  const dir = project(t);
  symlinkSync('/etc/hostname', join(dir, 'work/auth/link'));
  const before = treeHash(dir);
  const r = await patch(dir, { ops: [{ op: 'move', id: 'auth', parent: null, folder: 'authentication' }] });
  assert.deepEqual(r.errors.map((e) => e.rule), ['unsupported-file']);
  assert.equal(treeHash(dir), before);
});

// ---- delete -----------------------------------------------------------------------------

test('delete is refused while referenced, and names the references', async (t) => {
  const dir = project(t);
  const r = await patch(dir, { ops: [{ op: 'delete', id: 'backend-database' }] });
  assert.equal(r.errors[0].rule, 'referenced');
  assert.match(r.errors[0].message, /system\/app\/backend\/auth\/node\.md \(edges\[0\]\.to\)/);
  assert.match(r.errors[0].message, /work\/auth\/login\/node\.md \(touches\[1\]\)/);
});

test('delete with cascade removes the node, its children and every reference to them', async (t) => {
  const dir = project(t);
  const r = await patch(dir, { ops: [{ op: 'delete', id: 'auth', cascade: true }] });
  assert.ok(r.ok, issues(r));
  assert.deepEqual(r.removed, [AUTH, LOGIN, TM].sort());
  assert.equal(existsSync(join(dir, 'work/auth')), false);
  const q2 = fields(dir, Q2F);
  assert.equal(q2.status, 'withdrawn', 'an open question about a deleted node is withdrawn');
  assert.equal(q2.node, undefined);
  assert.deepEqual(fields(dir, DECF).revisit, { profile: { ambition: ['production'] } }, 'revisit.node_done is gone');
  assert.ok(validateDir(dir).ok);
});

test('delete with cascade works for records too', async (t) => {
  const dir = project(t);
  const r = await patch(dir, { ops: [{ op: 'delete', id: Q1, cascade: true }] });
  assert.ok(r.ok, issues(r));
  assert.deepEqual(r.removed, [Q1F]);
  assert.equal(fields(dir, Q2F).deps, undefined);
  assert.ok(validateDir(dir).ok);
});

// ---- expect, check, existing errors ---------------------------------------------------------

test('expect: a match applies; a stale hash is rejected with the current hashes', async (t) => {
  const dir = project(t);
  const h = contentHash(bytes(dir, AUTH));
  const op = { op: 'update', id: 'auth', add: { tags: ['security'] } };
  const first = await patch(dir, { ops: [op], expect: { auth: h } });
  assert.ok(first.ok, issues(first));
  assert.equal(first.hashes.auth, contentHash(bytes(dir, AUTH)));

  const second = await patch(dir, { ops: [{ op: 'update', id: 'auth', set: { title: 'Authentication' } }], expect: { auth: h, 'auth-login': contentHash(bytes(dir, LOGIN)) } });
  assert.equal(second.ok, false);
  assert.deepEqual(second.errors.map((e) => e.rule), ['expect-mismatch']);
  assert.deepEqual(second.hashes, { auth: first.hashes.auth, 'auth-login': contentHash(bytes(dir, LOGIN)) });
});

test('--check reports the changes and writes nothing', async (t) => {
  const dir = project(t);
  const before = treeHash(dir);
  const r = await patch(dir, { ops: [{ op: 'update', id: 'auth', add: { tags: ['x'] } }] }, { check: true });
  assert.ok(r.ok);
  assert.equal(r.applied, false);
  assert.deepEqual(r.wrote, [AUTH]);
  assert.equal(treeHash(dir), before);
});

test('errors the project already had do not block a patch; new ones do', async (t) => {
  const m = baseModel();
  data(m, TM).colour = 'red';
  const dir = project(t, m);
  const ok = await patch(dir, { ops: [{ op: 'update', id: 'auth', add: { tags: ['x'] } }] });
  assert.ok(ok.ok, issues(ok));
  assert.equal(ok.preexisting, 1);
  const bad = await patch(dir, { ops: [{ op: 'update', id: 'design-sheet', unset: ['done_when'] }] });
  assert.deepEqual(bad.errors.map((e) => e.rule), ['missing-done-when'], 'only the new error is reported');
});

test('a patch reports only the warnings it adds', async (t) => {
  const dir = project(t);
  const r = await patch(dir, { ops: [{ op: 'update', id: 'design-sheet', set: { done_when: ['looks right to the owner'] } }] });
  assert.ok(r.ok, issues(r));
  assert.deepEqual(r.warnings.map((w) => w.rule), ['no-runnable-check']);
});

// ---- the write lock ---------------------------------------------------------------------

/**
 * Run the CLI with `stdin` as input, without blocking the test.
 * @param {string[]} args @param {string} stdin
 */
function startCli(args, stdin) {
  const child = spawn(process.execPath, [CLI, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdin.end(stdin);
  /** @type {Promise<{ code: number | null, stdout: string, stderr: string }>} */
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, stdout, stderr })));
  return { child, done };
}

/** @param {string} visionDir @param {number} pid */
function holdLock(visionDir, pid) {
  mkdirSync(join(visionDir, 'runtime'), { recursive: true });
  const path = join(visionDir, 'runtime', 'write.lock');
  writeFileSync(path, JSON.stringify({ pid, at: new Date().toISOString(), token: 'test' }));
  return path;
}

test('a patch waits while another writer holds the lock, then applies', async (t) => {
  const dir = project(t);
  const lock = holdLock(dir, process.pid);
  const run = startCli(['patch', '--dir', dirname(dir)], JSON.stringify({ ops: [{ op: 'update', id: 'auth', add: { tags: ['waited'] } }] }));
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(run.child.exitCode, null, 'still waiting for the lock');
  assert.equal(fields(dir, AUTH).tags, undefined);
  rmSync(lock); // the other writer is done
  const { code, stdout } = await run.done;
  assert.equal(code, 0, stdout);
  assert.deepEqual(fields(dir, AUTH).tags, ['waited']);
});

test('concurrent patches are applied one after the other (no lost updates)', async (t) => {
  const dir = project(t);
  const runs = [1, 2, 3, 4, 5].map((i) => startCli(['patch', '--dir', dirname(dir)], JSON.stringify({ ops: [{ op: 'update', id: 'auth', add: { tags: [`t${i}`] } }] })));
  const results = await Promise.all(runs.map((r) => r.done));
  assert.deepEqual(results.map((r) => r.code), [0, 0, 0, 0, 0], results.map((r) => r.stdout + r.stderr).join('\n'));
  assert.deepEqual([...fields(dir, AUTH).tags].sort(), ['t1', 't2', 't3', 't4', 't5']);
  assert.equal(existsSync(join(dir, 'runtime', 'write.lock')), false, 'the lock is released');
});

test('a lock left by a dead process is taken over', async (t) => {
  const dir = project(t);
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  holdLock(dir, dead);
  const r = await patch(dir, { ops: [{ op: 'update', id: 'auth', add: { tags: ['x'] } }] }, { lockTimeoutMs: 2000 });
  assert.ok(r.ok, issues(r));
});

test('a lock held too long ends in lock-timeout, and nothing is written', async (t) => {
  const dir = project(t);
  holdLock(dir, process.pid);
  const before = treeHash(dir);
  const r = await patch(dir, { ops: [{ op: 'update', id: 'auth', add: { tags: ['x'] } }] }, { lockTimeoutMs: 150 });
  assert.deepEqual(r.errors.map((e) => e.rule), ['lock-timeout']);
  assert.equal(treeHash(dir), before);
});

// ---- the CLI and the Phase 0 goal ---------------------------------------------------------

/** @param {string[]} args @param {string} [input] */
const cli = (args, input) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', input });

test('Phase 0 goal: a 3-level system map and a 3-level work graph built only through patch pass validate', (t) => {
  const root = dirname(makeVisionDir(t, {}));
  const system = cli(['patch', '--dir', root, '--file', join(FIXTURES, 'phase0-system.json')]);
  assert.equal(system.status, 0, system.stdout + system.stderr);
  assert.match(system.stdout, /^patch: ok \(7 files changed\)$/m);
  const work = cli(['patch', '--dir', root], readFileSync(join(FIXTURES, 'phase0-work.json'), 'utf8'));
  assert.equal(work.status, 0, work.stdout + work.stderr);
  assert.match(work.stdout, /^created \$d1 = d-\d{8}-[0-9a-z]{4}$/m);

  const v = cli(['validate', '--dir', root]);
  assert.equal(v.status, 0, v.stdout);
  assert.equal(v.stdout, 'validate: ok (6 system + 8 work nodes, 2 records)\n');
  const index = buildIndex(join(root, '.vision-ide'));
  const depth = (/** @type {'system' | 'work'} */ g) => Math.max(...[...index.nodes.values()].filter((n) => n.graph === g).map((n) => n.depth));
  assert.equal(depth('system'), 2, 'three levels: depth 0, 1 and 2');
  assert.equal(depth('work'), 2);
});

test('vision-ide patch: a rejection prints one line per error and exits 1; --json gives the result', (t) => {
  const root = dirname(project(t));
  const bad = JSON.stringify({ ops: [{ op: 'update', id: 'nope', set: { title: 'x' } }] });
  const r = cli(['patch', '--dir', root], bad);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, 'error op 1 [not-found] there is no node or record "nope"\npatch: rejected, nothing written (1 error)\n');
  const json = JSON.parse(cli(['patch', '--json', '--dir', root], bad).stdout);
  assert.equal(json.errors[0].rule, 'not-found');
  const check = cli(['patch', '--check', '--dir', root], JSON.stringify({ ops: [{ op: 'update', id: 'auth', add: { tags: ['x'] } }] }));
  assert.equal(check.stdout, `wrote   ${AUTH}\npatch --check: ok, nothing written (1 file would change)\n`);
});

test('vision-ide patch: YAML works like JSON, and a YAML error names its line', (t) => {
  const root = dirname(project(t));
  const yaml = ['ops:', '  - op: update', '    id: auth', '    add:', '      tags: [from-yaml]', '    set:', "      summary: 'Login, sessions: and passkeys.'", ''].join('\n');
  const r = cli(['patch', '--dir', root], yaml);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const written = readFileSync(join(root, '.vision-ide', AUTH), 'utf8');
  assert.match(written, /^summary: "Login, sessions: and passkeys\."$/m);
  assert.match(written, /^tags: \[from-yaml\]$/m);
  const bad = cli(['patch', '--dir', root], 'ops:\n  - op: update\n    id: auth\n    set:\n      title: Auth: v2\n');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^vision-ide patch: the patch is not valid YAML \(line 5\): /);
  assert.match(cli(['patch', '--dir', root], '- just\n- a list\n').stderr, /must be a map/);
});

test('vision-ide patch: bad JSON and unknown options exit 1 with a message', (t) => {
  const root = dirname(project(t));
  const r = cli(['patch', '--dir', root], '{ops: oops}');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
  const u = cli(['patch', '--frobnicate'], '{}');
  assert.equal(u.status, 1);
  assert.match(u.stderr, /Usage: patch/);
});

// ---- references -------------------------------------------------------------------------

test('findRefs and removeRefs see every id field, nested ones too', () => {
  const decision = { id: DEC, nodes: ['a', 'b'], research: ['r-20261216-9cvb'], revisit: { date: '2027-01-01', node_done: 'a' }, superseded_by: 'd-20261218-aaaa' };
  assert.deepEqual(findRefs(decision, DECISION).map((r) => `${r.path}=${r.id}`), [
    'nodes[0]=a', 'nodes[1]=b', 'research[0]=r-20261216-9cvb', 'revisit.node_done=a', 'superseded_by=d-20261218-aaaa',
  ]);
  assert.equal(removeRefs(decision, DECISION, (id) => id === 'a'), 2);
  assert.deepEqual(decision.nodes, ['b']);
  assert.deepEqual(decision.revisit, { date: '2027-01-01' });

  const node = { id: 'x', edges: [{ to: 'a', kind: 'uses' }, { to: 'b', kind: 'uses' }], touches: ['a'] };
  removeRefs(node, NODE, (id) => id === 'a');
  assert.deepEqual(node, { id: 'x', edges: [{ to: 'b', kind: 'uses' }], touches: [] });
});
