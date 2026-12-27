// @ts-check
/** `vision-ide stop [--dir path]`: stop this checkout's server (G18). */
import { parseArgs } from 'node:util';
import { findProject } from '../lib/project.js';
import { stopServer } from '../lib/server/runtime.js';

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values } = parseArgs({ args: argv, options: { dir: { type: 'string' } }, strict: true });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide stop: no .vision-ide/ folder here or above\n');
    return 1;
  }
  const outcome = await stopServer(project.visionDir);
  process.stdout.write(outcome === 'stopped' ? 'vision-ide server stopped\n' : 'vision-ide server was not running\n');
  return 0;
}
