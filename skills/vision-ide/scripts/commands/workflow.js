// @ts-check
/**
 * `vision-ide workflow [id] [--dir path]`: the workflows in effect (G17; design §9.1).
 * Without an id, one line per workflow; with one, its steps and the parts of its
 * reference they use, so the agent can follow it after one command. A project file in
 * .vision-ide/workflows/ replaces the shipped recipe with the same id. Outside a project
 * it shows the shipped workflows.
 */
import { parseArgs } from 'node:util';
import { buildIndex } from '../lib/index.js';
import { findProject } from '../lib/project.js';
import { effectiveWorkflows, formatWorkflow, formatWorkflowList } from '../lib/workflows.js';

/**
 * @param {string[]} argv
 * @returns {number}
 */
export function run(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: { dir: { type: 'string' } }, allowPositionals: true, strict: true });
  if (positionals.length > 1) {
    process.stderr.write('vision-ide workflow: give one workflow id, or none to list them\n');
    return 1;
  }
  const project = findProject(values.dir ?? process.cwd());
  const workflows = effectiveWorkflows(project ? buildIndex(project.visionDir) : null);
  const [id] = positionals;
  if (id === undefined) {
    process.stdout.write(formatWorkflowList(workflows));
    return 0;
  }
  const wf = workflows.get(id);
  if (!wf) {
    process.stderr.write(`vision-ide workflow: there is no workflow "${id}" (there are: ${[...workflows.keys()].join(', ') || 'none'})\n`);
    return 1;
  }
  process.stdout.write(formatWorkflow(wf, new Set(workflows.keys())));
  return 0;
}
