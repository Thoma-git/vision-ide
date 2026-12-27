// @ts-check
/** The skill's version: from its package.json, and when its code last changed. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path of the skill folder (the one holding SKILL.md). */
export const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * A server that runs older code must be replaced after any update, also one that didn't
 * change the version number (a `git pull`, a branch): so the newest file's time is part of it.
 * @returns {string}
 */
export function skillVersion() {
  let newest = 0;
  for (const folder of ['scripts', 'assets']) {
    for (const e of readdirSync(join(SKILL_DIR, folder), { recursive: true, withFileTypes: true })) {
      if (e.isFile()) newest = Math.max(newest, Math.floor(statSync(join(e.parentPath, e.name)).mtimeMs));
    }
  }
  return `${String(JSON.parse(readFileSync(join(SKILL_DIR, 'package.json'), 'utf8')).version)}+${newest.toString(36)}`;
}
