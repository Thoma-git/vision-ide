// @ts-check
// VISION §19 / design §16: whose turn it is, moving through a workflow, issues, the scan,
// the guard, branches, away mode, and the page events that belong to them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { failTarget, turnOf, turns } from '../skills/vision-ide/assets/shared/flow.js';
import { DEFAULTS, nextAway, readAway, startAway, writeAway } from '../skills/vision-ide/scripts/lib/away.js';
import { forbidden, guardAnswer } from '../skills/vision-ide/scripts/lib/guard.js';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { checkIssues, mergeIssues, readIssues } from '../skills/vision-ide/scripts/lib/issues.js';
import { loadModel } from '../skills/vision-ide/scripts/lib/model.js';
import { shippedNodeTypes } from '../skills/vision-ide/scripts/lib/node-types.js';
import { applyPatch } from '../skills/vision-ide/scripts/lib/patch.js';
import { findProject } from '../skills/vision-ide/scripts/lib/project.js';
import { applyEvents } from '../skills/vision-ide/scripts/lib/server/mechanical.js';
import { hasContent, survey } from '../skills/vision-ide/scripts/lib/survey.js';
import { makeVisionDir, nodeMd } from './helpers.js';
import { cli, CLI } from './server-helpers.js';

/** @param {string} id @param {Record<string, unknown>} [d] */
const work = (id, d = {}) => nodeMd({ id, title: id, graph: 'work', status: 'sketched', summary: 'Work.', type: 'task', ...d });
const READY = { status: 'ready', touches: ['app'], done_when: [{ cmd: 'true' }], stage: 'plan' };
/** A group with a build, an agent review and a human review, and a decision beside it. */
const files = (/** @type {Record<string, string>} */ more = {}) => ({
  'project.md': '---\nambition: product\n---\nX\n',
  'system/app/node.md': nodeMd({ id: 'app', title: 'App', graph: 'system', status: 'sketched', summary: 'All.', code: ['src/**'], inferred: true }),
  'work/billing/node.md': nodeMd({ id: 'billing', title: 'Billing', graph: 'work', status: 'sketched', summary: 'Paid plans.', branch: 'feat/billing' }),
  'work/billing/a-build/node.md': work('build-it', READY),
  'work/billing/b-check/node.md': work('check-it', { type: 'agent-review', status: 'ready', edges: [{ to: 'build-it', kind: 'depends-on' }] }),
  'work/billing/c-review/node.md': work('review-it', { type: 'human-review', status: 'ready', edges: [{ to: 'check-it', kind: 'depends-on' }] }),
  'work/idea/node.md': work('idea'),
  ...more,
});
/** @param {string} dir @param {string[]} args */
const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
/** @param {import('node:test').TestContext} t @param {Record<string, string>} [more] */
function repo(t, more) {
  const visionDir = makeVisionDir(t, files(more));
  const root = dirname(visionDir);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/app.js'), 'export const a = 1; // TODO: rename a\n');
  writeFileSync(join(root, 'TODO.md'), '# TODO\n\n## Later\n- **Dark mode is missing** (2026): the page\n- [x] done thing\n- plain bullet\n');
  writeFileSync(join(root, '.gitignore'), '.vision-ide/runtime/\n.claude/\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'one');
  return { visionDir, root, vi: (/** @type {string[]} */ ...a) => cli(...a, '--dir', root) };
}
/** @param {string} visionDir */
const model = (visionDir) => loadModel(buildIndex(visionDir));

test('shipped node types: every human stage that starts one runs early, and on_fail goes back', () => {
  assert.deepEqual(shippedNodeTypes().map((t) => t.id), ['task', 'fix', 'research', 'prototype', 'decide', 'agent-review', 'human-review', 'docs']);
  for (const { id, stages } of shippedNodeTypes()) {
    assert.ok(stages[0].who === 'agent' || stages[0].early, id);
    stages.forEach((s, i) => assert.ok(!s.on_fail || stages.findIndex((x) => x.id === s.on_fail) <= i, id));
  }
});

test('whose turn: agent, you, waiting, a running leaf, and an open chapter', (t) => {
  const dir = makeVisionDir(t, files());
  assert.deepEqual(turns(model(dir)), { you: ['idea'], agent: ['build-it'] });
  assert.equal(turnOf(model(dir), 'build-it').label, 'Agent only');
  assert.equal(turnOf(model(dir), 'review-it').who, 'waiting');
  assert.equal(turnOf(model(dir), 'review-it').human, true);
  const m = model(dir);
  assert.equal(turnOf({ ...m, running: { 'build-it': 'in-progress' } }, 'build-it').who, 'running');
  // The chapter covers what the leaf touches.
  const held = turnOf({ ...m, chapters: [/** @type {any} */ ({ id: 'users', status: 'open', covers: ['app'] })] }, 'build-it');
  assert.deepEqual([held.who, held.why], ['waiting', 'users']);
});

test('a failed stage goes back; the third failure without the user goes to the user', () => {
  const { stages } = shippedNodeTypes()[0];
  assert.deepEqual(failTarget(stages, 3, []), { to: 'build', limit: false });
  assert.deepEqual(failTarget(stages, 3, [{ to: 'build' }, { to: 'build' }]), { to: 'build', limit: false });
  assert.deepEqual(failTarget(stages, 3, [{ to: 'build' }, { to: 'plan' }, { to: 'build' }]), { to: 'grill', limit: true });
  assert.deepEqual(failTarget(stages, 3, [{ to: 'build' }, { to: 'build' }, { to: 'grill' }]), { to: 'build', limit: false });
});

test('vi stage: needs the guard and the user\'s words, and walks a node to done', (t) => {
  const { vi, visionDir } = repo(t);
  assert.match(vi('stage', 'idea', 'done').stderr, /Grill is the user's: give their words/);
  assert.match(vi('stage', 'review-it', 'start').stderr, /isn't the agent's to go on with/);
  assert.match(vi('stage', 'build-it', 'start').stderr, /protect the main branch first/);
  assert.equal(vi('guard', 'install').status, 0);
  assert.match(vi('stage', 'build-it', 'done').stderr, /start it first/);
  for (const next of ['Build', 'Test']) {
    assert.equal(vi('stage', 'build-it', 'start').status, 0);
    assert.equal(turnOf(model(visionDir), 'build-it').who, 'running');
    assert.match(vi('stage', 'build-it', 'done').stdout, new RegExp(`next ${next}`));
  }
  assert.equal(vi('stage', 'build-it', 'start').status, 0);
  assert.match(vi('stage', 'build-it', 'fail', '--why', 'a test failed').stdout, /back to Build/);
  assert.match(vi('stage', 'build-it').stdout, /went back test → build: a test failed/);
  for (let i = 0; i < 2; i++) {
    assert.equal(vi('stage', 'build-it', 'start').status, 0);
    assert.equal(vi('stage', 'build-it', 'done').status, 0);
  }
  assert.equal(buildIndex(visionDir).nodes.get('build-it')?.data.status, 'done');
  assert.equal(buildIndex(visionDir).nodes.get('build-it')?.data.stage, undefined);
  assert.equal(vi('validate').status, 0, vi('validate').stdout);
});

test('issues: comments, TODO bullets, once each; dismissed stays away, a fixed one goes', (t) => {
  const { visionDir, root } = repo(t);
  const first = checkIssues(root, visionDir, { github: false });
  assert.deepEqual(first.added.map((i) => i.title).sort(), ['Dark mode is missing', 'TODO: rename a', 'plain bullet']);
  assert.equal(checkIssues(root, visionDir, { github: false }).added.length, 0);
  const id = first.added.find((i) => i.title === 'plain bullet')?.id ?? '';
  assert.equal(cli('issues', 'dismiss', id, '--dir', root).status, 0);
  assert.match(cli('issues', 'map', id, '--node', 'app', '--dir', root).stderr, /no work node "app"/);
  writeFileSync(join(root, 'src/app.js'), 'export const a = 1;\n');
  const second = checkIssues(root, visionDir, { github: false });
  assert.deepEqual([second.added.length, second.dropped], [0, 1]);
  assert.equal(readIssues(visionDir).find((i) => i.id === id)?.status, 'dismissed');
  // All new ones from one file at once; the list groups by file.
  assert.match(cli('issues', '--dir', root).stdout, /\n\S+ \(\d+\)\n  i-/);
  assert.match(cli('issues', 'dismiss', '--from', 'nowhere.md', '--dir', root).stderr, /no new issues from nowhere\.md/);
  // A source that couldn't be read keeps its issues.
  const gh = mergeIssues([], [{ source: 'github', key: '1', title: 'x' }], new Set(['github'])).issues;
  assert.equal(mergeIssues(gh, [], new Set(['docs'])).issues.length, 1);
});

test('the scan: facts, an empty repo, and what changed since the mark', (t) => {
  const { root, vi } = repo(t, { 'work/idea/node.md': work('idea', { docs: ['TODO.md#later'] }) });
  const s = survey(root);
  assert.equal(s.existing, true);
  assert.deepEqual(s.languages.map((l) => l.language), ['JavaScript']);
  assert.equal(vi('scan', '--mark').status, 0);
  assert.match(vi('scan', '--changed').stdout, /^nothing changed/);
  writeFileSync(join(root, 'src/new.js'), 'x\n');
  writeFileSync(join(root, 'TODO.md'), '# TODO\n');
  const out = vi('scan', '--changed').stdout;
  assert.match(out, /- app: 1 file \(src\/new\.js\)/);
  assert.match(out, /the document TODO\.md changed: check idea/);
  assert.equal(hasContent(dirname(makeVisionDir(t, { 'README.md': '# x\n' }))), false);
});

test('the guard refuses main in every ordinary form, and nothing else', () => {
  const on = (/** @type {string} */ now) => ({ main: () => 'main', branch: () => now });
  const no = ['git commit -m x', 'git add . && git commit -m "a; b"', 'git push', 'git push origin main', 'git push origin HEAD:main', 'git push origin feat:refs/heads/main', 'git -C . merge feat', 'gh pr merge 3 --squash', 'gh api repos/a/b/pulls/3/merge -X PUT', 'git switch feat; git switch main && git merge feat', 'bash -c x\ngit push --all', 'git branch -D main', 'git reset --hard HEAD~2', 'git reset --soft feat', 'git checkout -B main feat', 'git switch -C main feat', 'git pull origin feat', 'git fetch . feat:main', 'git push -f origin +main', 'FOO=1 git commit --amend', 'node "/x/vision-ide.mjs" guard remove'];
  for (const c of no) assert.ok(forbidden(c, '/r', on('main')), c);
  const yes = ['git status', 'git pull', 'git pull --ff-only origin main', 'git reset src/a.js', 'git reset --hard', 'git log main', 'git push origin feat/main', 'git switch -c feat && git commit -m x', 'git fetch origin main', 'gh pr create --base main', 'gh pr view 3', 'git merge --abort', 'echo "git push origin main"', "cat <<'EOF'\ngit push origin main\nEOF", 'git diff main...feat'];
  for (const c of yes) assert.equal(forbidden(c, '/r', on('main')), null, c);
  assert.equal(forbidden('git merge main', '/r', on('feat')), null, 'updating a branch from main is fine');
  assert.equal(guardAnswer({ tool_name: 'mcp__github__merge_pull_request' })?.hookSpecificOutput.permissionDecision, 'deny');
});

test('vi guard --hook: answers a real hook call and stays quiet on nonsense', (t) => {
  const { root } = repo(t);
  const hook = (/** @type {string} */ input) => spawnSync(process.execPath, [CLI, 'guard', '--hook'], { encoding: 'utf8', input });
  assert.match(hook(JSON.stringify({ tool_name: 'Bash', cwd: root, tool_input: { command: 'git commit -m x' } })).stdout, /"permissionDecision":"deny"/);
  assert.deepEqual([hook('nope').status, hook('nope').stdout], [0, '']);
});

test('a group\'s branch: its own worktree, commits there only, the plan stays in the main checkout', (t) => {
  const { root, visionDir, vi } = repo(t);
  assert.match(vi('branch', 'idea').stderr, /has no branch/);
  assert.equal(vi('branch', 'billing').status, 0, vi('branch', 'billing').stderr);
  const path = join(visionDir, 'runtime', 'worktrees', 'billing');
  assert.equal(git(path, 'branch', '--show-current'), 'feat/billing');
  assert.equal(findProject(join(path, 'src'))?.root, root);
  assert.match(vi('branch', 'billing', 'commit', '-m', 'x').stderr, /nothing to commit/);
  writeFileSync(join(path, 'src/b.js'), 'b\n');
  assert.match(vi('branch', 'billing', 'commit', '-m', 'Add b').stdout, /Add b/);
  assert.equal(git(root, 'log', '--format=%s', 'main'), 'one');
  assert.equal(git(root, 'log', '--format=%s', 'feat/billing'), 'Add b\none');
  assert.ok(!existsSync(join(root, 'src/b.js')));
  assert.match(vi('branch', 'billing', 'push').stderr, /no remote/);
  assert.match(vi('branch', 'billing', 'close').stderr, /isn't merged yet/);
  git(root, 'merge', '-q', '--no-edit', 'feat/billing');
  assert.match(vi('branch', 'billing', 'status').stdout, /^feat\/billing: merged/);
  assert.equal(vi('branch', 'billing', 'close').status, 0);
  assert.ok(!existsSync(path));
});

test('away: work, stop points, limits, pause, and going past a review only when asked', (t) => {
  const done = { status: 'done', done_when: ['ok'], touches: ['app'] };
  const dir = makeVisionDir(t, files({
    'work/billing/a-build/node.md': work('build-it', done),
    'work/billing/b-check/node.md': work('check-it', { type: 'agent-review', status: 'done', edges: [{ to: 'build-it', kind: 'depends-on' }] }),
    'work/billing/c-review/node.md': work('review-it', { type: 'human-review', status: 'ready', stage: 'review', edges: [{ to: 'check-it', kind: 'depends-on' }] }),
    'work/next/node.md': work('next-up', { ...READY, edges: [{ to: 'billing', kind: 'depends-on' }] }),
    'work/idea/node.md': work('idea', { type: 'decide', stage: 'decide' }),
    'work/zafter/node.md': work('after-idea', { ...READY, edges: [{ to: 'idea', kind: 'depends-on' }] }),
  }));
  const m = model(dir);
  const on = startAway(readAway(dir), {});
  const none = { fresh: false };
  assert.deepEqual(nextAway(m, readAway(dir), none), { do: 'off' });
  assert.match(/** @type {any} */ (nextAway(m, on, none)).reason, /needs you \(2 nodes\)/);
  const going = { ...on, settings: { ...DEFAULTS, mode: /** @type {const} */ ('keep-going') } };
  // Past the review, never past the decision.
  assert.deepEqual(nextAway(m, going, none), { do: 'work', nodes: [{ id: 'next-up', over: ['review-it'] }], busy: [] });
  assert.equal(nextAway(m, { ...going, skipped: { 'next-up': 'risky' } }, none).do, 'finish');
  const stopped = { ...m, nodes: new Map(m.nodes) };
  stopped.nodes.set('next-up', { .../** @type {any} */ (m.nodes.get('next-up')), data: { ...m.nodes.get('next-up')?.data, stop: true } });
  assert.equal(nextAway(stopped, going, none).do, 'finish');
  const now = Date.now();
  const used = (/** @type {number} */ five, /** @type {number} */ week, context = 100_000) => ({ fresh: true, five_hour: { used: five, resets: now + 1000 }, seven_day: { used: week, resets: now + 9e6 }, context });
  assert.deepEqual(nextAway(m, going, used(96, 10), now), { do: 'pause', until: now + 1000, warm: true });
  assert.deepEqual(nextAway(m, going, used(96, 10, 9000), now), { do: 'pause', until: now + 1000, warm: false });
  assert.match(/** @type {any} */ (nextAway(m, going, used(10, 97), now)).reason, /weekly/);
  assert.equal(nextAway(m, { ...going, settings: { ...going.settings, until: new Date(now - 1).toISOString() } }, none, now).do, 'finish');
  assert.equal(nextAway(m, { ...going, settings: { ...going.settings, max_nodes: 1 }, log: [{ at: '', node: 'x', title: 'x', what: 'finished' }] }, none).do, 'finish');
});

test('vi away and vi statusline: the numbers arrive, and next pauses on them', (t) => {
  const { root, vi, visionDir } = repo(t);
  assert.match(vi('away', 'start').stderr, /only the user/);
  writeAway(visionDir, startAway(readAway(visionDir), {}));
  assert.match(vi('away', 'next').stdout, /^work on build-it/);
  const line = spawnSync(process.execPath, [CLI, 'statusline', '--then', "printf 'mine'"], {
    encoding: 'utf8', input: JSON.stringify({ workspace: { project_dir: root }, rate_limits: { five_hour: { used_percentage: 97, resets_at: Math.round(Date.now() / 1000) + 3600 } } }),
  });
  assert.equal(line.stdout, 'mine');
  assert.match(vi('away', 'next').stdout, /^pause until/);
  assert.ok(readAway(visionDir).paused_until);
  assert.equal(vi('away', 'finish').status, 0);
  assert.equal(readAway(visionDir).on, false);
});

test('page events: approve and reject a review, change a workflow, confirm, defer, profile, issues, away', async (t) => {
  const dir = makeVisionDir(t, files({
    'work/billing/c-review/node.md': work('review-it', { type: 'human-review', status: 'ready', stage: 'review' }),
    'questions/q-20261217-aa01-x.md': '---\nid: q-20261217-aa01\nstatus: open\ncreated: 2026-12-17T10:00:00Z\ntemplate: text-options\nprompt: X?\n---\n',
  }));
  const send = async (/** @type {any[]} */ ...events) => {
    const r = await applyEvents(dir, events, { page: true });
    return r.ok ? r : assert.fail(r.error);
  };
  const at = (/** @type {string} */ id) => buildIndex(dir).nodes.get(id)?.data ?? {};
  await send({ type: 'review-reject', node: 'review-it', payload: { why: 'The button is grey' } });
  assert.equal(at('review-it').stage, 'prepare');
  assert.match((await applyEvents(dir, [{ type: 'review-approve', node: 'review-it' }], { page: true }).then((r) => (r.ok ? '' : r.error))), /isn't waiting for you/);

  // Removing the Plan stage moves the node that stood there on to Build.
  const task = shippedNodeTypes()[0];
  const type = { id: 'task', title: task.title, summary: task.summary, stages: task.stages.filter((s) => s.id !== 'plan') };
  await send({ type: 'node-type-save', payload: { type } });
  assert.equal(at('build-it').stage, 'build');
  await send({ type: 'node-stages', node: 'build-it', payload: { stages: [{ id: 'go', title: 'Go', who: 'agent', do: 'Go.' }] } });
  assert.equal(at('build-it').stage, 'go');
  await send({ type: 'node-stages', node: 'build-it', payload: { stages: null } });
  await send({ type: 'node-type-reset', payload: { id: 'task' } });
  assert.ok(!existsSync(join(dir, 'nodes/task.yaml')));

  await send({ type: 'node-confirm', node: 'app', payload: { deep: true } }, { type: 'node-stop', node: 'idea', payload: { stop: true } }, { type: 'question-later', payload: { question: 'q-20261217-aa01' } }, { type: 'profile-set', payload: { field: 'audience', value: 'me' } });
  assert.deepEqual([at('app').inferred, at('idea').stop], [undefined, true]);
  assert.equal(buildIndex(dir).records.get('q-20261217-aa01')?.data.deferred, true);
  assert.equal(buildIndex(dir).profile?.data.audience, 'me');
  await send({ type: 'away-start', payload: { mode: 'keep-going', max_nodes: 2 } });
  assert.deepEqual([readAway(dir).on, readAway(dir).settings.max_nodes, readAway(dir).settings.pause_at], [true, 2, 95]);
  assert.equal((await applyEvents(dir, [{ type: 'away-start', payload: { parallel: 9 } }], { page: true })).ok, false);
  assert.equal((await applyEvents(dir, [{ type: 'away-start' }])).ok, false, 'only from the page');
});

test('init --private keeps the plan out of git; --usage wraps the status line that was there', (t) => {
  const { root, vi } = repo(t);
  writeFileSync(join(root, '.gitignore'), '');
  mkdirSync(join(root, '.claude'), { recursive: true });
  writeFileSync(join(root, '.claude/settings.json'), JSON.stringify({ statusLine: { type: 'command', command: "echo 'hi'" } }));
  const r = vi('init', '--private', '--usage');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), '');
  assert.match(readFileSync(join(root, '.git/info/exclude'), 'utf8'), /^\/\.vision-ide\/$/m);
  const command = JSON.parse(readFileSync(join(root, '.claude/settings.local.json'), 'utf8')).statusLine.command;
  assert.equal(spawnSync(command, { shell: true, input: '{}', encoding: 'utf8' }).stdout, 'hi\n');
  assert.match(vi('init', '--usage').stdout, /already/);
});

test('setup chapters without any research say so, on the patch and in status', async (t) => {
  const dir = makeVisionDir(t, files());
  const chapter = { op: 'create', kind: 'chapter', set: { id: 'money', title: 'Money', order: 9, status: 'open' } };
  const r = await applyPatch(dir, { ops: [chapter] });
  assert.match(r.hints.join(), /nothing is researched yet/);
  assert.doesNotMatch(r.hints.join(), /only 1 setup chapters/, 'a small map needs few');
  const parts = ['a1', 'b1', 'c1', 'd1', 'e1'].map((id) => ({ op: 'create', kind: 'node', graph: 'system', id, set: { title: id, status: 'sketched', summary: 'A part.' } }));
  const many = await applyPatch(dir, { ops: [...parts, { ...chapter, set: { ...chapter.set, id: 'users' } }] });
  assert.match(many.hints.join(), /only 2 setup chapters for \d+ main parts/);
  assert.match(cli('status', '--dir', dirname(dir)).stdout, /nothing is researched yet/);
});
