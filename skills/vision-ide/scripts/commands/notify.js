// @ts-check
/**
 * `vision-ide notify --hook` (or `notify <message>`): show "needs you in the terminal"
 * in the page (design §6.3, G19). With --hook it reads Claude Code's Notification hook
 * JSON from stdin. It only shows a banner: it never answers a prompt. With --hook it
 * always exits 0 within about a second, even when the server is down, so it can never
 * get in the way of the session.
 */
import { parseArgs } from 'node:util';
import { findProject } from '../lib/project.js';
import { apiRequest, readServerInfo } from '../lib/server/runtime.js';

const STDIN_MS = 300;
const REQUEST_MS = 400;

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: { hook: { type: 'boolean', default: false }, dir: { type: 'string' } }, allowPositionals: true, strict: true });
  let message = positionals.join(' ');
  let dir = values.dir ?? process.cwd();
  if (values.hook) {
    try {
      const input = JSON.parse((await readStdin(STDIN_MS)) || '{}');
      if (typeof input.message === 'string') message = input.message;
      if (values.dir === undefined && typeof input.cwd === 'string') dir = input.cwd;
    } catch {
      // not JSON: use the default message
    }
    message ||= 'Claude Code needs you in the terminal';
  } else if (!message.trim()) {
    process.stderr.write('vision-ide notify: give a message, or use --hook\n');
    return 1;
  }
  try {
    const project = findProject(dir);
    const info = project && readServerInfo(project.visionDir);
    if (info) {
      const { status } = await apiRequest(info, 'POST', '/api/agent/notify', { body: { message }, timeoutMs: REQUEST_MS });
      if (status === 200 || values.hook) return 0;
    }
  } catch {
    // the server is down: nothing to show the banner in
  }
  return values.hook ? 0 : 1;
}

/** @param {number} timeoutMs @returns {Promise<string>} what arrived on stdin in time */
function readStdin(timeoutMs) {
  if (process.stdin.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    let data = '';
    const done = () => {
      clearTimeout(timer);
      process.stdin.pause();
      process.stdin.destroy();
      resolve(data);
    };
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { data += d; });
    process.stdin.on('end', done);
    process.stdin.on('error', done);
  });
}
