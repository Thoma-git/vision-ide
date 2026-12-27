// @ts-check
// T2.1 acceptance (docs/plan.md): a project override replaces the shipped recipe and
// `vi workflow` marks it; a step that names a missing section fails (this test for the
// shipped recipes, a validate rule for the project's); workflows go through patch like
// everything else (design §9.1; G17).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { applyPatch } from '../skills/vision-ide/scripts/lib/patch.js';
import { WORKFLOW } from '../skills/vision-ide/scripts/lib/schema.js';
import { validateIndex } from '../skills/vision-ide/scripts/lib/validate.js';
import {
  checkSteps, effectiveWorkflows, referenceOf, SKILL_DIR, shippedProblems, shippedWorkflows, splitSections,
} from '../skills/vision-ide/scripts/lib/workflows.js';
import { serializeYamlFile } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, toFiles } from './model.js';
import { cli } from './server-helpers.js';

/** @param {Record<string, unknown>} data */
const workflowFile = (data) => serializeYamlFile(data, WORKFLOW);
/** @param {import('node:test').TestContext} t @param {Record<string, string>} [extra] */
const project = (t, extra = {}) => makeVisionDir(t, { ...toFiles(baseModel()), ...extra });
/** @param {string} visionDir */
const errorsOf = (visionDir) => validateIndex(buildIndex(visionDir)).errors.map((e) => `${e.file} [${e.rule}] ${e.message}`);

// ---- the shipped recipes -----------------------------------------------------------------

test('every shipped recipe reads, is valid, and every step resolves', (t) => {
  assert.deepEqual(shippedProblems(), []);
  const shipped = shippedWorkflows();
  assert.deepEqual(shipped.map((w) => w.id).sort(), ['adapt', 'adopt', 'align', 'away', 'concern-check', 'expand-node', 'grill', 'init', 'research', 'review', 'work']);
  const ids = new Set(shipped.map((w) => w.id));
  for (const wf of shipped) {
    assert.equal(wf.file, `workflows/${wf.id}.yaml`);
    assert.deepEqual(checkSteps(wf.id, wf.data.steps, ids), [], wf.id);
  }
  // As project files they pass validate: the schema, the file names, the steps.
  const files = Object.fromEntries(shipped.map((w) => [w.file, readFileSync(join(SKILL_DIR, w.file), 'utf8')]));
  assert.deepEqual(errorsOf(project(t, files)), []);
});

test("each shipped recipe's reference has no section that no step uses, and no section twice", () => {
  for (const wf of shippedWorkflows()) {
    const text = readFileSync(join(SKILL_DIR, 'references', `${wf.id}.md`), 'utf8');
    const { sections, duplicates } = splitSections(text);
    assert.deepEqual(duplicates, [], wf.id);
    const used = new Set(/** @type {any[]} */ (wf.data.steps).map((s) => String(s.do).slice('builtin/'.length)));
    assert.deepEqual([...sections.keys()].filter((name) => !used.has(name)), [], `${wf.id}: sections no step uses`);
    assert.ok(referenceOf(wf.id)?.intro, `${wf.id}: an intro says what the workflow is for`);
  }
});

test('sections: a heading inside a code fence is not a section', () => {
  const { intro, sections } = splitSections('# t\n\nIntro.\n\n## one\nA\n```\n## not\n```\n## two\nB\n');
  assert.equal(intro, '# t\n\nIntro.');
  assert.deepEqual([...sections.keys()], ['one', 'two']);
  assert.equal(sections.get('one'), '## one\nA\n```\n## not\n```');
});

// ---- vi workflow ---------------------------------------------------------------------------

test('vi workflow lists the workflows; one workflow prints its steps and the sections they use', (t) => {
  const visionDir = project(t);
  const root = dirname(visionDir);
  const list = cli('workflow', '--dir', root);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /^plan-release: user asks to plan a release \(project\)$/m);
  assert.match(list.stdout, /^grill: information you need is missing/m);
  assert.doesNotMatch(list.stdout, /^grill: .*\(project\)$/m);

  const grill = cli('workflow', 'grill', '--dir', root);
  assert.equal(grill.status, 0, grill.stderr);
  assert.match(grill.stdout, /^workflow grill \(shipped\)\nwhen: .*\nsteps:\n {2}1\. frontier\n {2}2\. record\n {2}3\. ask\n {2}4\. answers\n\n# grill/);
  for (const name of ['frontier', 'record', 'ask', 'answers']) assert.match(grill.stdout, new RegExp(`^## ${name}$`, 'm'));

  // A step that names another workflow points at it instead of a section.
  const expand = cli('workflow', 'plan-release', '--dir', root);
  assert.match(expand.stdout, /^workflow plan-release \(project file \.vision-ide\/workflows\/plan-release\.yaml\)$/m);
  assert.match(expand.stdout, /^ {2}1\. context: run the grill workflow here \(vi workflow grill\)$/m);
  assert.match(expand.stdout, /^ {2}2\. propose: run the init workflow here \(vi workflow init\)$/m);

  const missing = cli('workflow', 'nope', '--dir', root);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /there is no workflow "nope" \(there are: adapt, adopt, align, away, concern-check, expand-node, grill, init, plan-release, research, review, work\)/);
});

test('a project file replaces the shipped recipe: the list marks it, and only its steps and sections are printed', (t) => {
  const visionDir = project(t, {
    'workflows/grill.yaml': workflowFile({
      id: 'grill', when: 'before every node is specified',
      steps: [{ id: 'frontier', do: 'builtin/frontier' }, { id: 'ask', do: 'builtin/ask', applies_if: { user_is_around: true } }],
    }),
  });
  const root = dirname(visionDir);
  assert.deepEqual(errorsOf(visionDir), []);
  assert.match(cli('workflow', '--dir', root).stdout, /^grill: before every node is specified \(project\)$/m);

  const out = cli('workflow', 'grill', '--dir', root).stdout;
  assert.match(out, /^workflow grill \(project file \.vision-ide\/workflows\/grill\.yaml, replacing the shipped one\)$/m);
  assert.match(out, /^ {2}2\. ask \[only if user_is_around\]$/m);
  assert.match(out, /^## frontier$/m);
  assert.match(out, /^## ask$/m);
  assert.doesNotMatch(out, /^## (record|answers)$/m, 'sections of dropped steps are left out');

  // The effective set is what the engine sees too.
  const wf = effectiveWorkflows(buildIndex(visionDir)).get('grill');
  assert.equal(wf?.source, 'project');
  assert.equal(wf?.replaces, true);
});

test('validate: a project step must name a section of the shipped reference or another workflow', (t) => {
  /** @param {unknown[]} steps */
  const withSteps = (steps) => project(t, { 'workflows/review.yaml': workflowFile({ id: 'review', when: 'asked for a review', steps }) });
  assert.deepEqual(errorsOf(withSteps([{ id: 'g', do: 'builtin/grill' }])), []);
  assert.deepEqual(errorsOf(withSteps([{ id: 'x', do: 'builtin/frontier' }])), [
    'workflows/review.yaml [unknown-step-target] step 1 (x): builtin/frontier is neither a section "## frontier" of references/review.md nor another workflow',
  ]);
  assert.deepEqual(errorsOf(withSteps([{ id: 'x', do: 'run-tests' }])), [
    'workflows/review.yaml [unknown-step-target] step 1 (x): "do" is builtin/<name> (got "run-tests")',
  ]);
  assert.deepEqual(errorsOf(withSteps([{ id: 'x' }])), ['workflows/review.yaml [missing-do] step 1 (x) needs "do": builtin/<name>']);
  assert.deepEqual(errorsOf(withSteps([{ id: 'x', skills: ['vetted-tester'] }])), [], 'a step of skills alone (Phase 5) needs no do');
  assert.equal(errorsOf(withSteps([{ id: 'x', do: 'builtin/grill', moment: 'lunch' }])).length, 1, 'moments are an enum');
});

// ---- patch -----------------------------------------------------------------------------------

test('patch creates, updates and deletes project workflows; a delete brings the shipped one back', async (t) => {
  const visionDir = project(t);
  const file = join(visionDir, 'workflows', 'init.yaml');
  const steps = [{ id: 'profile', do: 'builtin/profile' }, { id: 'first-graphs', do: 'builtin/first-graphs' }];
  const created = await applyPatch(visionDir, { ops: [{ op: 'create', kind: 'workflow', set: { id: 'init', when: 'a new project', steps } }] });
  assert.ok(created.ok, JSON.stringify(created.errors));
  assert.equal(readFileSync(file, 'utf8'), [
    'id: init',
    'when: a new project',
    'steps:',
    '  - {id: profile, do: builtin/profile}',
    '  - {id: first-graphs, do: builtin/first-graphs}',
    '',
  ].join('\n'));
  assert.match(String(created.hashes['workflows/init.yaml']), /^sha1:/);
  assert.equal(effectiveWorkflows(buildIndex(visionDir)).get('init')?.source, 'project');

  const updated = await applyPatch(visionDir, {
    ops: [{ op: 'update', kind: 'workflow', id: 'init', set: { when: 'a new project, after vi init' } }],
    expect: { 'workflows/init.yaml': String(created.hashes['workflows/init.yaml']) },
  });
  assert.ok(updated.ok, JSON.stringify(updated.errors));
  assert.match(readFileSync(file, 'utf8'), /^when: a new project, after vi init$/m);

  /** @param {unknown} op */
  const rejected = async (op) => {
    const before = readFileSync(file, 'utf8');
    const r = await applyPatch(visionDir, { ops: [op] });
    assert.equal(r.ok, false);
    assert.equal(readFileSync(file, 'utf8'), before);
    return r.errors.map((e) => `[${e.rule}] ${e.message}`).join('\n');
  };
  assert.match(await rejected({ op: 'create', kind: 'workflow', set: { id: 'init', when: 'x', steps } }), /\[exists\] the project already has workflow "init"/);
  assert.match(await rejected({ op: 'update', kind: 'workflow', id: 'init', set: { id: 'start' } }), /"id" can't be changed/);
  assert.match(await rejected({ op: 'update', kind: 'workflow', id: 'init', body: 'notes' }), /plain YAML file and has no "body"/);
  assert.match(await rejected({ op: 'update', kind: 'workflow', id: 'grill', set: { when: 'x' } }), /\[not-found\] the project has no workflow "grill"/);
  assert.match(await rejected({ op: 'create', kind: 'workflow', set: { id: 'Init!', when: 'x', steps } }), /create workflow needs set\.id/);
  assert.match(await rejected({ op: 'update', kind: 'workflow', id: 'init', set: { steps: [{ id: 'x', do: 'builtin/nope' }] } }), /\[unknown-step-target\]/);

  const deleted = await applyPatch(visionDir, { ops: [{ op: 'delete', kind: 'workflow', id: 'init' }] });
  assert.ok(deleted.ok, JSON.stringify(deleted.errors));
  assert.deepEqual(deleted.removed, ['workflows/init.yaml']);
  assert.equal(existsSync(file), false);
  assert.equal(effectiveWorkflows(buildIndex(visionDir)).get('init')?.source, 'shipped');
});

test('status points at the init workflow while the project has no profile', (t) => {
  const root = dirname(makeVisionDir(t, { 'README.md': '# about this folder\n' }));
  const r = cli('status', '--dir', root);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^profile: none yet \(vision-ide workflow init sets up the profile, the vision and the first graphs\)$/m);
  assert.equal(JSON.parse(cli('status', '--json', '--dir', root).stdout).profile, false);
  assert.equal(JSON.parse(cli('status', '--json', '--dir', dirname(project(t))).stdout).profile, true);
});
