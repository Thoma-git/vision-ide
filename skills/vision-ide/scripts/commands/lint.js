// @ts-check
/**
 * `vision-ide lint [--json] [--dir path]`: report what has gone stale (design §5.5).
 * Findings are advice, so the exit code is 0 whenever lint ran; 1 only for usage errors
 * or a missing project.
 */
import { parseArgs } from 'node:util';
import { buildIndex } from '../lib/index.js';
import { formatLint, lintProject } from '../lib/lint.js';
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
    process.stderr.write('vision-ide lint: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const result = lintProject(buildIndex(project.visionDir));
  process.stdout.write(values.json ? `${JSON.stringify(result, null, 2)}\n` : formatLint(result));
  return 0;
}
