// @ts-check
// Shared test helpers: temporary .vision-ide/ trees built from a file map.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { serializeFrontmatterDoc } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { NODE } from '../skills/vision-ide/scripts/lib/schema.js';

/**
 * Create a temporary .vision-ide/ folder holding `files` (relative path → content).
 * It is deleted when the test ends.
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string>} files
 * @returns {string} absolute path of the .vision-ide/ folder
 */
export function makeVisionDir(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'vision-ide-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const visionDir = join(root, '.vision-ide');
  mkdirSync(visionDir);
  for (const [rel, content] of Object.entries(files)) {
    const path = join(visionDir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return visionDir;
}

/**
 * A canonical node.md.
 * @param {Record<string, unknown>} data
 * @param {string} [body]
 * @returns {string}
 */
export function nodeMd(data, body = '') {
  return serializeFrontmatterDoc(data, body, NODE);
}
