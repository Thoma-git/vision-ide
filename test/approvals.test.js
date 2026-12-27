// @ts-check
// T2.4 acceptance (docs/plan.md; G21, design §11): an unapproved command never runs; it
// runs after an approve-command event from the page; changing one character makes it
// unapproved again. Only the page approves: not the CLI, not a Bearer-token client.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPROVALS_FILE, commandHash, readApprovals } from '../skills/vision-ide/scripts/lib/approvals.js';
import { applyEvents } from '../skills/vision-ide/scripts/lib/server/mechanical.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, commandConcern, SMOKE, toFiles } from './model.js';
import { bearer, cli, http, post, serve } from './server-helpers.js';

const WRITE = 'node -e "require(\'fs\').writeFileSync(\'ran.txt\', \'x\')"';
const HASH = commandHash(WRITE);

/** @param {string} cmd */
function files(cmd) {
  const m = baseModel();
  m[SMOKE] = commandConcern(cmd);
  return toFiles(m);
}

test('an unapproved command never runs; once approved on the page it does; one changed character needs approval again', async (t) => {
  const visionDir = makeVisionDir(t, files(WRITE));
  const root = dirname(visionDir);
  const ran = join(root, 'ran.txt');

  let r = cli('detect', 'smoke', '--dir', root);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^- command_passes "node -e .*": unknown: needs approval: the user approves this command on the page/m);
  assert.match(r.stdout, /\nhandled: no\n$/);
  assert.equal(existsSync(ran), false, 'not run');

  // applyEvents is shared with `vi answer`: without the page's flag, approving is refused.
  const refused = await applyEvents(visionDir, [{ type: 'approve-command', payload: { hash: HASH } }]);
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? '' : refused.error, /^event 1 \(approve-command\): commands are approved on the page only/);
  assert.equal(existsSync(join(visionDir, APPROVALS_FILE)), false);

  const approved = await applyEvents(visionDir, [{ type: 'approve-command', payload: { hash: HASH } }], { page: true });
  assert.ok(approved.ok);
  assert.deepEqual(approved.effects, [{ result: { hash: HASH }, summary: `approved the command ${JSON.stringify(WRITE)} (smoke)` }]);
  const saved = readApprovals(visionDir).get(HASH);
  assert.deepEqual([saved?.cmd, saved?.concern, saved?.file], [WRITE, 'smoke', `.vision-ide/${SMOKE}`], 'the exact text is kept, with where it came from');
  assert.match(String(saved?.at), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

  r = cli('detect', 'smoke', '--dir', root);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^- command_passes "node -e .*": present \(0\.95\): exit 0 in [\d.]+ s$/m);
  assert.match(r.stdout, /\nhandled: yes, by command_passes "node -e .*"\n$/);
  assert.equal(existsSync(ran), true, 'run once approved');

  rmSync(ran);
  writeFileSync(join(visionDir, SMOKE), files(WRITE.replace("'x'", "'y'"))[SMOKE]);
  r = cli('detect', 'smoke', '--dir', root);
  assert.match(r.stdout, /: unknown: needs approval/);
  assert.equal(existsSync(ran), false, 'a changed command waits for approval again');
});

test('the server lists the commands awaiting approval, and only the page approves them', async (t) => {
  const { visionDir, info } = serve(t, files(WRITE));
  const state = async () => JSON.parse((await http(info, { path: '/api/state', headers: bearer(info) })).text);
  assert.deepEqual((await state()).pendingCommands, [{ cmd: WRITE, hash: HASH, concern: 'smoke', file: `.vision-ide/${SMOKE}`, timeout: 60 }]);

  // A CLI client (the Bearer token) can't approve.
  const byCli = await post(info, [{ type: 'approve-command', payload: { hash: HASH } }]);
  assert.equal(byCli.status, 400);
  assert.match(JSON.parse(byCli.text).error, /commands are approved on the page only/);

  /** @param {unknown} payload */
  const fromPage = (payload) => http(info, {
    method: 'POST', path: '/api/events', body: JSON.stringify([{ type: 'approve-command', payload }]),
    headers: { cookie: `vi_${info.port}=${info.token}`, 'content-type': 'application/json' },
  });
  const other = await fromPage({ hash: commandHash('rm -rf ~') });
  assert.equal(other.status, 400);
  assert.match(JSON.parse(other.text).error, /no concern runs this command now/);
  assert.equal((await fromPage({ hash: 'abc' })).status, 400);
  assert.equal((await fromPage({ hash: HASH, cmd: WRITE })).status, 400, 'unknown keys are refused');
  assert.equal(existsSync(join(visionDir, APPROVALS_FILE)), false);

  const ok = await fromPage({ hash: HASH });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual((await state()).pendingCommands, []);
  assert.equal(readApprovals(visionDir).get(HASH)?.cmd, WRITE);
});

test('no CLI command can approve a command', () => {
  const scripts = fileURLToPath(new URL('../skills/vision-ide/scripts/', import.meta.url));
  /** @param {string} dir @returns {string[]} */
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.m?js$/.test(e.name) ? [join(dir, e.name)] : []));
  const mentions = (/** @type {RegExp} */ re) => walk(scripts).filter((f) => re.test(readFileSync(f, 'utf8'))).map((f) => relative(scripts, f).split('\\').join('/')).sort();
  assert.deepEqual(mentions(/\bwriteApprovals\b/), ['lib/approvals.js', 'lib/server/mechanical.js'], 'only the event code writes approvals');
  assert.deepEqual(mentions(/applyEvents\([^)]*\bpage:/), ['lib/server/app.js'], 'only the server route says events come from the page');
  assert.deepEqual(walk(join(scripts, 'commands')).filter((f) => /approve-command/.test(readFileSync(f, 'utf8'))), []);
});
