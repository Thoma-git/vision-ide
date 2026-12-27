// @ts-check
/**
 * `vision-ide archive <node-id> [--check] [--json] [--dir path]`: move a done leaf's
 * answered questions and expired research to archive/ (design §5.5). Exit code 0 when
 * the move is valid (or there is nothing to move), 1 otherwise.
 */
import { parseArgs } from 'node:util';
import { planArchive } from '../lib/archive.js';
import { buildIndex } from '../lib/index.js';
import { applyPatch, formatPatchResult } from '../lib/patch.js';
import { findProject } from '../lib/project.js';

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      check: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      dir: { type: 'string' },
    },
    allowPositionals: true,
    strict: true,
  });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide archive: ${message}\n`);
    return 1;
  };
  if (positionals.length !== 1) return fail('give one node id, e.g. vision-ide archive auth-login');
  const nodeId = positionals[0];
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');

  const plan = planArchive(buildIndex(project.visionDir), nodeId);
  if ('error' in plan) return fail(plan.error);
  if (!plan.ids.length) {
    process.stdout.write(values.json ? `${JSON.stringify({ ok: true, archived: [] })}\n` : `archive: nothing to archive for ${nodeId}\n`);
    return 0;
  }
  const result = await applyPatch(project.visionDir, { ops: plan.ids.map((id) => ({ op: 'archive', id })) }, { check: values.check });
  if (values.json) {
    process.stdout.write(`${JSON.stringify({ ...result, archived: result.ok ? plan.ids : [] }, null, 2)}\n`);
  } else if (!result.ok) {
    process.stdout.write(formatPatchResult(result).replace(/^patch: /m, 'archive: '));
  } else {
    const moved = result.wrote.map((to) => `archived ${to.replace(/^archive\//, '')} → ${to}`);
    const n = plan.ids.length;
    const summary = result.applied ? `archive: ok (${n} record${n === 1 ? '' : 's'} archived for ${nodeId})` : `archive --check: ok, nothing written (${n} record${n === 1 ? '' : 's'} would be archived)`;
    process.stdout.write(`${[...moved, summary].join('\n')}\n`);
  }
  return result.ok ? 0 : 1;
}
