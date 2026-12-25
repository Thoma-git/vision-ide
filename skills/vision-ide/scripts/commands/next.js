// @ts-check
/**
 * `vision-ide next [--json] [--dir path]`: what to work on (design §7): the leaves that can
 * start now, the blocking questions, the leaves to work out next, and the critical path.
 * Read-only. The exit code is 0 also when nothing is ready; 1 for usage errors or a
 * missing project.
 */
import { parseArgs } from 'node:util';
import { buildIndex } from '../lib/index.js';
import { formatNext, whatNext } from '../lib/next.js';
import { findProject } from '../lib/project.js';

/**
 * @param {string[]} argv
 * @returns {number}
 */
export function run(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { json: { type: 'boolean', default: false }, dir: { type: 'string' } },
    strict: true,
  });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide next: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const next = whatNext(buildIndex(project.visionDir));
  process.stdout.write(values.json ? `${JSON.stringify(next, null, 2)}\n` : formatNext(next));
  return 0;
}
