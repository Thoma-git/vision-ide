// @ts-check
/**
 * runtime/server.json and talking to a running server (design §4.6, G18).
 *
 * server.json says where this checkout's server is: pid, port, token, URL, start time and
 * skill version. It holds the token itself (mode 0600), so a second `serve` can print the
 * same URL. That is safe: the token keeps other web pages out (DNS rebinding, CSRF);
 * programs running as the user can read the repository anyway.
 *
 * Every client (serve, stop, status, and later listen/pending/say) checks a server with
 * an authenticated request before trusting server.json: a pid alone may have been reused
 * by another program, which must never be stopped by mistake.
 */
import { request } from 'node:http';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUNTIME_DIR } from '../lock.js';

export const SERVER_FILE = `${RUNTIME_DIR}/server.json`;
export const LOG_FILE = `${RUNTIME_DIR}/server.log`;

/**
 * @typedef {object} ServerInfo
 * @property {number} pid
 * @property {number} port
 * @property {string} token
 * @property {string} url       the URL to open: it carries the token once, then a cookie does
 * @property {string} started   ISO time
 * @property {string} version   skill version
 */

/** @param {string} visionDir @returns {string} */
const serverFile = (visionDir) => join(visionDir, ...SERVER_FILE.split('/'));

/** @param {string} visionDir @returns {ServerInfo | null} */
export function readServerInfo(visionDir) {
  try {
    const info = JSON.parse(readFileSync(serverFile(visionDir), 'utf8'));
    if (Number.isInteger(info.pid) && Number.isInteger(info.port) && typeof info.token === 'string') return info;
  } catch {
    // missing or half-written: no server
  }
  return null;
}

/** @param {string} visionDir @param {ServerInfo} info */
export function writeServerInfo(visionDir, info) {
  const path = serverFile(visionDir);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

/**
 * Remove server.json, but only if it still describes `pid` (when given).
 * @param {string} visionDir @param {number} [pid]
 */
export function removeServerInfo(visionDir, pid) {
  if (pid !== undefined && readServerInfo(visionDir)?.pid !== pid) return;
  rmSync(serverFile(visionDir), { force: true });
}

/** @param {number} pid @returns {boolean} */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return /** @type {NodeJS.ErrnoException} */ (err).code === 'EPERM';
  }
}

/**
 * An authenticated request to the server.
 * @param {ServerInfo} info
 * @param {string} method
 * @param {string} path
 * @param {{ body?: unknown, timeoutMs?: number }} [options]
 * @returns {Promise<{ status: number, json: any }>}
 */
export function apiRequest(info, method, path, { body, timeoutMs = 2000 } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request({
      host: '127.0.0.1',
      port: info.port,
      agent: false, // one connection per request: a CLI command exits right after
      method,
      path,
      timeout: timeoutMs,
      headers: {
        authorization: `Bearer ${info.token}`,
        ...(payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }),
      },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // not JSON
        }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    req.end(payload);
  });
}

/**
 * Is the server in server.json really running, and really ours?
 * @param {ServerInfo} info
 * @returns {Promise<{ pid: number, version: string } | null>}
 */
export async function ping(info) {
  try {
    const { status, json } = await apiRequest(info, 'GET', '/api/health', { timeoutMs: 1000 });
    if (status === 200 && json?.pid === info.pid) return { pid: json.pid, version: json.version };
  } catch {
    // not reachable
  }
  return null;
}

/**
 * The live server of a checkout, if any; a stale server.json is removed.
 * @param {string} visionDir
 * @returns {Promise<ServerInfo | null>}
 */
export async function liveServer(visionDir) {
  const info = readServerInfo(visionDir);
  if (!info) return null;
  if (pidAlive(info.pid) && (await ping(info))) return info;
  removeServerInfo(visionDir, info.pid);
  return null;
}

/**
 * Stop the checkout's server: SIGTERM, wait until it is gone (SIGKILL after `timeoutMs`).
 * A pid that doesn't answer as our server is never signalled.
 * @param {string} visionDir
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<'stopped' | 'not-running'>}
 */
export async function stopServer(visionDir, { timeoutMs = 5000 } = {}) {
  const info = await liveServer(visionDir);
  if (!info) return 'not-running';
  process.kill(info.pid, 'SIGTERM');
  const deadline = Date.now() + timeoutMs;
  while (pidAlive(info.pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  if (pidAlive(info.pid)) process.kill(info.pid, 'SIGKILL');
  removeServerInfo(visionDir, info.pid);
  return 'stopped';
}
