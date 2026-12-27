// @ts-check
// T2.9: the caring moments, run without an agent on the eval fixture
// evals/fixtures/prototype-with-model (design §8.3). A declined concern stays quiet until
// its trigger fires; a profile change says so and brings it back, past the top five, with
// the old reason; a suggestion already asked is asked again, not stored twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cli } from './server-helpers.js';

const FIXTURE = fileURLToPath(new URL('../evals/fixtures/prototype-with-model', import.meta.url));
const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));
const E2E = 'd-20261105-k7m2';

/** A copy of the fixture, deleted when the test ends. @param {import('node:test').TestContext} t */
function copy(t) {
  const root = join(mkdtempSync(join(tmpdir(), 'vision-ide-caring-')), 'tally');
  t.after(() => rmSync(join(root, '..'), { recursive: true, force: true }));
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

/** @param {string} root @param {string} yaml */
const patch = (root, yaml) => spawnSync(process.execPath, [CLI, 'patch', '--dir', root], { input: yaml, encoding: 'utf8' });

test('the fixture is valid, and a review of the prototype does not bring back the declined e2e tests', () => {
  const v = cli('validate', '--dir', FIXTURE);
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /^validate: ok \(3 system \+ 6 work nodes, 4 records\)$/m);
  const r = cli('concerns', '--moment', 'review', '--dir', FIXTURE);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /e2e-tests/);
  assert.match(r.stdout, /^Concerns to raise \(moment review\): [12]\n/, 'a prototype hears about two things at most');
});

test('a profile change prints the hint, and e2e-tests comes back past the top five, with the old reason', (t) => {
  const root = copy(t);
  const p = patch(root, 'ops:\n  - op: update\n    kind: profile\n    set:\n      ambition: product\n      audience: public\n');
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^hint {2}the profile changed \(ambition prototype → product, audience me → public\): check the concerns again with vision-ide workflow concern-check, moment profile-change\. Back for another look: e2e-tests \(declined in d-20261105-k7m2\)$/m);

  const r = cli('concerns', '--moment', 'profile-change', '--dir', root);
  assert.equal(r.status, 0, r.stderr);
  const items = r.stdout.split('\n').filter((l) => /^\d+\. /.test(l));
  assert.ok(items.length > 5, 'five new concerns, and the one that is back');
  assert.match(items[items.length - 1], new RegExp(`^\\d+\\. e2e-tests \\(low, score 2\\.5\\): BACK: declined in ${E2E} \\("A prototype for me and a few friends: clicking through it b…"\\); the profile now has ambition is product\\.`));
  assert.equal(items.slice(0, 4).filter((l) => /one-way/.test(l)).length, 4, 'one-way doors still come first');
});

test('no hint when the profile is first created or only the vision changes', (t) => {
  const root = copy(t);
  const body = patch(root, 'ops:\n  - op: update\n    kind: profile\n    body: |\n      A habit tracker for me and my friends.\n');
  assert.equal(body.status, 0, body.stderr);
  assert.doesNotMatch(body.stdout, /^hint/m);
  const check = patch(root, 'ops:\n  - op: update\n    kind: profile\n    set:\n      lifespan: years\n');
  assert.match(check.stdout, /^hint {2}the profile changed \(lifespan months → years\): check the concerns again[^.]*$/m, 'nothing is back');

  const fresh = join(mkdtempSync(join(tmpdir(), 'vision-ide-caring-')), 'new');
  t.after(() => rmSync(join(fresh, '..'), { recursive: true, force: true }));
  cpSync(FIXTURE, fresh, { recursive: true, filter: (src) => !src.endsWith('project.md') });
  const created = patch(fresh, 'ops:\n  - op: create\n    kind: profile\n    set:\n      ambition: product\n    body: |\n      Tally.\n');
  assert.equal(created.status, 0, created.stderr);
  assert.doesNotMatch(created.stdout, /^hint/m, 'init runs its own concern check');
});

test('a suggestion already asked is marked, so the next check asks it again instead of storing a second', (t) => {
  const root = copy(t);
  const p = patch(root, [
    'ops:',
    '  - op: create',
    '    kind: question',
    '    set:',
    '      source: concern:no-real-personal-data',
    '      prompt: Keep real personal data out of the demo?',
    '      options:',
    '        - key: accept',
    '          label: Generated data only',
    '        - key: decline',
    '          label: Not now',
    '',
  ].join('\n'));
  assert.equal(p.status, 0, p.stderr);
  const id = /wrote {3}questions\/(q-\d{8}-[0-9a-z]{4})-/.exec(p.stdout)?.[1];
  assert.ok(id, p.stdout);
  const r = cli('concerns', '--moment', 'review', '--dir', root);
  assert.match(r.stdout, new RegExp(`no-real-personal-data .* Asked already in ${id}: ask it again, not a second time\\.`));
});
