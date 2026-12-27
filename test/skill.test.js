// @ts-check
// SKILL.md and its references stay true to the CLI (design §11, §12, §14; G16, G19): the
// frontmatter pre-approves only the CLI, every `vi` command the skill names exists and is
// built, the budgets hold, no example is a command Claude Code can't check, and the
// data-model reference names every schema field and its example patch applies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPatch } from '../skills/vision-ide/scripts/lib/patch.js';
import { DECISION, NODE, NODE_TYPE, CHAPTER, PROFILE, QUESTION, RESEARCH, SCHEMAS } from '../skills/vision-ide/scripts/lib/schema.js';
import { parseFrontmatterDoc, parseYamlMap, parseYamlValue } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { COMMANDS } from '../skills/vision-ide/scripts/vision-ide.mjs';
import { makeVisionDir } from './helpers.js';

const SKILL_DIR = fileURLToPath(new URL('../skills/vision-ide/', import.meta.url));
const skillText = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8');
const skill = parseFrontmatterDoc(skillText, 'SKILL.md');
const dataModel = readFileSync(join(SKILL_DIR, 'references', 'data-model.md'), 'utf8');
/** Every reference, by file name: the ones SKILL.md names and the workflows' own. */
const references = Object.fromEntries(readdirSync(join(SKILL_DIR, 'references')).filter((f) => f.endsWith('.md')).sort()
  .map((f) => [f, readFileSync(join(SKILL_DIR, 'references', f), 'utf8')]));
const CLI_FORM = 'node "${CLAUDE_SKILL_DIR}/scripts/vision-ide.mjs"';

test('frontmatter: name, description, the one pre-approved command, no hooks', () => {
  const d = /** @type {any} */ (skill.data);
  assert.equal(d.name, 'vision-ide');
  assert.ok(d.description.length <= 1024, `description is ${d.description.length} characters`);
  assert.match(d.description, /Not for image analysis/);
  assert.deepEqual(d['allowed-tools'], [`Bash(${CLI_FORM} *)`], 'only the CLI is pre-approved (G19)');

  // A skill hook can't name the skill's folder and is removed on /clear; the banner hook
  // goes into .claude/settings.local.json instead (init --settings, test/init.test.js).
  assert.equal(d.hooks, undefined);
});

test("no example in SKILL.md or a reference holds `{` and a quote: Claude Code can't check such a command and always asks", () => {
  for (const [file, text] of [['SKILL.md', skillText], ...Object.entries(references)]) {
    for (const block of text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)) {
      assert.doesNotMatch(block[1], /\{\s*["']/, `${file}: ${block[1].slice(0, 60)}`);
    }
  }
});

test('the body defines vi as the pre-approved form, and names only commands that are built', () => {
  assert.ok(skill.body.includes(`\`vi\` stands for \`${CLI_FORM}\``));
  const named = new Set([...skill.body.matchAll(/`vi ([a-z-]+)/g)].map((m) => m[1]));
  const built = new Set(COMMANDS.filter((c) => c.run).map((c) => c.name));
  assert.deepEqual([...named].filter((n) => !built.has(n)), []);
  for (const name of ['init', 'serve', 'status', 'listen', 'pending', 'ack', 'say', 'patch']) assert.ok(named.has(name), name);
});

test('budgets: SKILL.md ≤ 250 lines, each reference ≤ 300 lines, and every reference exists', () => {
  assert.ok(skillText.split('\n').length <= 250, `SKILL.md has ${skillText.split('\n').length} lines`);
  const refs = [...skillText.matchAll(/references\/([a-z-]+\.md)/g)].map((m) => m[1]);
  assert.ok(refs.length > 0);
  for (const ref of refs) assert.ok(existsSync(join(SKILL_DIR, 'references', ref)), `${ref} exists`);
  for (const [ref, text] of Object.entries(references)) assert.ok(text.split('\n').length <= 300, `${ref} ≤ 300 lines`);
});

test('the data-model reference names every field and every allowed value of the schemas', () => {
  for (const kind of Object.keys(SCHEMAS)) assert.ok(kind === 'node' || dataModel.includes(kind), kind);
  // Question templates other than text-options arrive in Phase 3 (design §10); the
  // reference names them when they exist.
  const later = new Set(['visual-options', 'tradeoff-matrix', 'architecture-diff', 'flow', 'explainer', 'prototype']);
  /** @type {string[]} */
  const missing = [];
  for (const schema of [NODE, DECISION, QUESTION, RESEARCH, PROFILE, NODE_TYPE, CHAPTER]) {
    for (const [field, spec] of Object.entries(schema.fields)) {
      if (['id', 'graph', 'created', 'answer', 'decision'].includes(field) && !dataModel.includes(`\`${field}\``)) {
        continue; // managed by patch or the server, or implied by the folder
      }
      if (!dataModel.includes(`\`${field}\``)) missing.push(`${schema.kind}.${field}`);
      for (const value of spec.values ?? []) {
        if (!later.has(value) && !dataModel.includes(`\`${value}\``)) missing.push(`${schema.kind}.${field} = ${value}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("the data-model reference's example patch applies to a new project", async (t) => {
  const example = /vi patch <<'EOF'\n([\s\S]*?)\nEOF/.exec(dataModel);
  assert.ok(example);
  const visionDir = makeVisionDir(t, { 'README.md': '# x\n' });
  const result = await applyPatch(visionDir, parseYamlMap(example[1]));
  assert.ok(result.ok, JSON.stringify(result.errors));
  assert.equal(result.wrote.length, 3);
});

/** The expand-node example breaks down a billing node: the map it needs, made by first-graphs. */
const BILLING = `ops:
  - {op: create, kind: node, graph: system, id: web, set: {title: Web app, status: sketched, summary: The app.}}
  - {op: create, kind: node, graph: system, id: api, set: {title: API, status: sketched, summary: The API.}}
  - {op: create, kind: node, graph: system, id: db, set: {title: Database, status: sketched, summary: The data.}}
  - {op: create, kind: node, graph: work, id: billing, set: {title: Billing, status: sketched, summary: Paid plans., type: task, mode: hitl}}
`;

test("the workflows' example patches apply after the data model's, and the answer examples are valid rounds", async (t) => {
  const visionDir = makeVisionDir(t, { 'README.md': '# x\n' });
  const examples = ['data-model.md', 'init.md', 'grill.md', 'concern-check.md', 'BILLING', 'expand-node.md', 'adopt.md', 'align.md']
    .flatMap((f) => (f === 'BILLING' ? [[f, BILLING]] : [...references[f].matchAll(/vi patch <<'EOF'\n([\s\S]*?)\nEOF/g)].map((m) => [f, m[1]])));
  assert.equal(examples.length, 9);
  for (const [file, yaml] of examples) {
    const result = await applyPatch(visionDir, parseYamlMap(yaml));
    assert.ok(result.ok, `${file}: ${JSON.stringify(result.errors)}`);
  }
  for (const [file, count] of /** @type {[string, number][]} */ ([['grill.md', 3], ['concern-check.md', 2]])) {
    const round = /vi answer <<'EOF'\n([\s\S]*?)\nEOF/.exec(references[file]);
    assert.ok(round, file);
    const answers = /** @type {any[]} */ (parseYamlValue(round[1]));
    assert.ok(Array.isArray(answers) && answers.length === count, file);
    for (const a of answers) {
      assert.deepEqual(Object.keys(a).filter((k) => !['question', 'choice', 'note', 'revisit'].includes(k)), []);
      if ('revisit' in a) assert.ok(a.revisit === 'never' || (a.revisit && typeof a.revisit === 'object' && !Array.isArray(a.revisit)), 'revisit is a map or never');
      if (file === 'concern-check.md') assert.ok(['accept', 'decline'].includes(a.choice), 'a suggestion is accepted or declined');
    }
  }
});
