// @ts-check
// Type checking is opt-in per file (`checkJs` is off so vendored libraries aren't checked;
// see jsconfig.json). This test makes sure none of our own files silently opts out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OWN_CODE = ['skills/vision-ide/scripts', 'skills/vision-ide/assets/shared', 'skills/vision-ide/assets/ui', 'test'];

/** Sample projects that tests read as data, not our code. */
const FIXTURES = join(ROOT, 'test/fixtures');

/** @param {string} dir @returns {string[]} */
function jsFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (full === FIXTURES) return [];
    if (statSync(full).isDirectory()) return jsFiles(full);
    return /\.(m?js)$/.test(entry) ? [full] : [];
  });
}

test('every JS file of ours starts with // @ts-check (after an optional shebang)', () => {
  const files = OWN_CODE.flatMap((d) => jsFiles(join(ROOT, d)));
  assert.ok(files.length > 0);
  const missing = files.filter((f) => {
    const lines = readFileSync(f, 'utf8').split('\n');
    const first = lines[0].startsWith('#!') ? lines[1] : lines[0];
    return first?.trim() !== '// @ts-check';
  });
  assert.deepEqual(missing.map((f) => relative(ROOT, f)), []);
});
