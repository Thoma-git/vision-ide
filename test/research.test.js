// @ts-check
// T2.7 acceptance (docs/plan.md; VISION §4.7, §9.6; design §9.3): `research` finds a note
// by words from its question and marks stale ones; a note is read in full with the
// decisions that cite it; the reference's patches create a note and refresh it in place;
// questions cite research, and answering copies it into the decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { applyPatch } from '../skills/vision-ide/scripts/lib/patch.js';
import { keyWords, researchNotes, searchNotes } from '../skills/vision-ide/scripts/lib/research.js';
import { RESEARCH } from '../skills/vision-ide/scripts/lib/schema.js';
import { applyEvents } from '../skills/vision-ide/scripts/lib/server/mechanical.js';
import { validateIndex } from '../skills/vision-ide/scripts/lib/validate.js';
import { parseYamlMap } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, data, DECF, Q2, Q2F, RES, RESF, show, T, toFiles } from './model.js';
import { cli } from './server-helpers.js';

/** @typedef {ReturnType<typeof baseModel>} Model */

const CHARTS = 'r-20260601-c4rt';
const reference = readFileSync(fileURLToPath(new URL('../skills/vision-ide/references/research.md', import.meta.url)), 'utf8');

/**
 * The base model (its note on animation libraries is fresh until 2099) plus a stale note
 * on charting libraries.
 * @param {(m: Model) => void} [change]
 */
function model(change) {
  const m = baseModel();
  data(m, RESF).recheck_after = '2099-12-31';
  m[`research/${CHARTS}-charting-library.md`] = {
    schema: RESEARCH,
    data: {
      id: CHARTS, question: 'Which charting library for a React analytics dashboard?', created: '2026-06-01T09:00:00Z',
      recheck_after: '2026-08-30', sources: [{ url: 'https://recharts.org/en-US/', title: 'Recharts', accessed: '2026-06-01' }], nodes: ['frontend'],
    },
    body: 'Recharts is the common default: declarative React components in SVG.',
  };
  change?.(m);
  return m;
}

test('notes by key words: all of them, small words left out; fresh or stale; newest first', (t) => {
  const index = buildIndex(makeVisionDir(t, toFiles(model())));
  const notes = researchNotes(index, new Date(T));
  assert.deepEqual(notes.map((n) => [n.id, n.freshness]), [[RES, 'fresh until 2099-12-31'], [CHARTS, 'stale since 2026-08-31']]);

  assert.deepEqual(keyWords(['Which charting library should we use for the dashboard?']), ['charting', 'library', 'dashboard']);
  assert.deepEqual(searchNotes(notes, keyWords(['Which charting library should we use for the dashboard?'])).matches.map((n) => n.id), [CHARTS]);
  assert.deepEqual(searchNotes(notes, ['library']).matches.map((n) => n.id), [RES, CHARTS], 'both questions name a library');
  assert.deepEqual(searchNotes(notes, ['svg']).matches.map((n) => n.id), [CHARTS], 'the summary counts too');

  // Worded differently: no note has every word, the closest are shown.
  const other = searchNotes(notes, keyWords(['What should we draw the dashboard charts with?']));
  assert.deepEqual(other.matches, []);
  assert.deepEqual(other.partial.map((p) => [p.note.id, p.found]), [[CHARTS, ['dashboard', 'charts']]]);
});

test('vi research: one line per note; no match; a note in full with what cites it; JSON', (t) => {
  const visionDir = makeVisionDir(t, toFiles(model((m) => {
    data(m, DECF).research = [RES, CHARTS];
  })));
  const root = dirname(visionDir);

  let r = cli('research', 'charting', 'dashboard', '--dir', root);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^r-20260601-c4rt: Which charting library for a React analytics dashboard\? \(stale since 2026-08-31; nodes: frontend\)\n1 note, 1 stale \(refresh one instead of writing another: vision-ide workflow research\); read one with vision-ide research <id>\.\n$/);

  r = cli('research', '--dir', root);
  assert.equal(r.stdout.split('\n')[0], `${RES}: Which animation library? (fresh until 2099-12-31; nodes: frontend)`, 'newest first');

  r = cli('research', 'websockets', '--dir', root);
  assert.equal(r.stdout, 'No note has all of: websockets.\n');
  assert.equal(r.status, 0);

  r = cli('research', CHARTS, '--dir', root);
  assert.equal(r.stdout, [
    `${CHARTS}: Which charting library for a React analytics dashboard?`,
    'created 2026-06-01; stale since 2026-08-31 (refresh this note: vision-ide workflow research)',
    'nodes: frontend',
    'cited by: d-20261217-k3f9 (accepted)',
    'sources:',
    '- Recharts <https://recharts.org/en-US/> (read 2026-06-01)',
    '',
    'Recharts is the common default: declarative React components in SVG.',
    '',
  ].join('\n'));

  const json = JSON.parse(cli('research', 'charting', '--json', '--dir', root).stdout);
  assert.deepEqual(Object.keys(json), ['words', 'notes', 'partial']);
  assert.deepEqual([json.notes[0].id, json.notes[0].fresh, json.notes[0].recheck_after], [CHARTS, false, '2026-08-30']);

  r = cli('research', 'r-20260601-zzzz', '--dir', root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /there is no research note "r-20260601-zzzz"/);
  assert.equal(cli('research', 'which', 'for', '--dir', root).status, 1, 'only small words');

  const empty = makeVisionDir(t, toFiles(model((m) => {
    for (const k of Object.keys(m)) if (k.startsWith('research/')) delete m[k];
    data(m, DECF).research = undefined;
  })));
  assert.equal(cli('research', '--dir', dirname(empty)).stdout, 'No research notes yet.\n');
});

test("the reference's patches write a note, then refresh the same note in place", async (t) => {
  const visionDir = makeVisionDir(t, { 'README.md': '# x\n' });
  const node = await applyPatch(visionDir, { ops: [{ op: 'create', kind: 'node', id: 'dashboard', graph: 'system', set: { title: 'Dashboard' } }] });
  assert.ok(node.ok, JSON.stringify(node.errors));

  const [create, refresh] = [...reference.matchAll(/vi patch <<'EOF'\n([\s\S]*?)\nEOF/g)].map((m) => m[1]);
  assert.ok(create && refresh);
  const made = await applyPatch(visionDir, parseYamlMap(create), { now: new Date(T) });
  assert.ok(made.ok, JSON.stringify(made.errors));
  const id = /^research\/(r-20261217-[0-9a-z]{4})-/.exec(made.wrote.find((f) => f.startsWith('research/')) ?? '')?.[1] ?? '';
  assert.ok(id, made.wrote.join(', '));

  const refreshed = await applyPatch(visionDir, parseYamlMap(refresh.replace(/r-\d{8}-[0-9a-z]{4}/, id)));
  assert.ok(refreshed.ok, JSON.stringify(refreshed.errors));
  assert.deepEqual(readdirSync(join(visionDir, 'research')).length, 1, 'refreshed, not written again');
  const note = buildIndex(visionDir).records.get(id);
  assert.equal(note?.data.recheck_after, '2027-03-17');
  assert.match(note?.body ?? '', /^Still Recharts/);
});

test('a question cites research; answering copies it into the decision; a cited note must exist', async (t) => {
  const visionDir = makeVisionDir(t, toFiles(model((m) => {
    data(m, Q2F).research = [CHARTS];
  })));
  assert.deepEqual(validateIndex(buildIndex(visionDir)).errors, []);
  const r = await applyEvents(visionDir, [{ type: 'answer', payload: { question: Q2, note: 'Yes, 5 tries a minute.' } }], { now: new Date(T) });
  assert.ok(r.ok, r.ok ? '' : r.error);
  const decision = buildIndex(visionDir).records.get(String(r.effects[0].result?.decision));
  assert.deepEqual(decision?.data.research, [CHARTS]);

  const dangling = makeVisionDir(t, toFiles(model((m) => {
    data(m, Q2F).research = ['r-20260101-zzzz'];
  })));
  const errors = validateIndex(buildIndex(dangling)).errors;
  assert.deepEqual(errors.map((e) => `${e.rule} ${e.message}`), ['dangling-ref research[0] "r-20260101-zzzz": there is no such research'], show(errors));
});
