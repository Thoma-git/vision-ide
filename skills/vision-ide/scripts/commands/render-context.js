// @ts-check
/**
 * `vision-ide render-context <node-id> [--dir path]`: the context bundle for work on one
 * node (VISION §8; design §9.5), to paste into a subagent's brief or read before breaking
 * the node down. Fixed sections: Project, Ancestors, Node, Children, Neighbours, Decisions,
 * Concerns (lib/context.js).
 *
 * Read-only. Above 24,000 characters (design §4.8) it still prints the bundle, and says on
 * stderr which section is the biggest and how to trim it. Exit 1 for usage errors, a
 * missing project or an unknown node.
 */
import { parseArgs } from 'node:util';
import { BUDGET, contextBundle, TRIM } from '../lib/context.js';
import { buildIndex } from '../lib/index.js';
import { findProject } from '../lib/project.js';

/** @param {string} message */
const fail = (message) => {
  process.stderr.write(`vision-ide render-context: ${message}\n`);
  return 1;
};

/** @param {number} n */
const count = (n) => n.toLocaleString('en-US');

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { dir: { type: 'string' } },
    allowPositionals: true,
    strict: true,
  });
  if (positionals.length !== 1) return fail('give one node id');
  const [id] = positionals;
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const index = buildIndex(project.visionDir);
  if (!index.nodes.has(id)) return fail(`there is no node "${id}"`);
  const bundle = await contextBundle(index, id);
  process.stdout.write(bundle.text);
  if (bundle.biggest) {
    const { heading, text } = bundle.biggest;
    process.stderr.write(`vision-ide render-context: the bundle is ${count(bundle.text.length)} characters, over the budget of ${count(BUDGET)} (about 6K tokens). `
      + `The biggest section is ${heading} (${count(text.length)}): ${TRIM[heading]}.\n`);
  }
  return 0;
}
