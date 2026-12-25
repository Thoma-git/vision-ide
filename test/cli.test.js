// @ts-check
// T0.1 acceptance: the CLI exists and `--help` shows the whole planned interface
// (docs/design.md §7), even before the commands are built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from '../skills/vision-ide/scripts/vision-ide.mjs';

const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));

/** @param {string[]} args */
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

// The interface from docs/design.md §7. Changing it means changing the design first.
const PLANNED = [
  'init', 'serve', 'stop', 'status', 'listen', 'pending', 'ack', 'say', 'chat', 'wait', 'notify',
  'patch', 'validate', 'lint', 'archive', 'workflow', 'next', 'answer', 'research', 'concerns', 'detect',
  'templates', 'render-context',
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

test('a planned but unbuilt command exits 2 and names its task', () => {
  const unbuilt = COMMANDS.find((c) => !c.run);
  assert.ok(unbuilt, 'expected at least one unbuilt command in T0.1');
  const r = run(unbuilt.name);
  assert.equal(r.status, 2);
  assert.match(r.stderr, new RegExp(`planned in task ${unbuilt.task}`));
});

test('importing the CLI module does not run it', async () => {
  // If the main guard were missing, importing above would have printed help or exited.
  const mod = await import('../skills/vision-ide/scripts/vision-ide.mjs');
  assert.equal(typeof mod.main, 'function');
});
