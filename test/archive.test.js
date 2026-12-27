// @ts-check
// T0.5 acceptance (docs/plan.md): after `archive`, validate still passes and the index no
// longer lists the archived files (design §5.5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { lintProject } from '../skills/vision-ide/scripts/lib/lint.js';
import { QUESTION, RESEARCH } from '../skills/vision-ide/scripts/lib/schema.js';
import { validateIndex } from '../skills/vision-ide/scripts/lib/validate.js';
import { makeVisionDir } from './helpers.js';
import { DEC, DECF, Q1, Q2F, T, baseModel, data, show, toFiles } from './model.js';

/** @typedef {import('./model.js').Model} Model */

const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));
const WIRE = 'work/design/wireframes/node.md';

const ANSWERED = 'q-20261210-ar01'; // about wireframes, answered      → archived
const OPEN = 'q-20261210-ar02'; //     about wireframes, still open    → stays
const WITHDRAWN = 'q-20261210-ar03'; // no node, listed by wireframes   → archived
const EXPIRED = 'r-20261101-ar04'; //   only wireframes, expired         → archived
const SHARED = 'r-20261101-ar05'; //    also used by a ready node        → stays
const FRESH = 'r-20261101-ar06'; //     not expired                      → stays

/** @param {string} id @param {Record<string, unknown>} fields */
const question = (id, fields) => ({
  schema: QUESTION, data: { id, status: 'open', created: T, template: 'text-options', prompt: `Question ${id}`, ...fields }, body: '',
});
/** @param {string} id @param {Record<string, unknown>} fields */
const research = (id, fields) => ({ schema: RESEARCH, data: { id, question: `Research ${id}`, created: T, ...fields }, body: 'Findings.' });

/** The base project, plus records around the done leaf `wireframes`. */
function model() {
  const m = baseModel();
  m[`questions/${ANSWERED}-a.md`] = question(ANSWERED, { node: 'wireframes', status: 'answered', answer: { option: 'A' }, decision: DEC });
  m[`questions/${OPEN}-b.md`] = question(OPEN, { node: 'wireframes' });
  m[`questions/${WITHDRAWN}-c.md`] = question(WITHDRAWN, { status: 'withdrawn' });
  m[`research/${EXPIRED}-d.md`] = research(EXPIRED, { recheck_after: '2026-12-01', nodes: ['wireframes'] });
  m[`research/${SHARED}-e.md`] = research(SHARED, { recheck_after: '2026-12-01', nodes: ['wireframes', 'design-sheet'] });
  m[`research/${FRESH}-f.md`] = research(FRESH, { recheck_after: '2027-06-01', nodes: ['wireframes'] });
  data(m, WIRE).questions = [ANSWERED, WITHDRAWN];
  // References into what gets archived must stay valid afterwards.
  data(m, DECF).research = ['r-20261216-9cvb', EXPIRED];
  data(m, Q2F).deps = [Q1, ANSWERED];
  return m;
}

/** @param {string[]} args */
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

/** @param {string} visionDir */
function treeHash(visionDir) {
  const h = createHash('sha256');
  /** @param {string} dir */
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(dir, e.name);
      if (relative(visionDir, p) === 'runtime') continue;
      h.update(`${relative(visionDir, p)}\n`);
      if (e.isDirectory()) walk(p);
      else h.update(readFileSync(p));
    }
  };
  walk(visionDir);
  return h.digest('hex');
}

test('archive moves a done leaf\'s finished records; validate still passes and the index no longer lists them', (t) => {
  const visionDir = makeVisionDir(t, toFiles(model()));
  assert.ok(validateIndex(buildIndex(visionDir)).ok, 'the fixture is valid to start with');
  const before = readFileSync(join(visionDir, `research/${EXPIRED}-d.md`));

  const r = cli('archive', 'wireframes', '--dir', dirname(visionDir));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, [
    `archived questions/${ANSWERED}-a.md → archive/questions/${ANSWERED}-a.md`,
    `archived questions/${WITHDRAWN}-c.md → archive/questions/${WITHDRAWN}-c.md`,
    `archived research/${EXPIRED}-d.md → archive/research/${EXPIRED}-d.md`,
    'archive: ok (3 records archived for wireframes)',
    '',
  ].join('\n'));

  const index = buildIndex(visionDir);
  const result = validateIndex(index);
  assert.deepEqual(result.errors, [], show(result.errors));
  for (const id of [ANSWERED, WITHDRAWN, EXPIRED]) {
    assert.equal(index.records.has(id), false, `${id} is no longer a live record`);
    assert.ok(index.archived.has(id), `${id} is known as archived`);
  }
  for (const id of [OPEN, SHARED, FRESH]) assert.ok(index.records.has(id), `${id} stays`);
  assert.equal(existsSync(join(visionDir, `research/${EXPIRED}-d.md`)), false);
  assert.deepEqual(readFileSync(join(visionDir, `archive/research/${EXPIRED}-d.md`)), before, 'moved byte for byte');
  assert.deepEqual(index.records.get(DEC)?.data.research, ['r-20261216-9cvb', EXPIRED], 'the decision keeps its trail');

  // Lint no longer sees the archived research; the shared one is still reported.
  const stale = lintProject(index, { now: new Date('2026-12-17T12:00:00Z') }).findings.map((f) => f.id);
  assert.deepEqual(stale, [SHARED]);

  const again = cli('archive', 'wireframes', '--dir', dirname(visionDir));
  assert.equal(again.stdout, 'archive: nothing to archive for wireframes\n');
});

test('archive --check reports the moves and writes nothing', (t) => {
  const visionDir = makeVisionDir(t, toFiles(model()));
  const before = treeHash(visionDir);
  const r = cli('archive', 'wireframes', '--check', '--dir', dirname(visionDir));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^archive --check: ok, nothing written \(3 records would be archived\)$/m);
  assert.equal(treeHash(visionDir), before);
});

test('archive refuses nodes that are not done leaves', (t) => {
  const root = dirname(makeVisionDir(t, toFiles(model())));
  for (const [id, why] of [['design-sheet', /is ready, not done/], ['design', /has nodes inside it/], ['nope', /there is no node "nope"/]]) {
    const r = cli('archive', String(id), '--dir', root);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /** @type {RegExp} */ (why));
  }
  assert.match(cli('archive', '--dir', root).stderr, /give one node id/);
});

test('references to archived records are valid; an id both live and archived is a duplicate', (t) => {
  /** @type {Model} */
  const m = model();
  m[`archive/questions/${ANSWERED}-a.md`] = m[`questions/${ANSWERED}-a.md`];
  delete m[`questions/${ANSWERED}-a.md`];
  assert.deepEqual(validateIndex(buildIndex(makeVisionDir(t, toFiles(m)))).errors, []);

  m[`questions/${ANSWERED}-a.md`] = m[`archive/questions/${ANSWERED}-a.md`];
  const result = validateIndex(buildIndex(makeVisionDir(t, toFiles(m))));
  assert.deepEqual(result.errors.map((e) => `${e.file} ${e.rule}`), [`archive/questions/${ANSWERED}-a.md duplicate-id`]);
});
