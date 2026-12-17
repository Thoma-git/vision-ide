// @ts-check
// T0.7 acceptance (docs/plan.md): a batch of 3 events yields exactly one `listen` line;
// `pending` after `ack` prints only the empty-state line; unacknowledged events are
// replayed after the server is killed and restarted; a `say` message appears on the SSE
// stream; `notify --hook` exits 0 within 1 s when the server is down; the agent status is
// offline with no listener and working between the wake line and `ack` (design §6.3–6.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeVisionDir } from './helpers.js';
import { baseModel, toFiles } from './model.js';
import { CLI, bearer, cli, http, openStream, post, serve, serverInfo, waitFor } from './server-helpers.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/server/runtime.js').ServerInfo} ServerInfo */

/**
 * Run `listen` in the background, as the Monitor would.
 * @param {import('node:test').TestContext} t @param {string} root
 */
function startListen(t, root) {
  const child = spawn(process.execPath, [CLI, 'listen', '--dir', root], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  t.after(() => child.kill('SIGKILL'));
  return { child, lines: () => out.split('\n').filter(Boolean) };
}

/** @param {ServerInfo} info @returns {Promise<any>} */
const agent = async (info) => JSON.parse((await http(info, { path: '/api/agent', headers: bearer(info) })).text);
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CHAT = { type: 'chat', node: 'auth', payload: { text: 'can we use passkeys?' } };
/** @param {string} q @param {string} option */
const ANSWER = (q, option) => ({ type: 'answer', batch: 'b1', payload: { question: q, option } });
const MOVE = { type: 'node-move', node: 'threat-model', payload: { parent: 'design' } };

test('a batch of 3 waking events yields exactly one listen line; mechanical events yield none', async (t) => {
  const { root, info } = serve(t);
  const listen = startListen(t, root);
  await waitFor(async () => (await agent(info)).listeners === 1, 3000, 'the listener to connect');

  await post(info, [CHAT, ANSWER('q-20261217-x2pd', 'A'), ANSWER('q-20261217-aa01', 'B'), MOVE]);
  await sleep(1200);
  assert.deepEqual(listen.lines(), ['vision-ide: 3 new (chat, answer×2) → run: vision-ide pending']);

  await post(info, [MOVE]);
  await sleep(800);
  assert.equal(listen.lines().length, 1, 'a mechanical event wakes nobody');

  // Three separate sends in quick succession are one batch, too.
  for (const type of ['review', 'research', 'chat']) await post(info, type === 'chat' ? CHAT : { type, node: 'auth' });
  await sleep(1200);
  assert.deepEqual(listen.lines().slice(1), ['vision-ide: 3 new (review, research, chat) → run: vision-ide pending']);
});

test('pending lists what is not acknowledged; after ack it prints only the empty-state line', async (t) => {
  const { root, info } = serve(t);
  await post(info, [CHAT, ANSWER('q-20261217-x2pd', 'A'), MOVE]);
  await post(info, { type: 'answer', payload: { question: 'q-20261217-aa01', option: 'B', note: 'later' } });

  const r = cli('pending', '--dir', root);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, [
    '#1 chat @auth: "can we use passkeys?"',
    '#2 answer q-20261217-x2pd → A',
    '#4 answer q-20261217-aa01 → B (note: "later")',
    'since last wake: node-move',
    'when handled: vision-ide ack 4',
    '',
  ].join('\n'));
  const json = JSON.parse(cli('pending', '--json', '--dir', root).stdout);
  assert.deepEqual([json.handled, json.last, json.events.length], [0, 4, 4]);

  assert.equal(cli('ack', '9', '--dir', root).status, 1, 'cannot acknowledge events that do not exist');
  assert.equal(cli('ack', '4', '--dir', root).stdout, 'acknowledged up to #4\n');
  assert.equal(cli('pending', '--dir', root).stdout, 'nothing pending (handled up to #4)\n');
  assert.equal(cli('ack', '2', '--dir', root).stdout, 'acknowledged up to #4\n', 'ack never goes backwards');
});

test('after the server is killed and restarted, unacknowledged events are replayed', async (t) => {
  const { root, visionDir, info } = serve(t);
  const before = startListen(t, root);
  await waitFor(async () => (await agent(info)).listeners === 1, 3000, 'the listener');
  await post(info, [CHAT, ANSWER('q-20261217-x2pd', 'A'), ANSWER('q-20261217-aa01', 'B')]);
  await waitFor(() => before.lines().length === 1, 3000, 'the wake line');
  cli('ack', '1', '--dir', root);

  process.kill(info.pid, 'SIGKILL'); // a crash: server.json is left behind
  await waitFor(() => {
    try {
      process.kill(info.pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 3000, 'the server to die');
  assert.equal(cli('serve', '--no-open', '--dir', root).status, 0);
  const next = serverInfo(visionDir);
  t.after(() => process.kill(next.pid, 'SIGKILL'));
  assert.notEqual(next.port, info.port);

  assert.match(cli('pending', '--dir', root).stdout, /^#2 answer q-20261217-x2pd → A\n#3 answer q-20261217-aa01 → B\nwhen handled: vision-ide ack 3\n$/);
  const fresh = startListen(t, root); // e.g. after /clear: the Monitor is armed again
  await waitFor(() => fresh.lines().length === 1, 3000, 'the replayed wake line');
  assert.deepEqual(fresh.lines(), ['vision-ide: 2 new (answer×2) → run: vision-ide pending']);

  // The listener that lived through the crash reconnected, and does not repeat itself.
  await waitFor(async () => (await agent(next)).listeners === 2, 5000, 'the old listener to reconnect');
  await post(next, { type: 'review', node: 'auth' });
  await waitFor(() => before.lines().length === 2, 3000, 'a line for the new event');
  assert.equal(before.lines()[1], 'vision-ide: 1 new (review) → run: vision-ide pending');
});

test('a say message appears on the SSE stream and in chat.jsonl', async (t) => {
  const { root, visionDir, info } = serve(t);
  const stream = await openStream(info);
  t.after(() => stream.close());
  await stream.next('hello', 2000);
  const r = cli('say', '--dir', root, '--node', 'auth', 'Passkeys', 'fit **well**.');
  assert.equal(r.status, 0, r.stderr);
  const chat = await stream.next('chat', 1000);
  assert.deepEqual(chat && { ...chat.data[0], ts: 'x' }, { ts: 'x', from: 'agent', node: 'auth', text: 'Passkeys fit **well**.' });
  const lines = readFileSync(join(visionDir, 'runtime', 'chat.jsonl'), 'utf8').trim().split('\n');
  assert.equal(JSON.parse(lines[0]).text, 'Passkeys fit **well**.');

  assert.equal(cli('say', '--dir', root, '--status', 'busy', 'x').status, 1);
  cli('stop', '--dir', root);
  const down = cli('say', '--dir', root, 'hello?');
  assert.equal(down.status, 1);
  assert.match(down.stderr, /server is not running/);
});

test('notify --hook exits 0 within 1 s when the server is down, even if stdin stays open', async (t) => {
  const root = dirname(makeVisionDir(t, toFiles(baseModel())));
  const input = JSON.stringify({ hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', cwd: root });
  let started = Date.now();
  const r = spawnSync(process.execPath, [CLI, 'notify', '--hook'], { input, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);

  started = Date.now();
  const open = spawn(process.execPath, [CLI, 'notify', '--hook', '--dir', root], { stdio: ['pipe', 'ignore', 'ignore'] });
  const code = await new Promise((resolve) => open.on('exit', resolve));
  assert.equal(code, 0);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms with stdin left open`);
});

test('notify --hook shows "needs you" until the agent acts again', async (t) => {
  const { root, info } = serve(t);
  const input = JSON.stringify({ message: 'Claude needs your permission to use Bash', cwd: root });
  assert.equal(spawnSync(process.execPath, [CLI, 'notify', '--hook'], { input }).status, 0);
  const a = await agent(info);
  assert.equal(a.status, 'needs-you');
  assert.equal(a.banner.message, 'Claude needs your permission to use Bash');
  cli('say', '--dir', root, 'Thanks, carrying on.');
  assert.equal((await agent(info)).banner, null);
});

test('status: offline without a listener, working from the wake line until ack, then waiting', async (t) => {
  const { root, info } = serve(t);
  assert.equal((await agent(info)).status, 'offline');
  assert.match(cli('status', '--dir', root).stdout, /^agent: offline \(no listener; handled up to #0\)$/m);

  const listen = startListen(t, root);
  await waitFor(async () => (await agent(info)).status === 'waiting', 3000, 'waiting');
  await post(info, CHAT);
  await waitFor(() => listen.lines().length === 1, 3000, 'the wake line');
  assert.equal((await agent(info)).status, 'working');
  assert.match(cli('status', '--dir', root).stdout, /^agent: working \(listening; handled up to #0; 1 not yet acknowledged\)$/m);
  cli('ack', '1', '--dir', root);
  assert.equal((await agent(info)).status, 'waiting');

  cli('say', '--dir', root, '--status', 'working', 'Researching in the background.');
  assert.equal((await agent(info)).status, 'working', 'the agent can declare itself working');
  cli('ack', '1', '--dir', root);
  assert.equal((await agent(info)).status, 'waiting', 'ack ends a declared working state');

  listen.child.kill('SIGTERM');
  await waitFor(async () => (await agent(info)).status === 'offline', 3000, 'offline');
});

test('wait prints the wake line when a waking event arrives, and says so when nothing came', async (t) => {
  const { root, info } = serve(t);
  assert.equal(cli('wait', '--dir', root, '--timeout', '0.3').stdout, 'vision-ide: nothing new after #0 in 0.3 s\n');
  const waiting = spawn(process.execPath, [CLI, 'wait', '--dir', root, '--timeout', '5'], { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  waiting.stdout.on('data', (d) => { out += d; });
  const exited = new Promise((resolve) => waiting.on('exit', resolve));
  await sleep(300);
  await post(info, [MOVE, CHAT]);
  assert.equal(await exited, 0);
  assert.equal(out, 'vision-ide: 1 new (chat) → run: vision-ide pending\n');
});

test('ack works while the server is down', async (t) => {
  const { root, info } = serve(t);
  await post(info, [CHAT, CHAT]);
  cli('stop', '--dir', root);
  assert.equal(cli('ack', '2', '--dir', root).stdout, 'acknowledged up to #2 (server not running)\n');
  assert.equal(cli('pending', '--dir', root).stdout, 'nothing pending (handled up to #2)\n');
});
