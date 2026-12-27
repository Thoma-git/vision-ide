// @ts-check
// `vision-ide init` (design §4.1, §7, §11; G16, G19, G20): .vision-ide/ at the repository
// root, one line each in .gitignore and .gitattributes, the optional permission rule and
// banner hook in .claude/settings.local.json, the optional CLAUDE.md pointer; idempotent,
// and every change is printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GITATTRIBUTES_LINE, GITIGNORE_LINE, POINTER_LINE, README } from '../skills/vision-ide/scripts/commands/init.js';
import { CLI } from './server-helpers.js';

/** @param {import('node:test').TestContext} t @param {boolean} [git] */
function folder(t, git = true) {
  const dir = mkdtempSync(join(tmpdir(), 'vision-ide-init-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (git) mkdirSync(join(dir, '.git'));
  return dir;
}
/** @param {string} cwd @param {...string} args */
const init = (cwd, ...args) => spawnSync(process.execPath, [CLI, 'init', ...args], { cwd, encoding: 'utf8' });
/** @param {string} dir @param {string} file */
const read = (dir, file) => readFileSync(join(dir, file), 'utf8');

test('init in a subfolder of a repo sets up at the root and prints every change', (t) => {
  const root = folder(t);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, '.gitignore'), 'node_modules'); // no final newline
  const r = init(join(root, 'src'));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, [
    `created .vision-ide/README.md in ${root}`,
    `added to .gitignore: ${GITIGNORE_LINE}`,
    `created .gitattributes: ${GITATTRIBUTES_LINE}`,
    'next: vision-ide serve',
    '',
  ].join('\n'));
  assert.equal(read(root, '.vision-ide/README.md'), README);
  assert.equal(read(root, '.gitignore'), `node_modules\n${GITIGNORE_LINE}\n`);
  assert.equal(read(root, '.gitattributes'), `${GITATTRIBUTES_LINE}\n`);
  assert.ok(!existsSync(join(root, 'CLAUDE.md')), 'the pointer only on request');
  assert.ok(!existsSync(join(root, 'src', '.vision-ide')));

  const v = spawnSync(process.execPath, [CLI, 'validate', '--dir', root], { encoding: 'utf8' });
  assert.equal(v.status, 0, v.stdout);
});

test('init again changes nothing; --claude-md adds the pointer once', (t) => {
  const root = folder(t);
  init(root);
  const before = [read(root, '.gitignore'), read(root, '.gitattributes'), read(root, '.vision-ide/README.md')];
  const again = init(root);
  assert.match(again.stdout, /^\.vision-ide\/ is already set up in .*\n\.gitignore already has: .*\n\.gitattributes already has: .*\nnext: vision-ide serve\n$/);
  assert.deepEqual([read(root, '.gitignore'), read(root, '.gitattributes'), read(root, '.vision-ide/README.md')], before);

  writeFileSync(join(root, 'CLAUDE.md'), '# Notes\n');
  assert.match(init(root, '--claude-md').stdout, /added to CLAUDE\.md: - This project is planned with vision-ide/);
  assert.match(init(root, '--claude-md').stdout, /the vision-ide pointer is already in CLAUDE\.md or AGENTS\.md/);
  assert.equal(read(root, 'CLAUDE.md'), `# Notes\n${POINTER_LINE}\n`);
});

test('the pointer goes to AGENTS.md when only that exists; equivalent .gitignore lines count', (t) => {
  const root = folder(t);
  writeFileSync(join(root, 'AGENTS.md'), '# Agents\n');
  writeFileSync(join(root, '.gitignore'), '/.vision-ide/runtime\n');
  const r = init(root, '--claude-md');
  assert.match(r.stdout, /\.gitignore already has/);
  assert.match(r.stdout, /added to AGENTS\.md/);
  assert.ok(!existsSync(join(root, 'CLAUDE.md')));
});

test('outside git, init uses the folder it is given and says code-drift checks need git', (t) => {
  const dir = folder(t, false);
  const r = init(dir);
  assert.equal(r.status, 0);
  assert.ok(existsSync(join(dir, '.vision-ide', 'README.md')));
  assert.match(r.stdout, /not in a git repository; code-drift checks need git/);
});

const SETTINGS = '.claude/settings.local.json';
const RULE = `Bash(node "${CLI}" *)`;
const SKILL = 'Skill(vision-ide)';
const HOOK = { matcher: 'permission_prompt|elicitation_dialog', hooks: [{ type: 'command', command: `node "${CLI}" notify --hook`, timeout: 5 }] };
/** @param {string} root @param {NodeJS.ProcessEnv} [env] */
const status = (root, env) => spawnSync(process.execPath, [CLI, 'status', '--dir', root], { encoding: 'utf8', env }).stdout;

test('init --settings: the allow rule and the banner hook in .claude/settings.local.json, kept out of git', (t) => {
  const root = folder(t, false);
  // A real repository, with no global git config: so that nothing else ignores the file.
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', XDG_CONFIG_HOME: join(root, '.xdg') };
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root, env }).status, 0);
  const run = () => spawnSync(process.execPath, [CLI, 'init', '--settings'], { cwd: root, encoding: 'utf8', env });

  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(read(root, SETTINGS)), { permissions: { allow: [RULE, SKILL] }, hooks: { Notification: [HOOK] } });
  assert.match(r.stdout, /^created \.claude\/settings\.local\.json: vision-ide's own commands, and loading the skill, run without asking/m);
  assert.match(r.stdout, /^kept \.claude\/settings\.local\.json out of git/m);
  assert.equal(spawnSync('git', ['check-ignore', '-q', SETTINGS], { cwd: root, env }).status, 0, 'ignored');
  assert.doesNotMatch(status(root, env), /permissions:/);

  const again = run();
  assert.match(again.stdout, /already lets vision-ide's commands run without asking/);
  assert.doesNotMatch(again.stdout, /out of git/);
  assert.equal(read(root, '.git/info/exclude').split('\n').filter((l) => l === `/${SETTINGS}`).length, 1);
});

test('init --settings keeps the rest of the file, replaces entries for another copy, and leaves a broken file alone', (t) => {
  const root = folder(t);
  assert.equal(init(root).status, 0);
  assert.match(status(root), /^permissions: vision-ide's commands ask before they run here \(vision-ide init --settings stops that\)$/m);

  const old = '/old/place/scripts/vision-ide.mjs';
  const other = { type: 'command', command: 'notify-send hi' };
  const stop = [{ hooks: [{ type: 'command', command: 'true' }] }];
  mkdirSync(join(root, '.claude'));
  writeFileSync(join(root, SETTINGS), JSON.stringify({
    model: 'opus',
    permissions: { allow: ['Bash(npm test)', `Bash(node "${old}" *)`], deny: ['Read(.env)'] },
    hooks: { Notification: [{ ...HOOK, hooks: [{ ...HOOK.hooks[0], command: `node "${old}" notify --hook` }, other] }], Stop: stop },
  }));
  assert.match(status(root), /^permissions: \.claude\/settings\.local\.json allows another copy of vision-ide/m);

  const r = init(root, '--settings');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^updated \.claude\/settings\.local\.json/m);
  assert.deepEqual(JSON.parse(read(root, SETTINGS)), {
    model: 'opus',
    permissions: { allow: ['Bash(npm test)', RULE, SKILL], deny: ['Read(.env)'] },
    hooks: { Notification: [{ matcher: HOOK.matcher, hooks: [other] }, HOOK], Stop: stop },
  });
  assert.doesNotMatch(status(root), /permissions:/);

  // A file from before the Skill rule existed counts as missing, not as another copy.
  writeFileSync(join(root, SETTINGS), JSON.stringify({ permissions: { allow: [RULE] }, hooks: { Notification: [HOOK] } }));
  assert.match(status(root), /^permissions: vision-ide's commands ask before they run here/m);
  assert.equal(init(root, '--settings').status, 0);
  assert.deepEqual(JSON.parse(read(root, SETTINGS)).permissions.allow, [RULE, SKILL]);

  writeFileSync(join(root, SETTINGS), '{ broken');
  const bad = init(root, '--settings');
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^left \.claude\/settings\.local\.json alone: it is not valid JSON/m);
  assert.equal(read(root, SETTINGS), '{ broken');
  assert.match(status(root), /^permissions: \.claude\/settings\.local\.json is not valid JSON/m);
});
