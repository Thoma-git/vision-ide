// @ts-check
/**
 * `vision-ide guard [install | remove | --hook]` (design §16.5): keep the agent off the main
 * branch. Without an action it says what protects it now, here and on GitHub. As a hook
 * it never fails a tool call by accident: when anything goes wrong it says nothing.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { mainBranch } from '../lib/branches.js';
import { guardState, installGuard, removeGuard } from '../lib/claude-settings.js';
import { guardAnswer } from '../lib/guard.js';
import { findProject } from '../lib/project.js';

/** @param {string[]} argv @returns {number} */
export function run(argv) {
  const { values, positionals: [action] } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { hook: { type: 'boolean', default: false }, dir: { type: 'string' } } });
  if (values.hook) {
    try {
      const answer = guardAnswer(JSON.parse(readFileSync(0, 'utf8')));
      if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
    } catch {
      // not ours to judge
    }
    return 0;
  }
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide guard: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const { root } = project;
  if (action === 'install' || action === 'remove') {
    const done = action === 'install' ? installGuard(root) : removeGuard(root);
    process.stdout.write(`${done.lines.join('\n')}\n`);
    return done.ok ? 0 : 1;
  }
  if (action !== undefined) {
    process.stderr.write(`vision-ide guard: unknown action "${action}"; use install or remove\n`);
    return 1;
  }
  const main = mainBranch(root);
  const lines = [`here: ${guardState(root) === 'ok' ? `the agent can't commit, merge or push to ${main}` : 'not installed (vision-ide guard install)'}`];
  const repo = spawnSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { cwd: root, encoding: 'utf8', timeout: 10_000 });
  if (repo.status === 0) {
    const name = repo.stdout.trim();
    const rules = spawnSync('gh', ['api', `repos/${name}/rules/branches/${main}`, '--jq', '[.[].type] | join(", ")'], { cwd: root, encoding: 'utf8', timeout: 10_000 });
    const classic = spawnSync('gh', ['api', `repos/${name}/branches/${main}`, '--jq', '.protected'], { cwd: root, encoding: 'utf8', timeout: 10_000 });
    const on = [rules.status === 0 ? rules.stdout.trim() : '', classic.status === 0 && classic.stdout.trim() === 'true' ? 'branch protection' : ''].filter(Boolean);
    lines.push(`GitHub: ${on.length ? on.join(', ') : rules.status === 0 || classic.status === 0 ? `no rule protects ${main}; the user can add one at https://github.com/${name}/settings/rules (require a pull request, block force pushes and deletion)` : 'could not be read'}`);
  } else lines.push('GitHub: not checked (no GitHub remote, or gh is not set up)');
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}
