// @ts-check
/**
 * Branches for groups of related nodes (VISION §19 H11, H12; design §16.5). Each group works in
 * a git worktree of its own under runtime/worktrees/, so the user's open files are never
 * touched. Every function here refuses the main branch; nothing is ever force-pushed.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { groupOf } from '../../assets/shared/flow.js';
import { leavesUnder } from '../../assets/shared/graph.js';
import { RUNTIME_DIR } from './lock.js';
import { git } from './survey.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('../../assets/shared/graph.js').Model} Model */

export class BranchError extends Error {}

/** @param {string} dir @param {string[]} args @param {string} [input] @returns {string} */
function must(dir, args, input) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', input });
  if (r.status !== 0) throw new BranchError((r.stderr || r.stdout || r.error?.message || 'git failed').trim());
  return r.stdout.trim();
}

/** The name of the main branch, e.g. `main`. @param {string} root @returns {string} */
export function mainBranch(root) {
  const remote = git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])?.trim();
  if (remote) return remote.replace(/^origin\//, '');
  for (const name of ['main', 'master']) if (git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]) !== null) return name;
  return git(root, ['config', 'init.defaultBranch'])?.trim() || 'main';
}

/** @param {string} root @param {string} ref */
const exists = (root, ref) => git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null;

/** Main as it is on the server when known, else the local one. @param {string} root */
const mainRef = (root) => (exists(root, `origin/${mainBranch(root)}`) ? `origin/${mainBranch(root)}` : mainBranch(root));

/** @param {ProjectIndex} index @param {string} group */
export const worktreeOf = (index, group) => join(index.visionDir, ...RUNTIME_DIR.split('/'), 'worktrees', group);

/** @param {ProjectIndex} index @param {string} group @returns {string} */
function branchOf(index, group) {
  const node = index.nodes.get(group);
  if (!node) throw new BranchError(`there is no node "${group}"`);
  if (typeof node.data.branch !== 'string') throw new BranchError(`"${group}" has no branch; set one on the node that groups the related work (branch: feat/…)`);
  return node.data.branch;
}

/** @param {string} root @param {string} branch @param {string} [pr] */
export function isMerged(root, branch, pr) {
  if (!exists(root, `refs/heads/${branch}`)) return false;
  const main = mainRef(root);
  const ahead = git(root, ['rev-list', '--count', `${main}..${branch}`])?.trim();
  const started = git(root, ['reflog', 'show', '--format=%H', branch])?.trim().split('\n').length ?? 1;
  if (ahead === '0' && started > 1) return true;
  if (!pr) return false; // a squash merge leaves other commits: ask GitHub
  const r = spawnSync('gh', ['pr', 'view', pr, '--json', 'state', '--jq', '.state'], { cwd: root, encoding: 'utf8', timeout: 15_000 });
  return r.status === 0 && r.stdout.trim() === 'MERGED';
}

/**
 * The branches this group builds on: those of the groups it depends on that aren't in main.
 * @param {string} root @param {ProjectIndex} index @param {Model} model @param {string} group
 * @returns {string[]}
 */
export function basesOf(root, index, model, group) {
  const targets = [group, ...leavesUnder(model, group)].flatMap((n) => (model.edges.get(n) ?? []).filter((e) => e.kind === 'depends-on').map((e) => e.to));
  const groups = new Set(targets.flatMap((t) => [groupOf(model, t), ...leavesUnder(model, t).map((l) => groupOf(model, l))]).filter((g) => g !== null && g !== group));
  return [...groups].flatMap((g) => {
    const data = index.nodes.get(String(g))?.data ?? {};
    const branch = String(data.branch);
    return exists(root, `refs/heads/${branch}`) && !isMerged(root, branch, typeof data.pr === 'string' ? data.pr : undefined) ? [branch] : [];
  });
}

/**
 * The group's worktree, created when it isn't there yet.
 * @param {string} root @param {ProjectIndex} index @param {Model} model @param {string} group
 * @returns {{ path: string, branch: string, created: boolean, base?: string, others?: string[] }}
 */
export function openBranch(root, index, model, group) {
  const branch = branchOf(index, group);
  if (branch === mainBranch(root)) throw new BranchError(`"${branch}" is the main branch; the agent never works on it`);
  const path = worktreeOf(index, group);
  if (existsSync(path)) return { path, branch, created: false };
  if (git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']) === null) throw new BranchError('the repository has no commit yet: the user makes the first one');
  git(root, ['worktree', 'prune']);
  if (exists(root, `refs/heads/${branch}`)) {
    must(root, ['worktree', 'add', path, branch]);
    return { path, branch, created: true };
  }
  if (git(root, ['remote', 'get-url', 'origin']) !== null) spawnSync('git', ['-C', root, 'fetch', '--quiet', 'origin', mainBranch(root)], { timeout: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const [base = mainRef(root), ...others] = basesOf(root, index, model, group);
  must(root, ['worktree', 'add', '--no-track', '-b', branch, path, base]);
  return { path, branch, created: true, base, others };
}

/** The worktree, checked: it exists and is on its own branch. @param {string} root @param {ProjectIndex} index @param {string} group */
function ready(root, index, group) {
  const branch = branchOf(index, group);
  const path = worktreeOf(index, group);
  if (!existsSync(path)) throw new BranchError(`there is no worktree yet: run vision-ide branch ${group}`);
  const now = must(path, ['branch', '--show-current']);
  if (now !== branch || now === mainBranch(root)) throw new BranchError(`the worktree is on "${now}", not on "${branch}"`);
  return { branch, path };
}

/** @param {string} root @param {ProjectIndex} index @param {string} group @param {string} message */
export function commitBranch(root, index, group, message) {
  const { path } = ready(root, index, group);
  // The plan lives in the main checkout; its copy on the branch stays as it was.
  must(path, ['add', '-A', '--', '.', ':(exclude).vision-ide']);
  if (git(path, ['diff', '--cached', '--quiet']) !== null) throw new BranchError('there is nothing to commit');
  must(path, ['commit', '-q', '-F', '-'], message);
  return must(path, ['log', '-1', '--format=%h %s']);
}

/** @param {string} root @param {ProjectIndex} index @param {string} group */
export function pushBranch(root, index, group) {
  const { branch, path } = ready(root, index, group);
  if (git(root, ['remote', 'get-url', 'origin']) === null) throw new BranchError(`this repo has no remote "origin". The user can merge it themselves: git switch ${mainBranch(root)}, then git merge ${branch}`);
  must(path, ['push', '--quiet', '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]);
  return branch;
}

/**
 * Push, and open the pull request (or find the one that is open).
 * @param {string} root @param {ProjectIndex} index @param {Model} model @param {string} group
 * @returns {string} its URL
 */
export function openPr(root, index, model, group) {
  const branch = pushBranch(root, index, group);
  const found = spawnSync('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url'], { cwd: root, encoding: 'utf8' });
  if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  const node = index.nodes.get(group);
  const review = leavesUnder(model, group).map((l) => join(index.visionDir, 'reviews', `${l}.md`)).find((f) => existsSync(f));
  const base = basesOf(root, index, model, group)[0] ?? mainBranch(root);
  const r = spawnSync('gh', ['pr', 'create', '--head', branch, '--base', base, '--title', String(node?.data.title ?? branch), '--body-file', '-'], {
    cwd: root, encoding: 'utf8', input: review ? readFileSync(review, 'utf8') : String(node?.data.summary ?? ''),
  });
  if (r.status !== 0) throw new BranchError(`the branch is pushed, but the pull request wasn't opened: ${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout.trim().split('\n').at(-1) ?? '';
}

/** @param {string} root @param {ProjectIndex} index @param {string} group */
export function branchStatus(root, index, group) {
  const branch = branchOf(index, group);
  const path = worktreeOf(index, group);
  if (!existsSync(path)) return { branch, path: null, commits: 0, dirty: 0, merged: isMerged(root, branch) };
  const pr = index.nodes.get(group)?.data.pr;
  return {
    branch, path,
    commits: Number(git(root, ['rev-list', '--count', `${mainRef(root)}..${branch}`])?.trim() ?? 0),
    dirty: (git(path, ['status', '--porcelain']) ?? '').split('\n').filter(Boolean).length,
    merged: isMerged(root, branch, typeof pr === 'string' ? pr : undefined),
  };
}

/** Remove the worktree of a merged branch; git keeps one with uncommitted changes. @param {string} root @param {ProjectIndex} index @param {string} group */
export function closeBranch(root, index, group) {
  const s = branchStatus(root, index, group);
  if (!s.path) throw new BranchError('it has no worktree');
  if (!s.merged) throw new BranchError(`"${s.branch}" isn't merged yet; its worktree stays`);
  must(root, ['worktree', 'remove', s.path]);
}
