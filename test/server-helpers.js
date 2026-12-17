// @ts-check
// Helpers for tests that run real servers: start one through the CLI, talk HTTP to it,
// follow its event stream.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeVisionDir } from './helpers.js';
import { baseModel, toFiles } from './model.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/server/runtime.js').ServerInfo} ServerInfo */
/** @typedef {{ status: number, headers: import('node:http').IncomingHttpHeaders, text: string }} Reply */

export const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));

/** @param {string[]} args */
export const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

/** @param {string} visionDir @returns {ServerInfo} */
export const serverInfo = (visionDir) => JSON.parse(readFileSync(join(visionDir, 'runtime', 'server.json'), 'utf8'));

/**
 * A project with a running server; the server is killed when the test ends.
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string>} [files]  the project (default: the shared base model)
 */
export function serve(t, files = toFiles(baseModel())) {
  const visionDir = makeVisionDir(t, files);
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
export function http(info, { method = 'GET', path = '/', headers = {}, body } = {}) {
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
export const bearer = (info) => ({ authorization: `Bearer ${info.token}` });
/** @param {ServerInfo} info @param {unknown} events */
export const post = (info, events) => http(info, {
  method: 'POST', path: '/api/events', headers: { ...bearer(info), 'content-type': 'application/json' }, body: JSON.stringify(events),
});

/**
 * Listen to /api/stream.
 * @param {{ port: number, token: string }} info
 */
export function openStream(info) {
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

/**
 * Poll until `check` returns something truthy, or fail after `timeoutMs`.
 * @template T
 * @param {() => T | Promise<T>} check @param {number} [timeoutMs] @param {string} [what]
 * @returns {Promise<T>}
 */
export async function waitFor(check, timeoutMs = 3000, what = 'the condition') {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Every file of the project except runtime/, path → content: to show nothing changed.
 * @param {string} visionDir
 * @returns {Record<string, string>}
 */
export function snapshot(visionDir) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const rel of readdirSync(visionDir, { recursive: true, encoding: 'utf8' }).sort()) {
    const path = join(visionDir, rel);
    if (rel === 'runtime' || rel.startsWith(`runtime${sep}`) || !statSync(path).isFile()) continue;
    out[rel.split(sep).join('/')] = readFileSync(path, 'utf8');
  }
  return out;
}

/**
 * Run `listen` in the background, as the Monitor would; killed when the test ends.
 * @param {import('node:test').TestContext} t @param {string} root
 */
export function startListen(t, root) {
  const child = spawn(process.execPath, [CLI, 'listen', '--dir', root], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  t.after(() => child.kill('SIGKILL'));
  return { child, lines: () => out.split('\n').filter(Boolean) };
}

/** The agent status, from the server. @param {ServerInfo} info @returns {Promise<any>} */
export const agent = async (info) => JSON.parse((await http(info, { path: '/api/agent', headers: bearer(info) })).text);

/** @param {number} ms */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
