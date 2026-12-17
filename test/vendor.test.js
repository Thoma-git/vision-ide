// @ts-check
// T0.1 acceptance: vendored libraries are exactly what VENDORED.md / SHA256SUMS say,
// carry their licences, and load the way the design expects (docs/design.md §3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const VENDOR = fileURLToPath(new URL('../skills/vision-ide/assets/vendor/', import.meta.url));
const OWN_FILES = new Set(['SHA256SUMS', 'VENDORED.md']);

/** @param {string} dir @returns {string[]} paths relative to dir, '/'-separated */
function listFiles(dir) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} d */
  const walk = (d) => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

const libraries = readdirSync(VENDOR).filter((d) => statSync(join(VENDOR, d)).isDirectory());

test('there are exactly the two approved vendored libraries', () => {
  assert.deepEqual(libraries.sort(), ['elkjs', 'yaml']);
});

for (const lib of libraries) {
  const dir = join(VENDOR, lib);

  test(`${lib}: has a licence file and VENDORED.md`, () => {
    assert.ok(readdirSync(dir).some((f) => /^LICEN[CS]E/i.test(f)), 'licence file missing');
    assert.ok(existsSync(join(dir, 'VENDORED.md')), 'VENDORED.md missing');
  });

  test(`${lib}: every file matches SHA256SUMS, and SHA256SUMS covers every file`, () => {
    /** @type {Map<string, string>} */
    const sums = new Map();
    for (const line of readFileSync(join(dir, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean)) {
      const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
      assert.ok(m, `malformed SHA256SUMS line: ${line}`);
      sums.set(m[2], m[1]);
    }
    const files = listFiles(dir).filter((f) => !OWN_FILES.has(f));
    assert.deepEqual([...sums.keys()].sort(), files, 'SHA256SUMS and folder contents differ');
    for (const [file, expected] of sums) {
      const actual = createHash('sha256').update(readFileSync(join(dir, file))).digest('hex');
      assert.equal(actual, expected, `${lib}/${file} was modified`);
    }
  });
}

test('yaml loads as an ES module in Node and round-trips frontmatter-style data', async () => {
  const YAML = (await import('../skills/vision-ide/assets/vendor/yaml/index.js')).default;
  const doc = { id: 'backend-auth', status: 'fog', edges: [{ to: 'backend-db', kind: 'uses' }] };
  assert.deepEqual(YAML.parse(YAML.stringify(doc)), doc);
});

test('elkjs lays out a small nested graph in Node (fake worker, as in elkjs main.js)', async () => {
  const require = createRequire(import.meta.url);
  const ELK = require(join(VENDOR, 'elkjs', 'elk-api.js')).default;
  const { Worker } = require(join(VENDOR, 'elkjs', 'elk-worker.min.js'));
  const elk = new ELK({ workerFactory: (/** @type {string} */ url) => new Worker(url) });
  const graph = {
    id: 'root',
    layoutOptions: { 'elk.algorithm': 'layered', 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' },
    children: [
      { id: 'backend', children: [{ id: 'auth', width: 40, height: 20 }, { id: 'db', width: 40, height: 20 }] },
      { id: 'frontend', width: 40, height: 20 },
    ],
    edges: [
      { id: 'e1', sources: ['frontend'], targets: ['auth'] },
      { id: 'e2', sources: ['auth'], targets: ['db'] },
    ],
  };
  const laid = await elk.layout(graph);
  const backend = laid.children.find((/** @type {{id: string}} */ c) => c.id === 'backend');
  assert.ok(Number.isFinite(backend.x) && backend.width > 0, 'parent got a position and size');
  assert.equal(backend.children.length, 2);
  // No terminateWorker(): in Node the fake worker runs in-process and has no terminate().
});
