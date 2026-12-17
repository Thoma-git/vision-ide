// @ts-check
// T2.6 acceptance (docs/plan.md; design §8.4–8.5; G22): the seed library. Every shipped
// concern has sources and a detector; one-way doors are raised at init; T2.5's calibration
// holds on the real library; the shipped patterns find what they are for, on a careful and
// a careless fixture repository. (The evidence check on real repositories is
// `node scripts/concern-library.mjs evidence`; it needs the network, so it is not a test.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { shippedConcerns } from '../skills/vision-ide/scripts/lib/concerns.js';
import { counterExample, detectConcern, detectContext } from '../skills/vision-ide/scripts/lib/detectors/index.js';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { rankConcerns } from '../skills/vision-ide/scripts/lib/ranking.js';
import { revisitContext } from '../skills/vision-ide/scripts/lib/revisit.js';
import { PROFILE } from '../skills/vision-ide/scripts/lib/schema.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, T, toFiles } from './model.js';

const LIBRARY = shippedConcerns();
const byId = new Map(LIBRARY.map((c) => [c.id, c]));
const GROUPS = ['security', 'data', 'quality', 'delivery', 'ux', 'llm-agent-safety'];
/** The one-way doors VISION §4.4 names: data model, auth and tenancy, secrets, personal data, semantic HTML, design tokens. */
const DOORS = ['data-model-migrations', 'auth-tenancy', 'no-committed-secrets', 'personal-data-inventory', 'semantic-html', 'design-tokens'];

const THROWAWAY = { ambition: 'throwaway', lifespan: 'days', audience: 'me', data_sensitivity: 'none' };
const PROTOTYPE = { ambition: 'prototype', lifespan: 'months', audience: 'team', data_sensitivity: 'personal', platforms: ['web'], stack: ['llm'] };
const SAAS = { ambition: 'production', lifespan: 'years', audience: 'public', data_sensitivity: 'personal', platforms: ['web'], stack: ['typescript'] };

/** @param {unknown} v @returns {any[]} */
const list = (v) => (Array.isArray(v) ? v : []);

test('the seed library: about 25 concerns, each with sources, a detector, ratings and a short skip risk', () => {
  assert.ok(LIBRARY.length >= 20 && LIBRARY.length <= 30, `${LIBRARY.length} concerns`);
  for (const c of LIBRARY) {
    assert.ok(list(c.data.sources).length >= 1, `${c.id}: sources`);
    assert.ok(list(c.data.detectors).length >= 1, `${c.id}: detectors`);
    assert.ok(GROUPS.includes(String(c.data.group)), `${c.id}: group ${c.data.group}`);
    assert.deepEqual(Object.keys(/** @type {object} */ (c.data.ratings ?? {})), ['ux', 'correctness', 'risk', 'cost'], `${c.id}: ratings`);
    // A suggestion line clips skip_risk at 110 characters (T2.5); the shipped ones fit.
    assert.ok(String(c.data.skip_risk).length <= 110, `${c.id}: skip_risk is ${String(c.data.skip_risk).length} characters`);
  }
  for (const id of DOORS) {
    assert.equal(byId.get(id)?.data.reversibility, 'one-way', `${id} is a one-way door`);
  }
  for (const c of LIBRARY.filter((x) => x.data.reversibility === 'one-way')) {
    assert.ok(list(c.data.when_to_raise).includes('init'), `${c.id}: a one-way door is raised at init`);
  }
  // The llm-agent-safety group is only for projects that call a model (VISION §4.4).
  for (const c of LIBRARY.filter((x) => x.data.group === 'llm-agent-safety')) {
    assert.ok(list(/** @type {any} */ (c.data.applies_when)?.stack).includes('llm'), `${c.id}: keyed on the stack`);
  }
});

/**
 * The real library, ranked for a profile with no evidence and no decisions.
 * @param {import('node:test').TestContext} t @param {Record<string, unknown>} profile @param {string} [moment]
 */
function rank(t, profile, moment) {
  const m = baseModel();
  m['project.md'] = { schema: PROFILE, data: profile, body: '' };
  const index = buildIndex(makeVisionDir(t, toFiles(m)));
  return rankConcerns({ concerns: LIBRARY, results: new Map(), index, revisit: revisitContext(index, new Date(T)), moment });
}

test('calibration (design §8.4): a throwaway or exploratory project sees only secrets and real personal data', (t) => {
  for (const profile of [THROWAWAY, PROTOTYPE]) {
    for (const moment of ['init', undefined]) {
      const r = rank(t, profile, moment);
      assert.deepEqual([...r.suggestions, ...r.more].map((s) => s.id), ['no-committed-secrets', 'no-real-personal-data'], `${profile.ambition} at ${moment ?? 'any moment'}`);
    }
  }
});

test('calibration (design §8.4): a production SaaS gets the one-way doors first, the named basics near the top', (t) => {
  const r = rank(t, SAAS, 'init');
  const order = [...r.suggestions, ...r.more].map((s) => s.id);
  assert.ok(r.suggestions.every((s) => s.oneWay), order.join(', '));
  for (const id of ['auth-tenancy', 'no-committed-secrets', 'data-model-migrations']) assert.ok(r.suggestions.some((s) => s.id === id), `${id} in the top 5`);
  for (const id of ['input-validation', 'backups', 'ci-with-tests', 'dependency-vetting']) {
    assert.ok(order.indexOf(id) !== -1 && order.indexOf(id) < 12, `${id} is at ${order.indexOf(id) + 1} of ${order.join(', ')}`);
  }
  assert.ok(!order.some((id) => byId.get(id)?.data.group === 'llm-agent-safety'), 'no LLM concerns without an LLM in the stack');

  const withModel = rank(t, { ...SAAS, stack: ['typescript', 'llm'] });
  assert.deepEqual([...withModel.suggestions, ...withModel.more].filter((s) => s.group === 'llm-agent-safety').map((s) => s.id).sort(),
    ['llm-evals', 'llm-tool-permissions', 'llm-untrusted-input']);
});

/**
 * A repository around a model, with the given files.
 * @param {import('node:test').TestContext} t @param {Record<string, string>} files
 */
function repo(t, files) {
  const visionDir = makeVisionDir(t, toFiles(baseModel()));
  const root = dirname(visionDir);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  const ctx = detectContext(visionDir, { now: new Date(T) });
  return async (/** @type {string} */ id) => {
    const concern = byId.get(id);
    assert.ok(concern, id);
    return detectConcern(concern, ctx);
  };
}

test('the shipped patterns find the practice in a careful repository', async (t) => {
  const detect = repo(t, {
    '.gitignore': 'node_modules\n.env\n',
    '.env.example': 'DATABASE_URL=\n',
    'package.json': JSON.stringify({
      dependencies: { zod: '^4', pino: '^9', 'next-auth': '^5', 'express-rate-limit': '^7', helmet: '^8' },
      devDependencies: { '@faker-js/faker': '^9', '@axe-core/playwright': '^4', '@playwright/test': '^1' },
    }, null, 2),
    '.github/workflows/ci.yml': 'jobs:\n  test:\n    steps:\n      - run: npm audit --audit-level=high\n      - run: npx eslint .\n      - run: npm test\n      - run: npx playwright test\n',
    '.github/dependabot.yml': 'version: 2\n',
    'Dockerfile': 'FROM node:24\n',
    'AGENTS.md': 'Run `npm test` before you finish.\n',
    'README.md': '# App\n\n## Getting started\n\nnpm install\n',
    'tsconfig.json': '{}\n',
    'playwright.config.ts': 'export default {};\n',
    'prisma/migrations/20261201_init/migration.sql': 'CREATE TABLE users (id text, team_id text);\n',
    'src/server.ts': "app.use(rateLimit({ windowMs: 60_000 }));\nconst port = process.env.PORT;\nconst teamId = req.user.teamId;\n",
    'src/server.test.ts': "test('starts', () => {});\n",
    'src/App.tsx': 'export const App = () => <main><button type="button">Go</button><img src="logo.png" alt="Logo" /></main>;\n',
    'src/styles.css': ':root {\n  --color-brand: #0a7;\n}\n',
  });
  const handled = [
    'no-committed-secrets', 'no-real-personal-data', 'auth-tenancy', 'data-model-migrations', 'semantic-html', 'design-tokens', 'accessibility',
    'input-validation', 'dependency-vetting', 'security-headers', 'rate-limiting', 'automated-tests', 'e2e-tests', 'lint-and-types',
    'run-instructions', 'ci-with-tests', 'deploy-automation', 'observability', 'config-in-env',
  ];
  for (const id of handled) {
    const found = await detect(id);
    assert.ok(found.handled, `${id}:\n${found.results.map((r) => `  ${r.type} ${r.state} ${r.confidence}: ${r.evidence[0]}`).join('\n')}`);
  }
});

test('the shipped patterns find cases of the practice missing, which outweigh what is in place', async (t) => {
  // Built here, so that this file holds none of the strings the library looks for.
  const key = `${'AKIA'}${'Q'.repeat(16)}`;
  const detect = repo(t, {
    '.gitignore': '.env\n',
    'src/config.ts': `export const awsKey = '${key}';\n`,
    'src/db.ts': `export const find = (id) => db.query("SELECT * FROM users WHERE id = ${'"'} + id);\n`,
    'src/report.py': `cursor.execute(${'f'}"SELECT * FROM t WHERE id = {x}")\n`,
    'src/admin.ts': `try { purge(); } catch (e) {${'}'}\n`,
    'src/job.py': `try:\n    run()\nexcept Exception: ${'pass'}\n`,
    'src/App.tsx': 'export const App = () => <main><div onClick={go}>Go</div><img src="logo.png" /></main>;\n',
    'fixtures/users.csv': `name,email\nJane,${'jane.doe'}@gmail.com\n`,
    'package.json': JSON.stringify({ dependencies: { zod: '^4' }, devDependencies: { '@faker-js/faker': '^9', 'jest-axe': '^9' } }, null, 2),
  });
  /** @type {Record<string, RegExp>} */
  const cases = {
    'no-committed-secrets': /^src\/config\.ts:1:/,
    'input-validation': /^src\/(db\.ts|report\.py):1:/,
    'error-handling-policy': /^src\/(admin\.ts:1|job\.py:3):/,
    'semantic-html': /^src\/App\.tsx:1:.*onClick/,
    accessibility: /^src\/App\.tsx:1:.*<img/,
    'no-real-personal-data': /^fixtures\/users\.csv:2:/,
  };
  for (const [id, where] of Object.entries(cases)) {
    const found = await detect(id);
    const against = counterExample(found.results);
    assert.equal(found.handled, false, `${id} is not handled`);
    assert.match(against?.evidence[0] ?? '', where, id);
  }
  // Both SQL lines are found: the JavaScript concatenation and the Python f-string.
  assert.equal(counterExample((await detect('input-validation')).results)?.evidence.length, 2);
});
