// @ts-check
/**
 * `vision-ide branch <group> [status | commit | push | pr | close]` (design §16.5): the branch of a
 * group of related nodes, in a worktree of its own. Never the main branch.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { BranchError, branchStatus, closeBranch, commitBranch, openBranch, openPr, pushBranch } from '../lib/branches.js';
import { buildIndex } from '../lib/index.js';
import { loadModel } from '../lib/model.js';
import { applyPatch } from '../lib/patch.js';
import { findProject } from '../lib/project.js';

/** @param {string[]} argv @returns {Promise<number>} */
export async function run(argv) {
  const { values, positionals: [group, action = 'open'] } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { message: { type: 'string', short: 'm' }, dir: { type: 'string' } } });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide branch: ${message}\n`);
    return 1;
  };
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  if (!group) return fail('name the work node that groups the related nodes');
  const { root, visionDir } = project;
  const index = buildIndex(visionDir);
  try {
    switch (action) {
      case 'open': {
        const b = openBranch(root, index, loadModel(index), group);
        process.stdout.write(`${b.created ? 'created' : 'already there'}: ${b.path}\nbranch ${b.branch}${b.base ? `, from ${b.base}` : ''}\n${b.others?.length ? `it also builds on ${b.others.join(', ')}: merge those into it before you start\n` : ''}work only in that folder; commit with vision-ide branch ${group} commit\n`);
        return 0;
      }
      case 'status': {
        const s = branchStatus(root, index, group);
        process.stdout.write(`${s.branch}: ${s.merged ? 'merged' : `${s.commits} commit${s.commits === 1 ? '' : 's'} ahead of main`}${s.dirty ? `, ${s.dirty} uncommitted file${s.dirty === 1 ? '' : 's'}` : ''}${s.path ? `\n${s.path}` : ', no worktree'}\n`);
        return 0;
      }
      case 'commit': {
        const message = values.message ?? (process.stdin.isTTY ? '' : readFileSync(0, 'utf8'));
        if (!message.trim()) return fail('give the commit message on stdin or with -m');
        process.stdout.write(`committed ${commitBranch(root, index, group, message)}\n`);
        return 0;
      }
      case 'push':
        process.stdout.write(`pushed ${pushBranch(root, index, group)}\n`);
        return 0;
      case 'pr': {
        const url = openPr(root, index, loadModel(index), group);
        await applyPatch(visionDir, { ops: [{ op: 'update', id: group, set: { pr: url } }] });
        process.stdout.write(`pull request: ${url}\nthe user merges it, never you\n`);
        return 0;
      }
      case 'close':
        closeBranch(root, index, group);
        process.stdout.write('worktree removed; the branch itself is kept\n');
        return 0;
      default: return fail(`unknown action "${action}"; use status, commit, push, pr or close`);
    }
  } catch (err) {
    if (err instanceof BranchError) return fail(err.message);
    throw err;
  }
}
