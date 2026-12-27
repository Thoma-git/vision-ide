// @ts-check
// T0.6 acceptance (docs/plan.md), against real servers started by the CLI: a wrong Host
// gets 403; no cookie gets 401; a 1.1 MB POST gets 413; events get consecutive seq
// numbers; a second `serve` returns the same URL; `stop` removes server.json and frees
// the port; editing a node file pushes an SSE update within 1 s (design §6, §11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { startServer } from '../skills/vision-ide/scripts/lib/server/app.js';
import { makeVisionDir } from './helpers.js';
import { AUTH, baseModel, data, toFiles, DEC, DECF } from './model.js';
import { bearer, cli, http, openStream, post, serve, serverInfo } from './server-helpers.js';
import { skillVersion } from '../skills/vision-ide/scripts/lib/version.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/server/runtime.js').ServerInfo} ServerInfo */

// ---- lifecycle --------------------------------------------------------------------------

test('serve starts a background server; a second serve returns the same URL', (t) => {
  const { root, visionDir, info, stdout } = serve(t);
  const url = /^vision-ide server started: (http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+)$/m.exec(stdout)?.[1];
  assert.ok(url, stdout);
  assert.equal(info.url, url);
  assert.equal(statSync(join(visionDir, 'runtime', 'server.json')).mode & 0o777, 0o600, 'only the user can read the token');

  const again = cli('serve', '--no-open', '--dir', root);
  assert.equal(again.status, 0);
  assert.equal(again.stdout, `vision-ide server already running: ${url}\n`);
  assert.equal(serverInfo(visionDir).pid, info.pid, 'the same server');
  assert.equal(cli('status', '--dir', root).stdout, `server: running at ${url} (pid ${info.pid}, since ${info.started})\nagent: offline (no listener; handled up to #0)\npermissions: vision-ide's commands ask before they run here (vision-ide init --settings stops that)\n`);
});

test('stop removes server.json and frees the port', async (t) => {
  const { root, visionDir, info } = serve(t);
  const r = cli('stop', '--dir', root);
  assert.equal(r.stdout, 'vision-ide server stopped\n');
  assert.equal(existsSync(join(visionDir, 'runtime', 'server.json')), false);
  const refused = await new Promise((resolve) => {
    const socket = connect(info.port, '127.0.0.1');
    socket.on('connect', () => { socket.destroy(); resolve(false); });
    socket.on('error', (err) => resolve(/** @type {NodeJS.ErrnoException} */ (err).code === 'ECONNREFUSED'));
  });
  assert.ok(refused, 'nothing listens on the port any more');
  assert.equal(cli('stop', '--dir', root).stdout, 'vision-ide server was not running\n');
  assert.equal(cli('status', '--dir', root).stdout, 'server: not running (start it with vision-ide serve)\nagent: offline (no listener; handled up to #0)\npermissions: vision-ide\'s commands ask before they run here (vision-ide init --settings stops that)\n');
});

test('a server.json whose pid is not our server is never signalled, and is replaced', (t) => {
  const visionDir = makeVisionDir(t, toFiles(baseModel()));
  const root = dirname(visionDir);
  // This test process is alive, but it is not a vision-ide server.
  mkdirSync(join(visionDir, 'runtime'));
  writeFileSync(join(visionDir, 'runtime', 'server.json'), JSON.stringify({ pid: process.pid, port: 1, token: 'x', url: 'http://127.0.0.1:1/?t=x', started: '', version: '0.0.0' }));
  assert.equal(cli('stop', '--dir', root).stdout, 'vision-ide server was not running\n');
  assert.equal(existsSync(join(visionDir, 'runtime', 'server.json')), false, 'the stale file is gone');

  const r = cli('serve', '--no-open', '--dir', root);
  assert.equal(r.status, 0, r.stderr);
  const info = serverInfo(visionDir);
  t.after(() => process.kill(info.pid, 'SIGKILL'));
  assert.notEqual(info.pid, process.pid);
});

test('a server started before the code last changed counts as another version', () => {
  assert.match(skillVersion(), /^\d+\.\d+\.\d+\+[0-9a-z]+$/);
  assert.equal(skillVersion(), skillVersion());
});

test('a running server of another version is replaced', (t) => {
  const { root, visionDir, info } = serve(t);
  writeFileSync(join(visionDir, 'runtime', 'server.json'), JSON.stringify({ ...info, version: '0.0.0-old' }));
  const r = cli('serve', '--no-open', '--dir', root);
  assert.match(r.stdout, /^vision-ide: replaced the server of version 0\.0\.0-old$/m);
  const fresh = serverInfo(visionDir);
  t.after(() => process.kill(fresh.pid, 'SIGKILL'));
  assert.notEqual(fresh.pid, info.pid);
});

// ---- hardening ----------------------------------------------------------------------------

test('a wrong Host header gets 403 (DNS rebinding); localhost works', async (t) => {
  const { info } = serve(t);
  assert.equal((await http(info, { path: '/api/health', headers: { ...bearer(info), host: `evil.example:${info.port}` } })).status, 403);
  assert.equal((await http(info, { path: '/api/health', headers: { ...bearer(info), host: `127.0.0.1:${info.port + 1}` } })).status, 403);
  assert.equal((await http(info, { path: '/api/health', headers: { ...bearer(info), host: `localhost:${info.port}` } })).status, 200);
});

test('without the token: 401; the token link sets an HttpOnly, SameSite=Strict cookie that works', async (t) => {
  const { info } = serve(t);
  assert.equal((await http(info, { path: '/api/state' })).status, 401);
  assert.equal((await http(info, { path: '/' })).status, 401);
  assert.equal((await http(info, { path: '/?t=wrong' })).status, 401);
  assert.equal((await http(info, { path: '/api/state', headers: { cookie: `vi_${info.port}=wrong` } })).status, 401);

  const link = await http(info, { path: `/?t=${info.token}` });
  assert.equal(link.status, 302);
  assert.equal(link.headers.location, '/');
  const cookie = String(link.headers['set-cookie']);
  assert.match(cookie, new RegExp(`^vi_${info.port}=[\\w-]+; HttpOnly; SameSite=Strict; Path=/$`));
  const jar = cookie.split(';')[0];

  const state = await http(info, { path: '/api/state', headers: { cookie: jar } });
  assert.equal(state.status, 200);
  const model = JSON.parse(state.text);
  assert.equal(model.nodes.length, 12);
  assert.equal(model.validation.ok, true);

  const page = await http(info, { path: '/', headers: { cookie: jar } });
  assert.equal(page.status, 200);
  assert.match(String(page.headers['content-type']), /^text\/html/);
  assert.match(String(page.headers['content-security-policy']), /script-src 'self'; .*frame-ancestors 'none'/);
  assert.equal(page.headers['access-control-allow-origin'], undefined, 'no CORS: other pages cannot read anything');
});

test('requests from other sites or origins get 403', async (t) => {
  const { info } = serve(t);
  const json = { ...bearer(info), 'content-type': 'application/json' };
  const body = JSON.stringify([{ type: 'chat', payload: { text: 'hi' } }]);
  assert.equal((await http(info, { method: 'POST', path: '/api/events', headers: { ...json, origin: 'http://evil.example' }, body })).status, 403);
  assert.equal((await http(info, { method: 'POST', path: '/api/events', headers: { ...json, origin: `http://localhost:${info.port + 1}` }, body })).status, 403);
  assert.equal((await http(info, { path: '/api/state', headers: { ...bearer(info), 'sec-fetch-site': 'same-site' } })).status, 403);
  assert.equal((await http(info, { method: 'POST', path: '/api/events', headers: { ...json, origin: `http://127.0.0.1:${info.port}` }, body })).status, 200);
});

test('a 1.1 MB POST gets 413; a non-JSON POST gets 415; malformed events get 400', async (t) => {
  const { info } = serve(t);
  const big = JSON.stringify([{ type: 'chat', payload: { text: 'x'.repeat(1.1 * 1024 * 1024) } }]);
  assert.equal((await http(info, { method: 'POST', path: '/api/events', headers: { ...bearer(info), 'content-type': 'application/json' }, body: big })).status, 413);
  assert.equal((await http(info, { method: 'POST', path: '/api/events', headers: { ...bearer(info), 'content-type': 'text/plain' }, body: '[]' })).status, 415);
  for (const bad of [{ type: 'format-disk' }, { type: 'chat' }, { type: 'thumb', extra: 1 }, 'nope', []]) {
    const r = await post(info, bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(JSON.parse(r.text).ok, false);
  }
});

test('static files are served; paths outside the asset folders are not', async (t) => {
  const { info } = serve(t);
  const elk = await http(info, { path: '/vendor/elkjs/elk-api.js', headers: bearer(info) });
  assert.equal(elk.status, 200);
  assert.match(String(elk.headers['content-type']), /^text\/javascript/);
  for (const path of ['/vendor/%2e%2e/%2e%2e/package.json', '/vendor/..%2f..%2fpackage.json', '/ui/.hidden', '/vendor/yaml/', '/nope']) {
    assert.equal((await http(info, { path, headers: bearer(info) })).status, 404, path);
  }
});

test('the page and everything it loads are served, with the CSP', async (t) => {
  const { info } = serve(t);
  const page = await http(info, { path: '/', headers: bearer(info) });
  assert.equal(page.status, 200);
  assert.match(String(page.headers['content-security-policy']), /script-src 'self'/);
  const refs = [...page.text.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(refs.sort(), ['/ui/app.js', '/ui/style.css', '/ui/theme.js', '/vendor/elkjs/elk-api.js']);
  for (const [path, type] of [['/ui/app.js', /^text\/javascript/], ['/ui/markdown.js', /^text\/javascript/], ['/ui/views/graph.js', /^text\/javascript/], ['/shared/lift.js', /^text\/javascript/], ['/vendor/elkjs/elk-api.js', /^text\/javascript/], ['/vendor/elkjs/elk-worker.min.js', /^text\/javascript/], ['/ui/style.css', /^text\/css/]]) {
    const r = await http(info, { path: String(path), headers: bearer(info) });
    assert.equal(r.status, 200, String(path));
    assert.match(String(r.headers['content-type']), /** @type {RegExp} */ (type));
  }
  assert.doesNotMatch(page.text, /<script>|\son[a-z]+=|style="/, 'no inline script, handler or style: the CSP would block them');
});

test('GET /api/state has the lenses: each concern some node carries, with its title, group and nodes', async (t) => {
  const m = baseModel();
  data(m, 'system/app/backend/auth/node.md').tags = ['rate-limiting'];
  const { info } = serve(t, toFiles(m));
  const state = JSON.parse((await http(info, { path: '/api/state', headers: bearer(info) })).text);
  assert.deepEqual(state.lenses, [{ id: 'rate-limiting', title: 'Rate limiting', group: 'security', nodes: [{ node: 'backend-auth', tagged: true, decisions: [] }] }]);
});

test('GET /api/state says when each decision comes back; GET /api/lint is what lint finds', async (t) => {
  const m = baseModel();
  data(m, DECF).revisit = { date: '2026-12-18', node_done: 'auth' };
  const { root, info } = serve(t, toFiles(m));
  const state = JSON.parse((await http(info, { path: '/api/state', headers: bearer(info) })).text);
  assert.deepEqual(state.decisions, { [DEC]: { revisit: 'on 2026-12-18, or when auth is done', due: ['2026-12-18 has come'] } });
  const lint = await http(info, { path: '/api/lint', headers: bearer(info) });
  assert.equal(lint.status, 200);
  assert.deepEqual(JSON.parse(lint.text), JSON.parse(cli('lint', '--json', '--dir', root).stdout));
  assert.ok(JSON.parse(lint.text).findings.some((/** @type {any} */ f) => f.rule === 'decision-revisit-due'));
  assert.equal((await http(info, { path: '/api/lint' })).status, 401);
});

test('GET /api/chat returns the history: user messages and say replies, oldest first', async (t) => {
  const { root, info } = serve(t);
  await post(info, { type: 'chat', node: 'auth', payload: { text: 'first' } });
  cli('say', '--dir', root, 'second');
  const { entries } = JSON.parse((await http(info, { path: '/api/chat', headers: bearer(info) })).text);
  assert.deepEqual(entries.map((/** @type {any} */ e) => [e.from, e.text, e.node]), [['user', 'first', 'auth'], ['agent', 'second', undefined]]);
});

// ---- events and the stream -----------------------------------------------------------------

test('events get consecutive seq numbers, also across a restart; chat goes to chat.jsonl', async (t) => {
  const { root, visionDir, info } = serve(t);
  const first = await post(info, [{ type: 'chat', node: 'auth', payload: { text: 'can we use passkeys?' } }, { type: 'thumb', payload: { value: 1 } }]);
  assert.deepEqual(JSON.parse(first.text), { ok: true, seqs: [1, 2], results: [null, null] });
  assert.deepEqual(JSON.parse((await post(info, { type: 'answer', batch: 'b1', payload: { question: 'q-20261217-aa01', note: 'yes' } })).text).seqs, [3]);

  const lines = readFileSync(join(visionDir, 'runtime', 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((e) => [e.seq, e.type, e.wake]), [[1, 'chat', true], [2, 'thumb', false], [3, 'answer', true]]);
  assert.match(lines[0].ts, /^\d{4}-\d{2}-\d{2}T/);
  const chat = readFileSync(join(visionDir, 'runtime', 'chat.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(chat.map((c) => [c.seq, c.from, c.node, c.text]), [[1, 'user', 'auth', 'can we use passkeys?']]);

  cli('stop', '--dir', root);
  assert.equal(cli('serve', '--no-open', '--dir', root).status, 0);
  const next = serverInfo(visionDir);
  t.after(() => process.kill(next.pid, 'SIGKILL'));
  assert.deepEqual(JSON.parse((await post(next, { type: 'chat', payload: { text: 'again' } })).text).seqs, [4]);
});

test('editing a node file pushes an SSE state update within 1 s; runtime files do not', async (t) => {
  const { visionDir, info } = serve(t);
  const stream = await openStream(info);
  t.after(() => stream.close());
  const hello = await stream.next('hello', 2000);
  assert.equal(hello?.data.version, 1);
  assert.equal(hello?.data.seq, 0);

  // A thumb changes runtime/ and signals.jsonl only: an `events` frame, but no `state` frame.
  const from = stream.frames.length;
  await post(info, { type: 'thumb', payload: { value: 1 } });
  assert.ok(await stream.next('events', 1000, from));
  assert.equal(await stream.next('state', 400, from), null);

  const before = Date.now();
  const file = join(visionDir, AUTH);
  writeFileSync(file, readFileSync(file, 'utf8').replace('title: Auth', 'title: Authentication'));
  const update = await stream.next('state', 1000, from);
  assert.ok(update, 'a state frame arrived');
  assert.ok(update.at - before < 1000, `within 1 s (took ${update.at - before} ms)`);
  const state = JSON.parse((await http(info, { path: '/api/state', headers: bearer(info) })).text);
  assert.equal(state.version, update.data.version);
  assert.equal(state.nodes.find((/** @type {{ id: string }} */ n) => n.id === 'auth').data.title, 'Authentication');
});

test('the polling fallback (no recursive fs.watch) also pushes updates within 1 s', async (t) => {
  const visionDir = makeVisionDir(t, toFiles(baseModel()));
  const server = await startServer({ visionDir, token: 'test-token', pollWatch: true });
  t.after(() => server.close());
  assert.equal(server.watchMode, 'poll');
  const stream = await openStream({ port: server.port, token: 'test-token' });
  t.after(() => stream.close());
  await stream.next('hello', 2000);
  const before = Date.now();
  writeFileSync(join(visionDir, 'work', 'new-idea.txt'), 'not a node, but a change');
  const update = await stream.next('state', 1500);
  assert.ok(update && update.at - before < 1000, `within 1 s (took ${update ? update.at - before : 'forever'} ms)`);
});
