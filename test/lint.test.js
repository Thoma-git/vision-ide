// @ts-check
// T0.5 acceptance (docs/plan.md): a fixture with exactly four planted stale items yields
// exactly those four findings (design §5.5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { lintProject } from '../skills/vision-ide/scripts/lib/lint.js';
import { applyPatch } from '../skills/vision-ide/scripts/lib/patch.js';
import { DECISION } from '../skills/vision-ide/scripts/lib/schema.js';
import { makeVisionDir } from './helpers.js';
import { Q2F, RESF, baseModel, data, toFiles } from './model.js';

const NOW = new Date('2026-12-17T12:00:00Z');
const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));
const ORPHAN = 'd-20261201-mm7q';
const ORPHANF = `decisions/${ORPHAN}-animation-via-css.md`;

/** @param {string} visionDir */
const lint = (visionDir) => lintProject(buildIndex(visionDir), { now: NOW });

/**
 * Run git in a test repo, isolated from the user's own git configuration.
 * @param {string} root @param {...string} args
 */
function git(root, ...args) {
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

/** @param {string} root @param {string} rel @param {string} content */
function writeCode(root, rel, content) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

test('the valid project has nothing stale', (t) => {
  const result = lint(makeVisionDir(t, toFiles(baseModel())));
  assert.deepEqual(result, { findings: [], notes: [] });
});

test('exactly the four planted stale items are found, and nothing else', async (t) => {
  const m = baseModel();
  // 1. research past its recheck date
  data(m, RESF).recheck_after = '2026-11-01';
  // 2. a question open for 27 days
  data(m, Q2F).created = '2026-11-20T10:00:00Z';
  // 3. a decision whose only node was dropped
  data(m, 'work/anim-research/node.md').status = 'dropped';
  m[ORPHANF] = { schema: DECISION, data: { id: ORPHAN, title: 'Animation via CSS', status: 'accepted', created: '2026-12-01T09:00:00Z', nodes: ['anim-research'] }, body: '' };
  // 4. code drift on a done system node (and two done nodes without drift)
  data(m, 'system/app/backend/auth/node.md').status = 'done';
  Object.assign(data(m, 'system/app/backend/database/node.md'), { status: 'done', code: ['src/db/**'] });
  Object.assign(data(m, 'system/app/frontend/node.md'), { status: 'done', code: ['src/ui/**'] });
  const visionDir = makeVisionDir(t, toFiles(m));
  const root = dirname(visionDir);

  writeCode(root, 'src/auth/login.js', 'export const login = 1;\n');
  writeCode(root, 'src/db/schema.sql', 'create table invoices ();\n');
  writeCode(root, 'src/ui/app.js', 'export const app = 1;\n');
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'initial');
  appendFileSync(join(root, 'src/auth/login.js'), 'export const logout = 2;\n');
  git(root, 'commit', '-q', '-am', 'add logout');
  appendFileSync(join(root, 'src/ui/app.js'), '// restyled\n');
  git(root, 'commit', '-q', '-am', 'restyle the app');

  // The frontend node is checked against its code, and marked so.
  const r = await applyPatch(visionDir, { ops: [{ op: 'update', id: 'frontend', set: { reconciled: '2026-12-17' } }] });
  assert.ok(r.ok);
  git(root, 'commit', '-q', '-am', 'frontend still matches its code');

  const result = lint(visionDir);
  assert.deepEqual(result.findings.map((f) => [f.rule, f.id]), [
    ['decision-orphaned', ORPHAN],
    ['question-stale', 'q-20261217-aa01'],
    ['research-expired', 'r-20261216-9cvb'],
    ['code-drift', 'backend-auth'],
  ]);
  assert.deepEqual(result.notes, []);
  const drift = result.findings[3];
  assert.equal(drift.file, 'system/app/backend/auth/node.md');
  assert.match(drift.message, /changed in 1 commit since .*"add logout".*reconciled: 2026-12-17/);
  assert.match(result.findings[1].message, /open for 27 days/);

  // Someone is updating the node right now (uncommitted): no drift finding.
  appendFileSync(join(visionDir, 'system/app/backend/auth/node.md'), '\nChecked: logout is part of auth.\n');
  assert.deepEqual(lint(visionDir).findings.map((f) => f.rule), ['decision-orphaned', 'question-stale', 'research-expired']);
});

test('a question open exactly 14 days is not stale yet; a superseded decision is never orphaned', (t) => {
  const m = baseModel();
  data(m, Q2F).created = '2026-12-03T12:00:00Z';
  data(m, 'work/anim-research/node.md').status = 'dropped';
  m[ORPHANF] = { schema: DECISION, data: { id: ORPHAN, title: 'Animation via CSS', status: 'superseded', superseded_by: 'd-20261217-k3f9', created: '2026-12-01T09:00:00Z', nodes: ['anim-research'] }, body: '' };
  assert.deepEqual(lint(makeVisionDir(t, toFiles(m))).findings, []);
});

test('outside a git repository, code drift is skipped with a note', (t) => {
  const m = baseModel();
  data(m, 'system/app/backend/auth/node.md').status = 'done';
  const result = lint(makeVisionDir(t, toFiles(m)));
  assert.deepEqual(result.findings, []);
  assert.match(result.notes[0], /code drift was not checked: .* is not a git repository/);
});

test('vision-ide lint: one line per finding, exit 0; --json gives the result', (t) => {
  const m = baseModel();
  data(m, RESF).recheck_after = '2020-01-01';
  const root = dirname(makeVisionDir(t, toFiles(m)));
  const r = spawnSync(process.execPath, [CLI, 'lint', '--dir', root], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^stale research\/r-20261216-9cvb-animation-libraries\.md \[research-expired\] recheck_after 2020-01-01 has passed/m);
  assert.match(r.stdout, /^lint: 1 stale item$/m);
  const json = JSON.parse(spawnSync(process.execPath, [CLI, 'lint', '--json', '--dir', root], { encoding: 'utf8' }).stdout);
  assert.equal(json.findings[0].rule, 'research-expired');
});
