// @ts-check
/**
 * `vision-ide review <node>` (design §16.6): store the manual for a human review, from stdin
 * (markdown). The page shows it with Approve and "Something is wrong".
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildIndex, REVIEWS_DIR } from '../lib/index.js';
import { findProject } from '../lib/project.js';

export const MAX_REVIEW = 30_000;

/** @param {string[]} argv @returns {number} */
export function run(argv) {
  const { values, positionals: [id] } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { dir: { type: 'string' } } });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide review: ${message}\n`);
    return 1;
  };
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const node = id ? buildIndex(project.visionDir).nodes.get(id) : undefined;
  if (node?.data.type !== 'human-review') return fail(`"${id ?? ''}" is not a human-review node`);
  const text = process.stdin.isTTY ? '' : readFileSync(0, 'utf8').trim();
  if (!text) return fail('give the manual on stdin');
  if (text.length > MAX_REVIEW) return fail(`the manual has ${text.length} characters; keep it under ${MAX_REVIEW}: only what is worth checking`);
  mkdirSync(join(project.visionDir, REVIEWS_DIR), { recursive: true });
  writeFileSync(join(project.visionDir, REVIEWS_DIR, `${id}.md`), `${text}\n`);
  process.stdout.write(`the manual is on the page, with the node ${id}\n`);
  return 0;
}
