// @ts-check
/**
 * Finding the project a command works on.
 *
 * The project root is the nearest folder, from the start folder upwards, that contains
 * `.vision-ide/`. The search stops at the git repository root (a folder holding `.git`),
 * so a command run inside one repo never picks up another repo's model. In a git
 * worktree, `.git` is a file, which counts too.
 */
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

export const VISION_DIR = '.vision-ide';

/**
 * @param {string} start folder to start from
 * @returns {{ root: string, visionDir: string } | null}
 */
export function findProject(start) {
  // A branch's worktree (design §16.5) works on the plan of the checkout that made it.
  const outer = resolve(start).split(`${sep}${join(VISION_DIR, 'runtime', 'worktrees')}${sep}`);
  let dir = outer[0];
  for (;;) {
    const candidate = join(dir, VISION_DIR);
    if (existsSync(candidate) && statSync(candidate).isDirectory()) return { root: dir, visionDir: candidate };
    if (existsSync(join(dir, '.git'))) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The root of the git repository around a folder (the nearest folder holding `.git`).
 * @param {string} start
 * @returns {string | null}
 */
export function findRepoRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
