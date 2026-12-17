// @ts-check
// T2.2 acceptance (docs/plan.md): a project file replaces the shipped concern; a disabled
// concern disappears from the loaded set, and one that names no decision is a validate
// error; the detector parameters are checked per type; a project concern is created and
// deleted through patch (design §8.1–8.2; G21, G22).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConcerns, shippedConcernProblems, shippedConcerns } from '../skills/vision-ide/scripts/lib/concerns.js';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { applyPatch } from '../skills/vision-ide/scripts/lib/patch.js';
import { CONCERN } from '../skills/vision-ide/scripts/lib/schema.js';
import { checkConcernData, validateIndex } from '../skills/vision-ide/scripts/lib/validate.js';
import { SKILL_DIR } from '../skills/vision-ide/scripts/lib/workflows.js';
import { serializeYamlFile } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, CON, DEC, toFiles } from './model.js';

/** @param {Record<string, unknown>} [over] @returns {Record<string, any>} a complete, valid concern */
const concern = (over = {}) => ({
  id: 'unit-tests', title: 'Unit tests', group: 'quality', applies_when: { ambition: ['personal-tool', 'product', 'production'] },
  severity: 'medium', severity_when: [{ when: { lifespan: ['years'] }, severity: 'high' }],
  cost_now: 'low', retrofit_cost: 'high', reversibility: 'two-way', skip_risk: "Regressions go unnoticed; agents can't check their own changes.",
  when_to_raise: ['init', 'preflight'], sources: ['Testing Trophy (Kent C. Dodds)'],
  detectors: [{ type: 'file_exists', path: 'vitest.config.*|jest.config.*' }, { type: 'ci_step', matches: 'test' }],
  ...over,
});
/** @param {Record<string, unknown>} data */
const yaml = (data) => serializeYamlFile(data, CONCERN);

/**
 * A skill folder with this concern library, and the real workflows.
 * @param {import('node:test').TestContext} t @param {Record<string, unknown>[]} concerns
 */
function skillWith(t, concerns) {
  const dir = mkdtempSync(join(tmpdir(), 'vision-ide-skill-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const sub of ['workflows', 'references']) cpSync(join(SKILL_DIR, sub), join(dir, sub), { recursive: true });
  mkdirSync(join(dir, 'concerns'));
  for (const c of concerns) writeFileSync(join(dir, 'concerns', `${c.id}.yaml`), yaml(c));
  return dir;
}

/** @param {Record<string, unknown>} data @returns {string[]} */
function issuesOf(data) {
  /** @type {string[]} */
  const out = [];
  checkConcernData(data, (rule, message) => out.push(`[${rule}] ${message}`));
  return out;
}

// ---- the library -------------------------------------------------------------------------

test('the shipped library reads, every concern is valid, and none runs a command (G21)', () => {
  assert.deepEqual(shippedConcernProblems(), []);
  for (const c of shippedConcerns()) {
    assert.equal(c.file, `concerns/${c.id}.yaml`);
    assert.deepEqual(issuesOf(c.data), [], c.id);
    // Even `npm test` runs what the repo defines; the shipped concerns use other detectors.
    const types = /** @type {any[]} */ (c.data.detectors ?? []).map((d) => d.type);
    assert.ok(!types.includes('command_passes'), `${c.id} runs a command`);
  }
  assert.ok(existsSync(join(SKILL_DIR, 'concerns')));
});

test('a project file replaces the shipped concern as a whole, adds new ones, and turns one off with its decision', (t) => {
  const skillDir = skillWith(t, [
    concern(),
    concern({ id: 'e2e-tests', title: 'End-to-end tests' }),
    concern({ id: 'no-committed-secrets', title: 'No committed secrets', group: 'security', severity: 'critical' }),
  ]);
  const visionDir = makeVisionDir(t, {
    ...toFiles(baseModel()),
    'concerns/unit-tests.yaml': yaml(concern({ title: 'Unit tests for the parser only', severity: 'low', severity_when: undefined })),
    'concerns/e2e-tests.yaml': yaml({ id: 'e2e-tests', enabled: false, decision: DEC }),
  });
  const index = buildIndex(visionDir);
  const result = validateIndex(index, { skillDir });
  assert.deepEqual([...result.errors, ...result.warnings], []);

  const { active, disabled } = loadConcerns(index, skillDir);
  assert.deepEqual([...active.keys()], ['no-committed-secrets', 'rate-limiting', 'unit-tests']);
  assert.deepEqual([...disabled.values()], [{ id: 'e2e-tests', file: 'concerns/e2e-tests.yaml', decision: DEC, source: 'project' }]);

  const unit = active.get('unit-tests');
  assert.equal(unit?.source, 'project');
  assert.equal(unit?.replaces, true);
  assert.equal(unit?.data.severity, 'low');
  assert.equal(unit?.data.severity_when, undefined, 'replaced as a whole: nothing of the shipped file is merged in');
  assert.equal(active.get('rate-limiting')?.replaces, false, 'a concern of the project\'s own');
  assert.equal(active.get('no-committed-secrets')?.source, 'shipped');
  assert.equal(loadConcerns(null, skillDir).active.size, 3, 'outside a project: the shipped library');
});

test('turning a concern off: the decision must exist; turning off an unknown one is a warning', (t) => {
  const skillDir = skillWith(t, [concern()]);
  /** @param {Record<string, unknown>} stub */
  const check = (stub) => {
    const index = buildIndex(makeVisionDir(t, { ...toFiles(baseModel()), 'concerns/unit-tests.yaml': yaml(stub) }));
    const r = validateIndex(index, { skillDir });
    return [...r.errors, ...r.warnings].map((i) => `${i.severity} [${i.rule}] ${i.message}`);
  };
  assert.deepEqual(check({ id: 'unit-tests', enabled: false, decision: DEC }), []);
  assert.deepEqual(check({ id: 'unit-tests', enabled: false }), [
    'error [disabled-without-decision] turning "unit-tests" off needs the decision that says why (decision: d-…); record it first',
  ]);
  assert.deepEqual(check({ id: 'unit-tests', enabled: false, decision: 'd-20261217-zzzz' }), [
    'error [dangling-ref] decision "d-20261217-zzzz": there is no such decision',
  ]);
  assert.deepEqual(check({ id: 'unit-test', enabled: false, decision: DEC }), [
    'error [filename-mismatch] a concern file must be named after its id: unit-test.yaml',
    'warning [unknown-concern] the skill has no concern "unit-test" to turn off; check the id',
  ]);
});

// ---- the checks on one file ---------------------------------------------------------------------

test('a concern needs its ranking fields; a file that turns one off needs only id and decision', () => {
  assert.deepEqual(issuesOf(concern()), []);
  assert.deepEqual(issuesOf({ id: 'unit-tests', enabled: false, decision: DEC }), []);
  assert.deepEqual(issuesOf({ id: 'unit-tests', title: 'Unit tests' }).map((i) => i.replace(/ is required$/, '')), [
    '[missing-field] group', '[missing-field] severity', '[missing-field] cost_now', '[missing-field] retrofit_cost',
    '[missing-field] reversibility', '[missing-field] skip_risk', '[missing-field] when_to_raise',
  ]);
  assert.deepEqual(issuesOf(concern({ severity: 'severe', when_to_raise: ['lunch'], reversibility: 'maybe' })), [
    '[bad-enum] severity "severe" must be one of: low, medium, high, critical',
    '[bad-enum] reversibility "maybe" must be one of: one-way, two-way',
    '[bad-enum] when_to_raise[0] "lunch" must be one of: init, profile-change, expand, preflight, postflight, review',
  ]);
});

test('applies_when and severity_when name profile dimensions and their values', () => {
  assert.deepEqual(issuesOf(concern({ applies_when: { ambition: ['enterprise'], colour: ['red'], stack: ['react'] } })), [
    '[bad-enum] applies_when.ambition[0] "enterprise" must be one of: throwaway, prototype, personal-tool, product, production',
    '[unknown-key] unknown field "applies_when.colour" (fields of your own must start with "x-")',
  ]);
  assert.deepEqual(issuesOf(concern({ applies_when: { lifespan: 'years' } })), ['[wrong-type] applies_when.lifespan must be a list']);
  assert.deepEqual(issuesOf(concern({ severity_when: [{ when: { audience: ['everyone'] }, severity: 'high' }, { severity: 'low' }] })), [
    '[bad-enum] severity_when[0].when.audience[0] "everyone" must be one of: me, team, public',
    '[missing-field] severity_when[1].when is required',
  ]);
});

test('each detector type takes its own parameters, and its patterns must compile', () => {
  /** @param {unknown[]} detectors */
  const dets = (detectors) => issuesOf(concern({ detectors }));
  assert.deepEqual(dets([
    { type: 'file_exists', path: 'Dockerfile' },
    { type: 'config_contains', file: 'package.json', pattern: '"test":' },
    { type: 'ci_step', matches: 'npm (run )?test' },
    { type: 'code_pattern', glob: 'src/**/*.ts', pattern: 'eval\\(', expect: 'absent' },
    { type: 'command_passes', cmd: 'npm audit --omit=dev', timeout: 60 },
    { type: 'graph_check', rule: 'code-leaves-have-test-done-when' },
    { type: 'decision_exists' },
    { type: 'reviewer_rubric', rubric: 'The threat model names the assets, the attackers and the mitigations.' },
  ]), []);
  assert.deepEqual(dets([
    { type: 'file_exist', path: 'x' },
    { path: 'x' },
    { type: 'file_exists' },
    { type: 'ci_step', matches: 'test', path: 'x' },
    { type: 'decision_exists', concern: 'x' },
    { type: 'code_pattern', glob: '**/*.js', pattern: '(?i)password' },
    { type: 'command_passes', cmd: 'make check', timeout: 0 },
    'file_exists',
  ]), [
    '[wrong-type] detectors[7] must be a map ({key: value})',
    '[bad-enum] detectors[0].type "file_exist" must be one of: file_exists, config_contains, ci_step, code_pattern, command_passes, graph_check, decision_exists, reviewer_rubric',
    '[missing-field] detectors[1].type is required',
    '[missing-field] detectors[2].path is required',
    '[unknown-key] unknown field "detectors[3].path" (fields of your own must start with "x-")',
    '[unknown-key] unknown field "detectors[4].concern" (fields of your own must start with "x-")',
    '[bad-pattern] detectors[5].pattern is not a regular expression JavaScript can read: Invalid regular expression: /(?i)password/: Invalid group',
    '[out-of-range] detectors[6].timeout is 0; it must be between 1 and 600',
  ]);
});

// ---- files and patch ---------------------------------------------------------------------------

test('the canonical file: block maps for the profile match, one line per detector and per override', () => {
  assert.equal(yaml(concern()), [
    'id: unit-tests',
    'title: Unit tests',
    'group: quality',
    'applies_when:',
    '  ambition: [personal-tool, product, production]',
    'severity: medium',
    'severity_when:',
    '  - {when: {lifespan: [years]}, severity: high}',
    'cost_now: low',
    'retrofit_cost: high',
    'reversibility: two-way',
    "skip_risk: Regressions go unnoticed; agents can't check their own changes.",
    'when_to_raise: [init, preflight]',
    'sources:',
    '  - Testing Trophy (Kent C. Dodds)',
    'detectors:',
    '  - {type: file_exists, path: vitest.config.*|jest.config.*}',
    '  - {type: ci_step, matches: test}',
    '',
  ].join('\n'));
});

test('patch creates, updates and deletes project concerns; turning one off and its decision go in together', async (t) => {
  const visionDir = makeVisionDir(t, toFiles(baseModel()));
  const created = await applyPatch(visionDir, { ops: [{ op: 'create', kind: 'concern', set: concern() }] });
  assert.ok(created.ok, JSON.stringify(created.errors));
  assert.deepEqual(created.wrote, ['concerns/unit-tests.yaml']);
  assert.equal(readFileSync(join(visionDir, 'concerns', 'unit-tests.yaml'), 'utf8'), yaml(concern()));

  const updated = await applyPatch(visionDir, { ops: [{ op: 'update', kind: 'concern', id: 'unit-tests', set: { severity: 'high' }, add: { when_to_raise: ['review'] } }] });
  assert.ok(updated.ok, JSON.stringify(updated.errors));
  assert.match(readFileSync(join(visionDir, 'concerns', 'unit-tests.yaml'), 'utf8'), /^severity: high\n[\s\S]*^when_to_raise: \[init, preflight, review\]$/m);

  const invalid = await applyPatch(visionDir, { ops: [{ op: 'update', kind: 'concern', id: 'unit-tests', set: { detectors: [{ type: 'file_exists' }] } }] });
  assert.equal(invalid.ok, false);
  assert.match(invalid.errors.map((e) => `${e.file} [${e.rule}]`).join('\n'), /concerns\/unit-tests\.yaml \[missing-field\]/);

  const off = await applyPatch(visionDir, {
    ops: [
      { op: 'create', kind: 'decision', ref: '$d1', set: { title: 'No rate limiting yet', status: 'declined', source: 'chat', concerns: ['rate-limiting'] }, body: 'Nobody can log in yet.' },
      { op: 'delete', kind: 'concern', id: 'rate-limiting' },
      { op: 'create', kind: 'concern', set: { id: 'rate-limiting', enabled: false, decision: '$d1' } },
    ],
  });
  assert.ok(off.ok, JSON.stringify(off.errors));
  const index = buildIndex(visionDir);
  const library = loadConcerns(index);
  assert.equal(library.active.has('rate-limiting'), false);
  assert.equal(library.disabled.get('rate-limiting')?.decision, off.created.$d1);
  assert.equal(readFileSync(join(visionDir, CON), 'utf8'), `id: rate-limiting\nenabled: false\ndecision: ${off.created.$d1}\n`);

  const deleted = await applyPatch(visionDir, { ops: [{ op: 'delete', kind: 'concern', id: 'unit-tests' }] });
  assert.ok(deleted.ok, JSON.stringify(deleted.errors));
  assert.deepEqual(deleted.removed, ['concerns/unit-tests.yaml']);
  assert.equal(loadConcerns(buildIndex(visionDir)).active.has('unit-tests'), false);
});
