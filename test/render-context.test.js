// @ts-check
// T2.8: render-context, the bundle for work on one node (VISION §8; design §9.5). The
// fixture's bundle equals a checked-in file; sections keep their order and headings;
// a bundle over the budget names its biggest section; an unknown node fails.
//
// After a deliberate change to the bundle or to the shipped concerns, rewrite the expected
// file with: UPDATE_EXPECTED=1 node --test test/render-context.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUDGET, HEADINGS, neighbours } from '../skills/vision-ide/scripts/lib/context.js';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { makeVisionDir, nodeMd } from './helpers.js';
import { cli } from './server-helpers.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/render-context/project', import.meta.url));
const EXPECTED = fileURLToPath(new URL('./fixtures/render-context/expected.txt', import.meta.url));
const SECTIONS = HEADINGS.map((h) => `## ${h}`);

/**
 * The `## ` headings a markdown reader sees: those outside code fences.
 * @param {string} text
 */
const headings = (text) => {
  /** @type {string[]} */
  const out = [];
  let fence = '';
  for (const line of text.split('\n')) {
    const ticks = /^(`{3,})/.exec(line)?.[1];
    if (fence) {
      if (ticks && line.trim() === fence) fence = '';
    } else if (ticks) fence = ticks;
    else if (line.startsWith('## ')) out.push(line);
  }
  return out;
};

/** @param {string} id @param {Record<string, unknown>} [more] */
const sys = (id, more = {}) => nodeMd({ id, title: id, graph: 'system', status: 'sketched', summary: `The ${id}.`, ...more });

test("the fixture node's bundle equals the checked-in file", () => {
  const r = cli('render-context', 'recipe-form', '--dir', FIXTURE);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '', 'no budget warning');
  if (process.env.UPDATE_EXPECTED) writeFileSync(EXPECTED, r.stdout);
  assert.equal(r.stdout, readFileSync(EXPECTED, 'utf8'));
  // what the fixture is there to show
  assert.deepEqual(headings(r.stdout), SECTIONS, "the vision's ## Later stays inside its fence");
  assert.match(r.stdout, /^```markdown\n# Recipe box\n[^`]*\n## Later\n```\n\(more in the file\)$/m);
  assert.match(r.stdout, /^- schema: Database schema \(done; frontend depends-on\)\./m, "an ancestor's edge applies to the node");
  assert.match(r.stdout, /^- photos: Photo storage \(ready; informs this\)\./m);
  assert.match(r.stdout, /^- recipe-list: Recipe list \(fog; this informs\)\.$/m, 'a fog node has no summary');
  assert.match(r.stdout, /d-20261201-a1b2 \(accepted; nodes: db\)/, 'linked through a neighbour (api lists it)');
  assert.match(r.stdout, /d-20261207-m1n2 \(declined; whole project\).*Back when audience is team or public\./);
  assert.doesNotMatch(r.stdout, /d-20261202-c3d4/, 'a superseded decision is left out');
  assert.match(r.stdout, /d-20261203-e5f6 \(accepted; nodes: recipe-list\)/, "a neighbour's decision");
  assert.doesNotMatch(r.stdout, /d-20261204-r5s6/, 'a decision two hops away (on web) is left out');
  assert.match(r.stdout, /^Decided: automated-tests \(accepted in d-20261206-j9k0\), ci-with-tests \(declined in d-20261207-m1n2\)\.$/m);
});

test('a node with nothing around it still gets every section, each saying it is empty', (t) => {
  const visionDir = makeVisionDir(t, { 'system/lone/node.md': sys('lone') });
  const r = cli('render-context', 'lone', '--dir', dirname(visionDir));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(headings(r.stdout), SECTIONS);
  for (const empty of ['## Ancestors\nnone: a top-level node\n', '## Children\nnone: a leaf\n', '## Neighbours\nnone\n', '## Decisions\nnone\n']) {
    assert.ok(r.stdout.includes(empty), empty);
  }
  assert.match(r.stdout, /## Project\nNo profile yet/);
  assert.match(r.stdout, /## Concerns\nnot known yet: they depend on the profile/);
});

test("neighbours: one hop through edges and touches either way and the ancestors' edges; merged, without the node's own line", (t) => {
  const visionDir = makeVisionDir(t, {
    'system/top/node.md': sys('top', { edges: [{ to: 'other', kind: 'uses' }, { to: 'mid', kind: 'uses' }] }),
    'system/top/mid/node.md': sys('mid', { edges: [{ to: 'other', kind: 'uses' }, { to: 'top', kind: 'uses' }, { to: 'ghost', kind: 'uses' }], touches: ['other'] }),
    'system/other/node.md': sys('other', { edges: [{ to: 'mid', kind: 'emits' }] }),
    'system/far/node.md': sys('far', { edges: [{ to: 'other', kind: 'uses' }] }),
  });
  const near = neighbours(buildIndex(visionDir), 'mid');
  assert.deepEqual([...near], [['other', ['this uses', 'this touches', 'top uses', 'emits this']]]);
});

test('over the budget, the bundle is still printed, and stderr names the biggest section and how to trim it', (t) => {
  const long = 'A summary long enough to fill a budget quickly, and a little more besides, so that one hundred of them pass the mark. '.repeat(2).trim();
  /** @type {Record<string, string>} */
  const files = { 'system/hub/node.md': sys('hub') };
  for (let i = 0; i < 100; i++) files[`system/n${String(i).padStart(3, '0')}/node.md`] = sys(`n${String(i).padStart(3, '0')}`, { summary: long, edges: [{ to: 'hub', kind: 'uses' }] });
  const visionDir = makeVisionDir(t, files);
  const r = cli('render-context', 'hub', '--dir', dirname(visionDir));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.length > BUDGET);
  assert.deepEqual(headings(r.stdout), SECTIONS);
  assert.match(r.stderr, /^vision-ide render-context: the bundle is [\d,]+ characters, over the budget of 24,000 \(about 6K tokens\)\. The biggest section is Neighbours \([\d,]+\): group the linked nodes under a parent and link to the parent instead\.\n$/);
});

test('an unknown node or a missing id exits 1', () => {
  let r = cli('render-context', 'nope', '--dir', FIXTURE);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'vision-ide render-context: there is no node "nope"\n');
  r = cli('render-context', '--dir', FIXTURE);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /give one node id/);
});
