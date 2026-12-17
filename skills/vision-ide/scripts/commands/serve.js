// @ts-check
/**
 * `vision-ide serve [--no-open] [--dir path]`: start this checkout's server in the
 * background, or reuse the one already running, and print its URL (G18). A new server
 * also opens the default browser, unless --no-open. A running server of another skill
 * version is replaced.
 *
 * `serve --foreground` runs the server in this process; the background start uses it.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { SERVE_LOCK_FILE, withLock } from '../lib/lock.js';
import { findProject } from '../lib/project.js';
import { startServer } from '../lib/server/app.js';
import { liveServer, LOG_FILE, pidAlive, ping, readServerInfo, removeServerInfo, stopServer, writeServerInfo } from '../lib/server/runtime.js';
import { skillVersion } from '../lib/version.js';

const CLI = fileURLToPath(new URL('../vision-ide.mjs', import.meta.url));
const START_TIMEOUT_MS = 10_000;

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      'no-open': { type: 'boolean', default: false },
      foreground: { type: 'boolean', default: false },
      dir: { type: 'string' },
    },
    strict: true,
  });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide serve: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  if (values.foreground) return foreground(project.visionDir);

  return withLock(project.visionDir, SERVE_LOCK_FILE, async () => {
    const running = await liveServer(project.visionDir);
    if (running && running.version === skillVersion()) {
      process.stdout.write(`vision-ide server already running: ${running.url}\n`);
      return 0;
    }
    if (running) {
      await stopServer(project.visionDir);
      process.stdout.write(`vision-ide: replaced the server of version ${running.version}\n`);
    }
    const info = await startDetached(project.root, project.visionDir);
    if (!info) {
      const log = join(project.visionDir, ...LOG_FILE.split('/'));
      let tail = '';
      try {
        tail = readFileSync(log, 'utf8').trim().split('\n').slice(-10).join('\n');
      } catch {
        // no log
      }
      process.stderr.write(`vision-ide serve: the server did not start; see ${log}${tail ? `:\n${tail}` : ''}\n`);
      return 1;
    }
    process.stdout.write(`vision-ide server started: ${info.url}\n`);
    if (!values['no-open']) openBrowser(info.url);
    return 0;
  }, { timeoutMs: START_TIMEOUT_MS * 2 });
}

/**
 * Start `serve --foreground` as a detached process and wait until it answers.
 * @param {string} root @param {string} visionDir
 * @returns {Promise<import('../lib/server/runtime.js').ServerInfo | null>}
 */
async function startDetached(root, visionDir) {
  const log = openSync(join(visionDir, ...LOG_FILE.split('/')), 'w');
  const child = spawn(process.execPath, [CLI, 'serve', '--foreground', '--dir', root], { detached: true, stdio: ['ignore', log, log], cwd: root });
  closeSync(log);
  child.unref();
  let exited = false;
  child.on('exit', () => { exited = true; });
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!exited && Date.now() < deadline) {
    const info = readServerInfo(visionDir);
    if (info && info.pid === child.pid && (await ping(info))) return info;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!exited && child.pid !== undefined && pidAlive(child.pid)) child.kill('SIGKILL');
  return null;
}

/**
 * Run the server in this process until SIGTERM/SIGINT/SIGHUP.
 * @param {string} visionDir
 * @returns {Promise<number>}
 */
async function foreground(visionDir) {
  const other = await liveServer(visionDir);
  if (other) {
    process.stderr.write(`vision-ide serve: a server is already running (pid ${other.pid}): ${other.url}\n`);
    return 1;
  }
  const token = randomBytes(24).toString('base64url');
  const server = await startServer({ visionDir, token });
  const url = `http://127.0.0.1:${server.port}/?t=${token}`;
  writeServerInfo(visionDir, { pid: process.pid, port: server.port, token, url, started: new Date().toISOString(), version: skillVersion() });
  process.stdout.write(`${new Date().toISOString()} listening on http://127.0.0.1:${server.port}/ (pid ${process.pid}, file watching: ${server.watchMode})\n`);

  let closing = false;
  /** @param {string} why @param {number} code */
  const shutdown = async (why, code) => {
    if (closing) return;
    closing = true;
    process.stdout.write(`${new Date().toISOString()} stopping (${why})\n`);
    await server.close();
    removeServerInfo(visionDir, process.pid);
    process.exit(code);
  };
  for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT', 'SIGHUP'])) process.on(signal, () => { shutdown(signal, 0); });
  process.on('uncaughtException', (err) => {
    process.stderr.write(`${err.stack ?? err}\n`);
    shutdown('crash', 1);
  });
  return new Promise(() => {}); // runs until a signal arrives
}

/** Open a URL in the default browser; failures are ignored (the URL is printed anyway). @param {string} url */
function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch {
    // no opener available
  }
}
