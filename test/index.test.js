// @ts-check
// T0.2: the project index (design §4.1, §4.5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ancestors, buildIndex, descendants, isLeaf } from '../skills/vision-ide/scripts/lib/index.js';
import { serializeFrontmatterDoc } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { DECISION, QUESTION, RESEARCH } from '../skills/vision-ide/scripts/lib/schema.js';
import { makeVisionDir, nodeMd } from './helpers.js';

/**
 * @param {string} id
 * @param {'system'|'work'} graph
 * @param {string} [title]
 */
const node = (id, graph, title = id) => nodeMd({ id, title, graph, status: 'fog' });

/** A 3-level system map and a 3-level work graph. Folder names differ from ids on purpose. */
const THREE_LEVELS = {
  'system/app/node.md': node('app', 'system'),
  'system/app/frontend/node.md': node('frontend', 'system'),
  'system/app/backend/node.md': node('backend', 'system'),
  'system/app/backend/auth/node.md': node('backend-auth', 'system'),
  'system/app/backend/database/node.md': node('backend-database', 'system'),
  'work/design/node.md': node('design', 'work'),
  'work/design/sheet/node.md': node('design-sheet', 'work'),
  'work/design/wireframes/node.md': node('wireframes', 'work'),
  'work/security/node.md': node('security', 'work'),
  'work/security/hardening/node.md': node('hardening', 'work'),
  'work/security/hardening/rate-limit/node.md': node('rate-limit', 'work'),
  'decisions/d-20261217-k3f9-use-postgres.md': serializeFrontmatterDoc({ id: 'd-20261217-k3f9', title: 'Use Postgres', status: 'accepted', created: '2026-12-17T10:00:00Z' }, 'Why.', DECISION),
  'questions/q-20261217-x2pd-sessions.md': serializeFrontmatterDoc({ id: 'q-20261217-x2pd', status: 'open', created: '2026-12-17T10:00:00Z', template: 'text-options', prompt: 'Where?' }, '', QUESTION),
  'research/r-20261216-9cvb-animation.md': serializeFrontmatterDoc({ id: 'r-20261216-9cvb', question: 'Which?', created: '2026-12-16T09:00:00Z', recheck_after: '2027-03-16' }, 'Summary.', RESEARCH),
  'archive/decisions/d-20250101-0000-old.md': '---\nid: d-20250101-0000\n---\n',
  'system/README.md': 'stray file: ignored',
  'work/.DS_Store': 'hidden: ignored',
};

test('indexes a 3-level fixture with the expected parents and children', (t) => {
  const index = buildIndex(makeVisionDir(t, THREE_LEVELS));
  assert.deepEqual(index.problems, []);
  assert.deepEqual(index.roots, { system: ['app'], work: ['design', 'security'] });

  /** @param {string} id */
  const get = (id) => {
    const n = index.nodes.get(id);
    assert.ok(n, `missing node ${id}`);
    return n;
  };
  assert.deepEqual(get('app').children, ['backend', 'frontend'], 'children are ordered by folder name');
  assert.deepEqual(get('backend').children, ['backend-auth', 'backend-database']);
  assert.deepEqual(get('design').children, ['design-sheet', 'wireframes']);
  assert.deepEqual(get('hardening').children, ['rate-limit']);
  assert.equal(get('backend-auth').parent, 'backend');
  assert.equal(get('app').parent, null);

  const rateLimit = get('rate-limit');
  assert.equal(rateLimit.graph, 'work');
  assert.equal(rateLimit.depth, 2);
  assert.equal(rateLimit.dir, 'work/security/hardening/rate-limit');
  assert.equal(rateLimit.file, 'work/security/hardening/rate-limit/node.md');
  assert.equal(rateLimit.data.title, 'rate-limit');

  assert.deepEqual(ancestors(index, 'rate-limit'), ['security', 'hardening']);
  assert.deepEqual(ancestors(index, 'app'), []);
  assert.deepEqual(descendants(index, 'security'), ['hardening', 'rate-limit']);
  assert.deepEqual(descendants(index, 'app'), ['backend', 'backend-auth', 'backend-database', 'frontend']);
  assert.ok(isLeaf(index, 'wireframes'));
  assert.ok(!isLeaf(index, 'design'));
  assert.equal(index.nodes.size, 11);
});

test('indexes decisions, questions and research; never reads archive/', (t) => {
  const index = buildIndex(makeVisionDir(t, THREE_LEVELS));
  assert.deepEqual(
    [...index.records.values()].map((r) => [r.id, r.kind, r.file]),
    [
      ['d-20261217-k3f9', 'decision', 'decisions/d-20261217-k3f9-use-postgres.md'],
      ['q-20261217-x2pd', 'question', 'questions/q-20261217-x2pd-sessions.md'],
      ['r-20261216-9cvb', 'research', 'research/r-20261216-9cvb-animation.md'],
    ],
  );
  assert.equal(index.records.get('d-20261217-k3f9')?.body, 'Why.');
  assert.ok(!index.records.has('d-20250101-0000'), 'archive/ must not be indexed');
});

test('an empty or missing .vision-ide/ gives an empty index', (t) => {
  const index = buildIndex(makeVisionDir(t, {}));
  assert.equal(index.nodes.size, 0);
  assert.deepEqual(index.roots, { system: [], work: [] });
  assert.deepEqual(index.problems, []);
});

test('bad content becomes problems instead of errors', (t) => {
  const index = buildIndex(makeVisionDir(t, {
    'system/app/node.md': node('app', 'system'),
    'system/app/misc/child/node.md': node('lost-child', 'system'),
    'work/design/node.md': node('design', 'work'),
    'work/design-copy/node.md': node('design', 'work'),
    'work/design-copy/inner/node.md': node('inner', 'work'),
    'work/broken/node.md': '---\nid: broken\ntitle: [unclosed\n---\n',
    'work/anonymous/node.md': nodeMd({ title: 'No id', graph: 'work', status: 'fog' }),
    'decisions/d-20261217-aaaa-a.md': '---\nid: d-20261217-aaaa\n---\n',
    'decisions/d-20261217-aaaa-b.md': '---\nid: d-20261217-aaaa\n---\n',
    'questions/notes.txt': 'not markdown: ignored',
  }));
  assert.deepEqual(
    index.problems.map((p) => [p.rule, p.file]),
    [
      ['duplicate-id', 'decisions/d-20261217-aaaa-b.md'],
      ['orphan-folder', 'system/app/misc'],
      ['missing-id', 'work/anonymous/node.md'],
      ['parse-error', 'work/broken/node.md'],
      ['duplicate-id', 'work/design-copy/node.md'],
    ],
  );
  assert.match(index.problems[4].message, /already used by work\/design\/node\.md/);
  assert.deepEqual([...index.nodes.keys()].sort(), ['app', 'design'], 'nodes under a bad node are skipped');
});
