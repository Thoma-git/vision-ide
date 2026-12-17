// @ts-check
// T2.4 acceptance (docs/plan.md): for each detector type, fixtures for present, absent and
// unknown (design §8.2, §13); a scan stops at its cap and says so; what counts as handled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { commandHash, writeApprovals } from '../skills/vision-ide/scripts/lib/approvals.js';
import { detectConcern, detectContext, formatDetection, runDetector } from '../skills/vision-ide/scripts/lib/detectors/index.js';
import { globToRegExp, SCAN_LIMITS } from '../skills/vision-ide/scripts/lib/detectors/scan.js';
import { DECISION } from '../skills/vision-ide/scripts/lib/schema.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, data, LOGIN, SHEET, T, toFiles } from './model.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/detectors/index.js').DetectorResult} DetectorResult */
/** @typedef {ReturnType<typeof baseModel>} Model */

/**
 * A project: the base model plus repository files around it.
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string | Buffer>} repo  path from the project root → content
 * @param {(m: Model) => void} [change]
 */
function project(t, repo, change) {
  const m = baseModel();
  change?.(m);
  const visionDir = makeVisionDir(t, toFiles(m));
  const root = dirname(visionDir);
  for (const [rel, content] of Object.entries(repo)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  /** @param {Partial<typeof SCAN_LIMITS>} [limits] */
  const ctx = (limits = {}) => detectContext(visionDir, { now: new Date(T), limits: { ...SCAN_LIMITS, ...limits } });
  /** @param {Record<string, unknown>} det @param {Partial<typeof SCAN_LIMITS>} [limits] */
  const detect = (det, limits) => runDetector(det, ctx(limits), 'rate-limiting');
  return { visionDir, root, ctx, detect };
}

/** @param {DetectorResult} r @param {string} state @param {number} [confidence] */
function is(r, state, confidence) {
  assert.equal(r.state, state, `${r.type}: ${r.evidence.join('; ')}`);
  if (confidence !== undefined) assert.equal(r.confidence, confidence);
}

test('globs: one folder, any folders, sets and alternatives; the whole path from the root', () => {
  /** @type {[string, string, boolean][]} */
  const cases = [
    ['*.ts', 'a.ts', true], ['*.ts', 'src/a.ts', false], ['**/*.ts', 'a.ts', true], ['**/*.ts', 'src/x/a.ts', true],
    ['src/**', 'src/a/b.ts', true], ['src/**/*.test.{js,ts}', 'src/a.test.ts', true], ['src/**/*.test.{js,ts}', 'src/a.test.tsx', false],
    ['file?.md', 'file1.md', true], ['[!a]*.md', 'a.md', false], ['a.b', 'axb', false], ['.github/workflows/*.yml', '.github/workflows/ci.yml', true],
  ];
  for (const [glob, path, want] of cases) assert.equal(globToRegExp(glob).test(path), want, `${glob} vs ${path}`);
});

test('file_exists: present, absent, and unknown when the walk stops at its cap', async (t) => {
  const { detect } = project(t, {
    'playwright.config.ts': 'export default {};\n',
    'tests/e2e/deep/login.spec.ts': 'test()\n',
    'node_modules/cypress/cypress.config.js': '',
    '.claude/skills/vision-ide/concerns/backups.yaml': 'id: backups\n',
    'a/1.txt': '', 'a/2.txt': '', 'a/3.txt': '', 'b/4.txt': '',
  });
  const found = await detect({ type: 'file_exists', path: 'playwright.config.*|cypress.config.*' });
  is(found, 'present', 0.9);
  assert.deepEqual(found.evidence, ['found playwright.config.ts']);
  is(await detect({ type: 'file_exists', path: '**/*.spec.ts' }), 'present');
  is(await detect({ type: 'file_exists', path: 'tests/e2e/deep/login.spec.ts' }), 'present');

  is(await detect({ type: 'file_exists', path: 'vitest.config.*' }), 'absent', 0.9);
  is(await detect({ type: 'file_exists', path: '**/cypress.config.*' }), 'absent', 0.9); // node_modules is never walked
  is(await detect({ type: 'file_exists', path: '**/node.md' }), 'absent', 0.9); // nor .vision-ide: the model isn't the code
  is(await detect({ type: 'file_exists', path: '**/*backup*.yaml' }), 'absent', 0.9); // nor an agent's folder: a skill's files aren't the code

  const capped = await detect({ type: 'file_exists', path: '**/*.spec.ts' }, { entries: 4 });
  is(capped, 'unknown', 0);
  assert.match(capped.evidence[0], /the scan stopped after 4 files and folders \(its limit\)/);
  const outside = await detect({ type: 'file_exists', path: '../secret.txt' });
  is(outside, 'unknown');
  assert.match(outside.evidence.join(' '), /\.\.\/secret\.txt is outside the project and never read/);
});

test('config_contains: the matching line; absent when the file lacks it or is missing; unknown when it is too large', async (t) => {
  const { detect } = project(t, { 'package.json': '{\n  "devDependencies": {\n    "eslint": "^9.0.0"\n  }\n}\n' });
  const found = await detect({ type: 'config_contains', file: 'package.json', pattern: '"eslint"' });
  is(found, 'present', 0.9);
  assert.deepEqual(found.evidence, ['package.json:3: "eslint": "^9.0.0"']);
  is(await detect({ type: 'config_contains', file: 'package.json|.prettierrc*', pattern: 'prettier' }), 'absent', 0.8);
  const missing = await detect({ type: 'config_contains', file: 'tsconfig*.json', pattern: 'strict' });
  is(missing, 'absent', 0.7);
  assert.deepEqual(missing.evidence, ['there is no tsconfig*.json']);
  const big = await detect({ type: 'config_contains', file: 'package.json', pattern: 'eslint' }, { fileBytes: 10 });
  is(big, 'unknown');
  assert.match(big.evidence.join(' '), /passed over 1 file \(over 0 MB\): package\.json/);
});

test('ci_step: reads the CI files; absent without a match or without CI; unknown when it cannot read them', async (t) => {
  const ci = 'jobs:\n  test:\n    steps:\n      - run: npm ci\n      - run: npx playwright test\n';
  const { detect } = project(t, { '.github/workflows/ci.yml': ci, '.gitlab-ci.yml': 'test:\n  script: npm test\n' });
  const found = await detect({ type: 'ci_step', matches: 'playwright' });
  is(found, 'present', 0.9);
  assert.deepEqual(found.evidence, ['.github/workflows/ci.yml:5: - run: npx playwright test']);
  is(await detect({ type: 'ci_step', matches: 'npm test' }), 'present');
  is(await detect({ type: 'ci_step', matches: 'cypress' }), 'absent', 0.8);
  is(await detect({ type: 'ci_step', matches: 'playwright' }, { fileBytes: 20 }), 'unknown');

  const bare = project(t, {});
  const none = await bare.detect({ type: 'ci_step', matches: 'playwright' });
  is(none, 'absent', 0.7);
  assert.match(none.evidence[0], /^no CI configuration/);
});

test('code_pattern: expect present or absent; too few files is not enough; unknown when reading stops', async (t) => {
  const { detect } = project(t, {
    'src/server.ts': "import rateLimit from 'express-rate-limit';\napp.use(rateLimit({ windowMs: 60000 }));\n",
    // Built here, so this file holds no key-shaped string for scanners (or the seed library) to find.
    'src/config.ts': `export const key = '${'AKIA'}${'ABCDEFGHIJKLMNOP'}';\n`,
    'src/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
    'dist/bundle.ts': 'helmet()\n',
  });
  const found = await detect({ type: 'code_pattern', glob: 'src/**/*.ts', pattern: 'rateLimit\\(' });
  is(found, 'present', 0.7);
  assert.deepEqual(found.evidence, ['src/server.ts:2: app.use(rateLimit({ windowMs: 60000 }));']);
  is(await detect({ type: 'code_pattern', glob: '**/*.ts', pattern: 'helmet' }), 'absent', 0.6); // dist/ is a build folder

  const leaked = await detect({ type: 'code_pattern', glob: 'src/**', pattern: 'AKIA[0-9A-Z]{16}', expect: 'absent' });
  is(leaked, 'absent', 0.8);
  assert.match(leaked.evidence[0], /^src\/config\.ts:1:/);
  const clean = await detect({ type: 'code_pattern', glob: 'src/**', pattern: 'BEGIN RSA PRIVATE KEY', expect: 'absent' });
  is(clean, 'present', 0.5); // finding no case is weak: never enough to call it handled
  assert.match(clean.evidence.join(' '), /passed over 1 file \(binary\): src\/logo\.png/);

  is(await detect({ type: 'code_pattern', glob: 'lib/**/*.py', pattern: 'x' }), 'absent', 0.5);
  is(await detect({ type: 'code_pattern', glob: 'lib/**/*.py', pattern: 'x', expect: 'absent' }), 'present', 0.5);

  const stopped = await detect({ type: 'code_pattern', glob: 'src/**/*.ts', pattern: 'helmet' }, { bytes: 70 });
  is(stopped, 'unknown');
  assert.match(stopped.evidence[0], /^reading stopped after 0 MB \(the limit is 0 MB\), so not every file was read$/);
});

test('command_passes: unknown until approved (and never run); then exit 0, a failure, or a timeout', async (t) => {
  const write = 'node -e "require(\'fs\').writeFileSync(\'ran.txt\', \'x\')"';
  const { visionDir, root, detect } = project(t, {});
  const waiting = await detect({ type: 'command_passes', cmd: write });
  is(waiting, 'unknown');
  assert.match(waiting.evidence[0], /^needs approval: the user approves this command on the page/);
  assert.equal(existsSync(join(root, 'ran.txt')), false, 'an unapproved command never runs');

  const fail = 'node -e "console.log(1); console.error(\'2 tests failed\'); process.exit(3)"';
  const slow = 'node -e "setTimeout(() => {}, 20000)"';
  /** @param {string} cmd */
  const entry = (cmd) => ({ cmd, hash: commandHash(cmd), concern: 'rate-limiting', file: 'test', timeout: 1 });
  writeApprovals(visionDir, [entry(write), entry(fail), entry(slow)], new Date(T));
  is(await detect({ type: 'command_passes', cmd: write }), 'present', 0.95);
  assert.equal(existsSync(join(root, 'ran.txt')), true, 'it ran from the project root');
  const failed = await detect({ type: 'command_passes', cmd: fail });
  is(failed, 'absent', 0.9);
  assert.match(failed.evidence[0], /^exit 3 in [\d.]+ s$/);
  assert.deepEqual(failed.evidence.slice(1), ['1', '2 tests failed']);
  const started = Date.now();
  const late = await detect({ type: 'command_passes', cmd: slow, timeout: 1 });
  is(late, 'unknown');
  assert.deepEqual(late.evidence, ['timed out after 1 s; stopped']);
  assert.ok(Date.now() - started < 5000, 'stopped at the timeout');
  is(await detect({ type: 'command_passes', cmd: `${write} ` }), 'unknown', 0); // one more character: a new command
});

test('graph_check: the named rules; unknown when there is nothing to judge', async (t) => {
  const code = { type: 'graph_check', rule: 'code-leaves-have-test-done-when' };
  const system = { type: 'graph_check', rule: 'system-nodes-have-code' };
  const base = project(t, {});
  const all = await base.detect(code);
  is(all, 'present', 1);
  assert.match(all.evidence[0], /\(2: auth-login, design-sheet\)$/);
  is(await base.detect(system), 'unknown'); // no system leaf is done yet
  is(await base.detect({ type: 'graph_check', rule: 'no-such-rule' }), 'unknown');

  const changed = project(t, {}, (m) => {
    data(m, LOGIN).done_when = ['endpoints work'];
    data(m, 'system/app/backend/auth/node.md').status = 'done';
    data(m, 'system/app/backend/database/node.md').status = 'done';
  });
  const missing = await changed.detect(code);
  is(missing, 'absent', 1);
  assert.deepEqual(missing.evidence, ['no test in done_when: auth-login']);
  const noCode = await changed.detect(system);
  is(noCode, 'absent', 1);
  assert.deepEqual(noCode.evidence, ['done system leaves with no code globs: backend-database']);

  const early = project(t, {}, (m) => {
    data(m, LOGIN).status = 'specified';
    data(m, SHEET).status = 'specified';
  });
  is(await early.detect(code), 'unknown');
});

test('decision_exists: a live decision; absent without one or when it is due again; the rubric is for the agent', async (t) => {
  /** @param {string} id @param {string} status @param {Record<string, unknown>} [extra] */
  const decision = (id, status, extra = {}) => (/** @type {Model} */ m) => {
    m[`decisions/${id}-x.md`] = { schema: DECISION, data: { id, title: `Rate limits ${status}`, status, created: T, concerns: ['rate-limiting'], ...extra }, body: '' };
  };
  const none = project(t, {});
  const missing = await none.detect({ type: 'decision_exists' });
  is(missing, 'absent', 1);
  assert.deepEqual(missing.evidence, ['no decision lists rate-limiting']);

  const declined = project(t, {}, decision('d-20261201-aaaa', 'declined', { revisit: { profile: { ambition: ['production'] } } }));
  const live = await declined.detect({ type: 'decision_exists' });
  is(live, 'present', 1);
  assert.deepEqual(live.evidence, ['decided in d-20261201-aaaa (declined: Rate limits declined)']);

  const due = project(t, {}, decision('d-20261201-aaaa', 'declined', { revisit: { date: '2026-12-01' } }));
  const again = await due.detect({ type: 'decision_exists' });
  is(again, 'absent', 1);
  assert.deepEqual(again.evidence, ['d-20261201-aaaa (declined: Rate limits declined) is due to be looked at again: 2026-12-01 has come']);

  const old = project(t, {}, decision('d-20261201-aaaa', 'superseded', { superseded_by: 'd-20261217-k3f9' }));
  is(await old.detect({ type: 'decision_exists' }), 'absent');

  const rubric = await none.detect({ type: 'reviewer_rubric', rubric: 'Errors are logged with enough context to debug.' });
  is(rubric, 'unknown');
  assert.match(rubric.evidence[0], /^the agent judges this in review: Errors are logged/);
});

test('handled: by a live decision, or by a sure enough sensor; never by a rubric or a weak guess', async (t) => {
  const { ctx } = project(t, { 'src/server.ts': 'app.use(rateLimit())\n' });
  /** @param {Record<string, unknown>[]} detectors */
  const concern = (detectors) => ({ id: 'rate-limiting', data: { title: 'Rate limiting', detectors }, source: /** @type {const} */ ('project'), file: 'concerns/rate-limiting.yaml' });

  const sensed = await detectConcern(concern([{ type: 'code_pattern', glob: 'src/**/*.ts', pattern: 'rateLimit' }]), ctx());
  assert.equal(sensed.handled, true);
  assert.equal(sensed.by?.type, 'code_pattern');
  assert.deepEqual(sensed.results.map((r) => r.type), ['decision_exists', 'code_pattern'], 'the decision check comes first, always');

  const weak = await detectConcern(concern([
    { type: 'code_pattern', glob: 'lib/**/*.py', pattern: 'x', expect: 'absent' }, // no files: present at 0.5
    { type: 'reviewer_rubric', rubric: 'Limits are sensible.' },
    { type: 'decision_exists' }, // listed: not run twice
  ]), ctx());
  assert.equal(weak.handled, false);
  assert.equal(weak.by, null);
  assert.equal(weak.results.length, 3);

  const decided = project(t, {}, (m) => {
    m['decisions/d-20261201-bbbb-x.md'] = { schema: DECISION, data: { id: 'd-20261201-bbbb', title: 'Limit at the proxy', status: 'accepted', created: T, concerns: ['rate-limiting'] }, body: '' };
  });
  const byDecision = await detectConcern(concern([]), decided.ctx());
  assert.equal(byDecision.by?.type, 'decision_exists');
});

test('a counter-example outweighs a sensor that is present; a decision still covers it', async (t) => {
  const repo = { '.gitignore': '.env\n', 'src/server.ts': 'app.use(rateLimit())\n', 'src/admin.ts': `try { purge() } catch (e) {${'}'}\n` };
  const { ctx } = project(t, repo);
  /** @param {Record<string, unknown>[]} detectors */
  const concern = (detectors) => ({ id: 'rate-limiting', data: { title: 'Rate limiting', detectors }, source: /** @type {const} */ ('project'), file: 'concerns/rate-limiting.yaml' });
  const ignored = { type: 'config_contains', file: '.gitignore', pattern: '^\\.env' };
  const swallowed = { type: 'code_pattern', glob: 'src/**/*.ts', pattern: 'catch\\s*\\(\\w*\\)\\s*\\{\\s*\\}', expect: 'absent' };

  const found = await detectConcern(concern([ignored, swallowed]), ctx());
  assert.equal(found.handled, false, 'the .gitignore line is present, but a case was found');
  assert.match(formatDetection(concern([]), found, 'medium'), /handled: no, code_pattern src\/\*\*\/\*\.ts .* \(expect absent\) found a case\n$/);

  // Looking for something and not finding it is no counter-example.
  const clean = await detectConcern(concern([ignored, { ...swallowed, pattern: 'eval\\(' }]), ctx());
  assert.equal(clean.by?.type, 'config_contains');

  // A graph rule that names nodes is one too.
  const leaves = project(t, repo, (m) => {
    data(m, LOGIN).done_when = ['the form submits'];
  });
  const graph = await detectConcern(concern([ignored, { type: 'graph_check', rule: 'code-leaves-have-test-done-when' }]), leaves.ctx());
  assert.equal(graph.handled, false, graph.results.map((r) => `${r.type}: ${r.state} ${r.evidence}`).join('\n'));

  const decided = project(t, repo, (m) => {
    m['decisions/d-20261201-bbbb-x.md'] = { schema: DECISION, data: { id: 'd-20261201-bbbb', title: 'Fine for the admin tool', status: 'accepted', created: T, concerns: ['rate-limiting'] }, body: '' };
  });
  assert.equal((await detectConcern(concern([ignored, swallowed]), decided.ctx())).by?.type, 'decision_exists');
});
