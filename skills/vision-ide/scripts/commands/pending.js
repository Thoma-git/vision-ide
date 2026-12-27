// @ts-check
/**
 * `vision-ide pending [--json] [--dir path]`: the events the agent hasn't acknowledged
 * (design §6.3). It reads runtime/ directly, so it works while the server is down.
 */
import { parseArgs } from 'node:util';
import { formatPending } from '../lib/loop.js';
import { findProject } from '../lib/project.js';
import { readAgent } from '../lib/server/agent.js';
import { readEvents } from '../lib/server/events.js';

/**
 * @param {string[]} argv
 * @returns {number}
 */
export function run(argv) {
  const { values } = parseArgs({ args: argv, options: { json: { type: 'boolean', default: false }, dir: { type: 'string' } }, strict: true });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide pending: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const { handled } = readAgent(project.visionDir);
  const events = readEvents(project.visionDir, handled);
  process.stdout.write(values.json
    ? `${JSON.stringify({ handled, last: events.at(-1)?.seq ?? handled, events }, null, 2)}\n`
    : formatPending(events, handled));
  return 0;
}
