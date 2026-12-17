// @ts-check
// T0.6 acceptance (docs/plan.md), against real servers started by the CLI: a wrong Host
// gets 403; no cookie gets 401; a 1.1 MB POST gets 413; events get consecutive seq
// numbers; a second `serve` returns the same URL; `stop` removes server.json and frees
// the port; editing a node file pushes an SSE update within 1 s (design §6, §11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../skills/vision-ide/scripts/lib/server/app.js';
import { makeVisionDir } from './helpers.js';
import { AUTH, baseModel, toFiles } from './model.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/server/runtime.js').ServerInfo} ServerInfo */
/** @typedef {{ status: number, headers: import('node:http').IncomingHttpHeaders, text: string }} Reply */

const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));

/** @param {string[]} args */
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

/** @param {string} visionDir @returns {ServerInfo} */
const serverInfo = (visionDir) => JSON.parse(readFileSync(join(visionDir, 'runtime', 'server.json'), 'utf8'));

/**
 * A project with a running server; the server is killed when the test ends.
 * @param {import('node:test').TestContext} t
 */
function serve(t) {
  const visionDir = makeVisionDir(t, toFiles(baseModel()));
  const root = dirname(visionDir);
  const r = cli('serve', '--no-open', '--dir', root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const info = serverInfo(visionDir);
  t.after(() => {
    try {
      process.kill(info.pid, 'SIGKILL');
    } catch {
      // already stopped
    }
  });
  return { visionDir, root, info, stdout: r.stdout };
}

/**
 * @param {ServerInfo} info
 * @param {{ method?: string, path?: string, headers?: Record<string, string>, body?: string }} [options]
 * @returns {Promise<Reply>}
 */
function http(info, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: info.port, method, path, headers: { host: `127.0.0.1:${info.port}`, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** @param {ServerInfo} info */
const bearer = (info) => ({ authorization: `Bearer ${info.token}` });
/** @param {ServerInfo} info @param {unknown} events */
const post = (info, events) => http(info, {
  method: 'POST', path: '/api/events', headers: { ...bearer(info), 'content-type': 'application/json' }, body: JSON.stringify(events),
});

/**
 * Listen to /api/stream.
 * @param {{ port: number, token: string }} info
 */
function openStream(info) {
  /** @type {{ event: string, data: any, at: number }[]} */
  const frames = [];
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: info.port, path: '/api/stream', headers: { host: `127.0.0.1:${info.port}`, authorization: `Bearer ${info.token}` } }, (res) => {
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
          const raw = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const event = /^event: (.+)$/m.exec(raw)?.[1];
          const data = /^data: (.+)$/m.exec(raw)?.[1];
          if (event) frames.push({ event, data: data === undefined ? null : JSON.parse(data), at: Date.now() });
        }
      });
      resolve({
        frames,
        /**
         * The first frame of this type from index `from` on, or null after `timeoutMs`.
         * @param {string} event @param {number} timeoutMs @param {number} [from]
         * @returns {Promise<{ event: string, data: any, at: number } | null>}
         */
        next: (event, timeoutMs, from = 0) => new Promise((done) => {
          const deadline = Date.now() + timeoutMs;
          const timer = setInterval(() => {
            const hit = frames.slice(from).find((f) => f.event === event);
            if (hit || Date.now() > deadline) {
              clearInterval(timer);
              done(hit ?? null);
            }
          }, 5);
        }),
        close: () => req.destroy(),
      });
    });
    req.on('error', reject);
    req.end();
  });
}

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
  assert.equal(cli('status', '--dir', root).stdout, `server: running at ${url} (pid ${info.pid}, since ${info.started})\n`);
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
  assert.equal(cli('status', '--dir', root).stdout, 'server: not running (start it with vision-ide serve)\n');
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

// ---- events and the stream -----------------------------------------------------------------

test('events get consecutive seq numbers, also across a restart; chat goes to chat.jsonl', async (t) => {
  const { root, visionDir, info } = serve(t);
  const first = await post(info, [{ type: 'chat', node: 'auth', payload: { text: 'can we use passkeys?' } }, { type: 'thumb', payload: { up: true } }]);
  assert.deepEqual(JSON.parse(first.text), { ok: true, seqs: [1, 2] });
  assert.deepEqual(JSON.parse((await post(info, { type: 'answer', batch: 'b1', payload: { question: 'q-20261217-aa01', option: 'A' } })).text).seqs, [3]);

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
  assert.deepEqual(hello?.data, { version: 1, seq: 0 });

  // Writing an event changes runtime/ only: an `events` frame, but no `state` frame.
  const from = stream.frames.length;
  await post(info, { type: 'thumb' });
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
