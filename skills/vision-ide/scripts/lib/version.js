// @ts-check
/** The skill's version, from its package.json. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path of the skill folder (the one holding SKILL.md). */
export const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** @returns {string} */
export function skillVersion() {
  return String(JSON.parse(readFileSync(join(SKILL_DIR, 'package.json'), 'utf8')).version);
}
