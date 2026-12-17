// @ts-check
/**
 * `vision-ide wait [--after seq] [--timeout s] [--dir path]`: for hosts without a Monitor
 * (design §6.3; G1 makes Claude Code the only v1 host). Blocks until there is a waking
 * event after <seq> (default: the last acknowledged one), then prints the wake line;
 * after the timeout (default 110 s, under a 2-minute tool limit) it says nothing came.
 */
import { parseArgs } from 'node:util';
import { wakeLine } from '../lib/loop.js';
import { findProject } from '../lib/project.js';
import { readAgent } from '../lib/server/agent.js';
import { readEvents } from '../lib/server/events.js';

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values } = parseArgs({ args: argv, options: { after: { type: 'string' }, timeout: { type: 'string' }, dir: { type: 'string' } }, strict: true });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide wait: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const after = values.after === undefined ? readAgent(project.visionDir).handled : Number(values.after);
  const timeout = values.timeout === undefined ? 110 : Number(values.timeout);
  if (!Number.isInteger(after) || after < 0 || !(timeout > 0)) {
    process.stderr.write('vision-ide wait: --after is a seq number and --timeout a number of seconds\n');
    return 1;
  }
  const deadline = Date.now() + timeout * 1000;
  for (;;) {
    const waking = readEvents(project.visionDir, after).filter((e) => e.wake);
    if (waking.length) {
      process.stdout.write(`${wakeLine(waking)}\n`);
      return 0;
    }
    if (Date.now() >= deadline) {
      process.stdout.write(`vision-ide: nothing new after #${after} in ${timeout} s\n`);
      return 0;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
