// @ts-check
/**
 * `vision-ide validate [--json] [--dir <project>]`: check .vision-ide/ (design §5.1).
 * Exit code 0 when there are no errors (warnings are fine), 1 otherwise.
 */
import { parseArgs } from 'node:util';
import { buildIndex } from '../lib/index.js';
import { findProject } from '../lib/project.js';
import { formatResult, validateIndex } from '../lib/validate.js';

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
    process.stderr.write('vision-ide validate: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const result = validateIndex(buildIndex(project.visionDir));
  process.stdout.write(values.json ? `${JSON.stringify(result, null, 2)}\n` : formatResult(result));
  return result.ok ? 0 : 1;
}
