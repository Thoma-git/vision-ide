// @ts-check
/**
 * runtime/write.lock: one writer at a time for .vision-ide/ (design §5.3).
 *
 * The lock is a file created with O_EXCL, holding the owner's pid, the time and a random
 * token. A waiting writer polls until the file is gone. A lock is stale, and taken over,
 * when its process is dead or it is older than `staleMs` (patches take milliseconds, so
 * an old lock means a crashed or hung writer). The CLI and the server share this lock.
 *
 * `withLock` is the same mechanism for other files, e.g. runtime/serve.lock, which makes
 * two `serve` commands started at once share one server.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const RUNTIME_DIR = 'runtime';
export const LOCK_FILE = `${RUNTIME_DIR}/write.lock`;
export const SERVE_LOCK_FILE = `${RUNTIME_DIR}/serve.lock`;

export class LockTimeoutError extends Error {}

/**
 * @typedef {object} LockOptions
 * @property {number} [timeoutMs]  give up after this long (default 10 s)
 * @property {number} [staleMs]    a lock older than this is taken over (default 60 s)
 * @property {number} [pollMs]     wait between attempts (default 20 ms)
 */

/**
 * Run `fn` while holding the write lock of a .vision-ide/ folder.
 * @template T
 * @param {string} visionDir
 * @param {() => T | Promise<T>} fn
 * @param {LockOptions} [options]
 * @returns {Promise<T>}
 */
export function withWriteLock(visionDir, fn, options = {}) {
  return withLock(visionDir, LOCK_FILE, fn, options);
}

/**
 * Run `fn` while holding a lock file inside a .vision-ide/ folder.
 * @template T
 * @param {string} visionDir
 * @param {string} lockFile  relative to .vision-ide/, e.g. `runtime/serve.lock`
 * @param {() => T | Promise<T>} fn
 * @param {LockOptions} [options]
 * @returns {Promise<T>}
 */
export async function withLock(visionDir, lockFile, fn, { timeoutMs = 10_000, staleMs = 60_000, pollMs = 20 } = {}) {
  mkdirSync(join(visionDir, RUNTIME_DIR), { recursive: true });
  const path = join(visionDir, ...lockFile.split('/'));
  const token = randomUUID();
  const content = `${JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token })}\n`;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    try {
      writeFileSync(path, content, { flag: 'wx' });
      break;
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'EEXIST') throw err;
    }
    const holder = readHolder(path);
    if (holder && isStale(holder, staleMs)) {
      // Remove it only if it is still the same stale lock, then race for it again.
      if (readHolder(path)?.raw === holder.raw) rmSync(path, { force: true });
      continue;
    }
    if (Date.now() >= deadline) {
      const who = holder?.pid ? `process ${holder.pid}` : 'another process';
      throw new LockTimeoutError(`${who} has held ${lockFile} for more than ${Math.round(timeoutMs / 1000)} s; try again, or remove the file if that process is gone`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }

  try {
    return await fn();
  } finally {
    if (readHolder(path)?.token === token) rmSync(path, { force: true });
  }
}

/**
 * @param {string} path
 * @returns {{ raw: string, pid: number | null, at: number, token: string | null } | null} null when there is no lock
 */
function readHolder(path) {
  try {
    const raw = readFileSync(path, 'utf8');
    const mtime = statSync(path).mtimeMs;
    try {
      const parsed = JSON.parse(raw);
      return { raw, pid: Number.isInteger(parsed.pid) ? parsed.pid : null, at: Date.parse(parsed.at) || mtime, token: String(parsed.token) };
    } catch {
      // Being written right now, or garbage: judge it by its age only.
      return { raw, pid: null, at: mtime, token: null };
    }
  } catch {
    return null;
  }
}

/**
 * @param {{ pid: number | null, at: number }} holder
 * @param {number} staleMs
 */
function isStale(holder, staleMs) {
  if (Date.now() - holder.at > staleMs) return true;
  if (holder.pid === null) return false;
  try {
    process.kill(holder.pid, 0);
    return false;
  } catch (err) {
    return /** @type {NodeJS.ErrnoException} */ (err).code === 'ESRCH';
  }
}
