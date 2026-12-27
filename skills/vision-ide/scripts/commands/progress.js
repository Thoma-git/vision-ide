// @ts-check
/**
 * `vision-ide progress <phase> [step…] [--at n] [--of n] | --end` (design §16.1): what a
 * long job is doing now, shown on the page while it runs.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { RUNTIME_DIR } from '../lib/lock.js';
import { touchServer } from '../lib/notify-server.js';
import { findProject } from '../lib/project.js';
import { PHASES } from '../../assets/shared/phases.js';

export const PROGRESS_FILE = `${RUNTIME_DIR}/progress.json`;

/** @param {string[]} argv @returns {Promise<number>} */
export async function run(argv) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: { at: { type: 'string' }, of: { type: 'string' }, end: { type: 'boolean', default: false }, dir: { type: 'string' } },
  });
  const project = findProject(values.dir ?? process.cwd());
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide progress: ${message}\n`);
    return 1;
  };
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const path = join(project.visionDir, ...PROGRESS_FILE.split('/'));
  if (values.end) rmSync(path, { force: true });
  else {
    const [phase, ...step] = positionals;
    if (!PHASES.some((p) => p.id === phase)) return fail(`the phases are: ${PHASES.map((p) => p.id).join(', ')}`);
    const [at, of] = [values.at, values.of].map((v) => (v === undefined ? undefined : Number(v)));
    if ([at, of].some((n) => n !== undefined && !Number.isInteger(n))) return fail('--at and --of are whole numbers');
    mkdirSync(join(project.visionDir, RUNTIME_DIR), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ phase, step: step.join(' ').slice(0, 200), ...(at === undefined ? {} : { at }), ...(of === undefined ? {} : { of }), updated: new Date().toISOString() })}\n`);
  }
  await touchServer(project.visionDir);
  process.stdout.write(values.end ? 'progress: finished\n' : 'progress shown on the page\n');
  return 0;
}
