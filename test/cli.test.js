// @ts-check
// T0.1 acceptance: the CLI exists and `--help` shows the whole planned interface
// (docs/design.md §7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeVisionDir } from './helpers.js';
import { formatTemplate, loadTemplates } from '../skills/vision-ide/scripts/commands/templates.js';
import { applyPatch } from '../skills/vision-ide/scripts/lib/patch.js';
import { QUESTION } from '../skills/vision-ide/scripts/lib/schema.js';
import { parseYamlMap } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { COMMANDS } from '../skills/vision-ide/scripts/vision-ide.mjs';

const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));

/** @param {string[]} args */
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

// The interface from docs/design.md §7. Changing it means changing the design first.
const PLANNED = [
  'init', 'serve', 'stop', 'status', 'listen', 'pending', 'ack', 'say', 'chat', 'wait', 'notify',
  'patch', 'validate', 'lint', 'archive', 'workflow', 'next', 'answer', 'research', 'concerns', 'detect',
  'templates', 'render-context',
  'scan', 'progress', 'issues', 'stage', 'branch', 'guard', 'review', 'away', 'statusline',
];

test('the command table matches the planned interface', () => {
  assert.deepEqual(COMMANDS.map((c) => c.name).sort(), [...PLANNED].sort());
});

test('--help lists every planned subcommand and exits 0', () => {
  const r = run('--help');
  assert.equal(r.status, 0, r.stderr);
  for (const name of PLANNED) {
    assert.match(r.stdout, new RegExp(`^  ${name}\\b`, 'm'), `--help is missing "${name}"`);
  }
});

test('no arguments behaves like --help', () => {
  const r = run();
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^Commands:$/m);
});

test('--version prints the skill version', () => {
  const pkgUrl = new URL('../skills/vision-ide/package.json', import.meta.url);
  const { version } = JSON.parse(readFileSync(pkgUrl, 'utf8'));
  const r = run('--version');
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), version);
});

test('an unknown command exits 1 with a hint', () => {
  const r = run('frobnicate');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown command "frobnicate"/);
});

test('templates: the list, one in full, and an unknown name', () => {
  assert.match(run('templates').stdout, /^text-options: .+\n$/);
  const one = run('templates', 'text-options');
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /^ {2}options\[\]\.ratings: .*lower is better/m);
  assert.doesNotMatch(one.stdout, /\{\s*["']/, "Claude Code can't check a command with these");
  const none = run('templates', 'nope');
  assert.equal(none.status, 1);
  assert.match(none.stderr, /there is no template "nope" \(there are: text-options\)/);
});

test('templates: every field exists in the schema, and the example goes through patch', async (t) => {
  for (const template of loadTemplates().values()) {
    const fields = /** @type {any} */ (QUESTION.fields);
    for (const name of Object.keys(template.fields)) {
      const [field, inner] = name.split('[].');
      assert.ok(inner ? fields[field]?.of?.fields?.[inner] : fields[field], `${template.id}: ${name}`);
    }
    const example = formatTemplate(template).split('As a patch:\n')[1];
    const result = await applyPatch(makeVisionDir(t, { 'README.md': '# x\n' }), parseYamlMap(example));
    assert.ok(result.ok, JSON.stringify(result.errors));
  }
});

test('importing the CLI module does not run it', async () => {
  // If the main guard were missing, importing above would have printed help or exited.
  const mod = await import('../skills/vision-ide/scripts/vision-ide.mjs');
  assert.equal(typeof mod.main, 'function');
});
