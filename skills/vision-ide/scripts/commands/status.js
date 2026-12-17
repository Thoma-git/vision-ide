// @ts-check
/**
 * `vision-ide status [--json] [--dir path]`: is this checkout's server running, and where.
 * The agent's status (listening, working) joins in T0.7.
 */
import { parseArgs } from 'node:util';
import { findProject } from '../lib/project.js';
import { liveServer } from '../lib/server/runtime.js';

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values } = parseArgs({ args: argv, options: { json: { type: 'boolean', default: false }, dir: { type: 'string' } }, strict: true });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide status: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const info = await liveServer(project.visionDir);
  if (values.json) {
    const server = info ? { running: true, url: info.url, pid: info.pid, port: info.port, started: info.started, version: info.version } : { running: false };
    process.stdout.write(`${JSON.stringify({ server })}\n`);
  } else {
    process.stdout.write(info ? `server: running at ${info.url} (pid ${info.pid}, since ${info.started})\n` : 'server: not running (start it with vision-ide serve)\n');
  }
  return 0;
}
