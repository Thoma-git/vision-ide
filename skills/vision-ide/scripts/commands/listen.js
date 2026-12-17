// @ts-check
/**
 * `vision-ide listen [--dir path]`: the Monitor command (design §6.3, G6).
 *
 * It follows the server's event stream as the agent's listener and prints exactly one
 * line per batch of waking events (debounced 500 ms, at most 2 s), which the Monitor
 * turns into a notification for the agent. It prints nothing else. When the server is
 * down or restarts, it reconnects quietly (reading server.json again). Waking events not
 * yet acknowledged are announced once when it connects, e.g. after /clear.
 */
import { parseArgs } from 'node:util';
import { followStream, wakeLine } from '../lib/loop.js';
import { findProject } from '../lib/project.js';
import { readServerInfo } from '../lib/server/runtime.js';

const DEBOUNCE_MS = 500;
const MAX_WAIT_MS = 2000;
const RETRY_MS = 1000;

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values } = parseArgs({ args: argv, options: { dir: { type: 'string' } }, strict: true });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide listen: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }

  let announced = 0;
  /** @type {import('../lib/loop.js').EventRef[]} */
  let queue = [];
  let firstQueued = 0;
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const flush = () => {
    clearTimeout(timer);
    if (queue.length) process.stdout.write(`${wakeLine(queue)}\n`);
    queue = [];
  };
  /** @param {{ seq: number, type: string, wake?: boolean }[]} events */
  const add = (events) => {
    const fresh = events.filter((e) => e.wake !== false && e.seq > announced);
    if (!fresh.length) return;
    announced = Math.max(announced, ...fresh.map((e) => e.seq));
    if (!queue.length) firstQueued = Date.now();
    queue.push(...fresh);
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(DEBOUNCE_MS, firstQueued + MAX_WAIT_MS - Date.now())));
  };
  const stop = () => {
    flush();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  for (;;) {
    const info = readServerInfo(project.visionDir);
    if (info) {
      await followStream(info, 'listen', (event, data) => {
        if (event === 'hello' && Array.isArray(data?.pending)) add(data.pending);
        if (event === 'events' && Array.isArray(data?.events)) add(data.events);
      });
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}
