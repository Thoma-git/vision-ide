// @ts-check
// T2.1 acceptance (docs/plan.md): `vi answer` writes the same records as the page's
// events for the same input (apart from ids and timestamps), for an answer, an accept and
// a decline; a round goes in with one call, all or nothing (design §6.2, §7).
// T2.3: a decline without a trigger gets its concern's default, --no-revisit leaves none,
// and a new verdict on a concern supersedes the earlier one (design §8.3; G28).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { CONCERN, DECISION, QUESTION } from '../skills/vision-ide/scripts/lib/schema.js';
import { applyEvents } from '../skills/vision-ide/scripts/lib/server/mechanical.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, DEC, Q1, Q2, T, toFiles } from './model.js';
import { snapshot } from './server-helpers.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/server/events.js').EventInput} EventInput */

const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));
const SUG = 'q-20261217-s9gg';

/** The base model (ambition: product) plus a suggestion from the concern engine, and its concern. */
function files() {
  const m = baseModel();
  m['concerns/e2e-tests.yaml'] = {
    schema: CONCERN,
    data: {
      id: 'e2e-tests', title: 'End-to-end tests', group: 'quality', severity: 'low',
      severity_when: [{ when: { ambition: ['production'] }, severity: 'high' }],
      cost_now: 'medium', retrofit_cost: 'medium', reversibility: 'two-way', skip_risk: 'Broken user flows ship unnoticed.', when_to_raise: ['init'],
    },
    body: '',
  };
  m[`questions/${SUG}-add-e2e-tests.md`] = {
    schema: QUESTION,
    data: {
      id: SUG, node: 'auth-login', status: 'open', created: T, source: 'concern:e2e-tests', template: 'text-options',
      prompt: 'Add end-to-end tests for login?', options: [{ key: 'accept', label: 'Add e2e tests' }, { key: 'decline', label: 'Skip them' }],
    },
    body: '',
  };
  return toFiles(m);
}

/**
 * Run `vision-ide answer` in a project.
 * @param {string} visionDir @param {string[]} args @param {string} [input]
 */
const answer = (visionDir, args, input = '') => spawnSync(process.execPath, [CLI, 'answer', ...args, '--dir', dirname(visionDir)], { encoding: 'utf8', input });

/**
 * The project's files with new decision ids and all timestamps replaced, so two runs can
 * be compared. The decision file names hold the ids too.
 * @param {string} visionDir
 */
function normalized(visionDir) {
  /** @param {string} s */
  const norm = (s) => s.replace(/d-20261217-(?!k3f9)[0-9a-z]{4}/g, 'd-NEW').replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/g, 'TIME');
  return Object.fromEntries(Object.entries(snapshot(visionDir)).map(([path, text]) => [norm(path), norm(text)]));
}

/**
 * The same answers through the CLI and through the page's events give the same files.
 * @param {import('node:test').TestContext} t
 * @param {string[]} args @param {string} input @param {EventInput[]} events
 * @returns {Promise<string>} the CLI's output
 */
function sameAsPage(t, args, input, events) {
  const viaCli = makeVisionDir(t, files());
  const viaPage = makeVisionDir(t, files());
  const before = normalized(viaCli);
  const r = answer(viaCli, args, input);
  assert.equal(r.status, 0, r.stderr);
  return applyEvents(viaPage, events).then((page) => {
    assert.ok(page.ok, page.ok ? '' : page.error);
    const after = normalized(viaCli);
    assert.notDeepEqual(after, before, 'the CLI wrote something');
    assert.deepEqual(after, normalized(viaPage));
    return r.stdout;
  });
}

test('an answer with an option, given in the chat, comes out as the page would write it (and supersedes)', async (t) => {
  const out = await sameAsPage(t, [Q1, 'B', 'Redis', 'after', 'all'], '', [{ type: 'answer', payload: { question: Q1, option: 'B', note: 'Redis after all' } }]);
  assert.match(out, new RegExp(`^${Q1}: answered B \\("Redis"\\) → decision d-20261217-[0-9a-z]{4}, superseding ${DEC}\\n$`));
});

test('an answer in free text, with the note on stdin', async (t) => {
  const note = 'Yes: 5 tries a minute.\nThen a captcha.';
  const out = await sameAsPage(t, [Q2, '-'], note, [{ type: 'answer', payload: { question: Q2, note } }]);
  assert.match(out, new RegExp(`^${Q2}: answered in free text → decision d-`));
});

test('accepting and declining a suggestion', async (t) => {
  assert.match(
    await sameAsPage(t, [SUG, 'accept'], '', [{ type: 'accept-suggestion', payload: { question: SUG } }]),
    new RegExp(`^${SUG}: accepted e2e-tests → decision d-`),
  );
  assert.match(
    await sameAsPage(t, [SUG, 'decline', 'prototype', 'stage'], '', [{ type: 'decline-suggestion', payload: { question: SUG, note: 'prototype stage' } }]),
    new RegExp(`^${SUG}: declined e2e-tests → decision d-`),
  );
});

test('a round as a YAML list on stdin: one call, one patch', async (t) => {
  const round = [
    `- question: ${Q2}`,
    '  note: Five tries a minute.',
    `- question: ${SUG}`,
    '  choice: decline',
    '  note: "Not yet: prototype."',
  ].join('\n');
  const out = await sameAsPage(t, [], round, [
    { type: 'answer', payload: { question: Q2, note: 'Five tries a minute.' } },
    { type: 'decline-suggestion', payload: { question: SUG, note: 'Not yet: prototype.' } },
  ]);
  assert.equal(out.split('\n').filter(Boolean).length, 2);
});

test('one bad answer in a round writes nothing; usage errors explain themselves', (t) => {
  const visionDir = makeVisionDir(t, files());
  const before = snapshot(visionDir);
  /** @param {string[]} args @param {string} [input] */
  const fails = (args, input) => {
    const r = answer(visionDir, args, input);
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(snapshot(visionDir), before);
    return r.stderr;
  };
  assert.match(
    fails([], `- question: ${Q2}\n  note: fine\n- question: ${Q1}\n  choice: Z\n`),
    new RegExp(`^vision-ide answer: answer 2: question ${Q1} has no option "Z" \\(its options: A, B\\); nothing was changed\\n$`),
  );
  assert.match(fails(['q-20261217-zzzz', 'A']), /there is no question "q-20261217-zzzz"/);
  assert.match(fails([Q2]), /give the choice after the question id/);
  assert.match(fails([Q2, '-']), /needs the user's words as the note/);
  assert.match(fails([]), /give <question-id> <choice> \[note\], or a YAML list/);
  assert.match(fails([], '- question: x\n  pick: A\n'), /answer 1: unknown key pick/);
  assert.match(fails([], 'just text'), /a YAML list of answers/);
  assert.match(fails([], '- question: [\n'), /not valid YAML \(line \d+\)/);
});

// ---- revisit triggers (T2.3) ------------------------------------------------------------------

/** @param {string} visionDir @param {string} id */
const decisionData = (visionDir, id) => /** @type {Record<string, any>} */ (buildIndex(visionDir).records.get(id)?.data);
/** @param {string} out */
const newDecision = (out) => /→ decision (d-\d{8}-[0-9a-z]{4})/.exec(out)?.[1] ?? '';

test("a decline gets its concern's default trigger; flags or never replace it, the same as on the page", async (t) => {
  const visionDir = makeVisionDir(t, files());
  const r = answer(visionDir, [SUG, 'decline', 'prototype', 'stage']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /; revisit when ambition is production\n$/);
  assert.deepEqual(decisionData(visionDir, newDecision(r.stdout)).revisit, { profile: { ambition: ['production'] } });

  const none = await sameAsPage(t, [SUG, 'decline', '--no-revisit'], '', [{ type: 'decline-suggestion', payload: { question: SUG, revisit: null } }]);
  assert.doesNotMatch(none, /revisit/);

  const revisit = { profile: { ambition: ['product', 'production'], audience: ['public'] }, date: '2027-03-01', node_done: 'auth' };
  const own = await sameAsPage(t, [SUG, 'decline', '--revisit', 'ambition=product,production', '--revisit', 'audience=public', '--revisit-date', '2027-03-01', '--revisit-node', 'auth'], '', [
    { type: 'decline-suggestion', payload: { question: SUG, revisit } },
  ]);
  assert.match(own, /; revisit when ambition is product or production and audience is public, or on 2027-03-01, or when auth is done\n$/);

  // In a round, `revisit` is a map like a decision's, or never.
  const round = [`- question: ${SUG}`, '  choice: decline', '  revisit: never', `- question: ${Q2}`, '  note: Later.', '  revisit:', '    date: 2027-01-15'].join('\n');
  await sameAsPage(t, [], round, [
    { type: 'decline-suggestion', payload: { question: SUG, revisit: null } },
    { type: 'answer', payload: { question: Q2, note: 'Later.', revisit: { date: '2027-01-15' } } },
  ]);
});

test('a new verdict on a concern supersedes the earlier one; other decisions about it stay', async (t) => {
  const SUG2 = 'q-20261218-s2gg';
  const CHAT = 'd-20261210-ch4t';
  const m = files();
  m[`questions/${SUG2}-e2e-tests-now.md`] = toFiles({
    q: {
      schema: QUESTION,
      data: { id: SUG2, status: 'open', created: T, source: 'concern:e2e-tests', template: 'text-options', prompt: 'Add e2e tests now?', options: [{ key: 'accept', label: 'Yes' }, { key: 'decline', label: 'No' }] },
      body: '',
    },
  }).q;
  m[`decisions/${CHAT}-run-e2e-in-ci.md`] = toFiles({
    d: { schema: DECISION, data: { id: CHAT, title: 'Run e2e tests in CI', status: 'accepted', created: T, source: 'chat', concerns: ['e2e-tests'] }, body: '' },
  }).d;
  const visionDir = makeVisionDir(t, m);
  const declined = await applyEvents(visionDir, [{ type: 'decline-suggestion', payload: { question: SUG, note: 'prototype' } }]);
  assert.ok(declined.ok);
  const first = String(declined.effects[0].result?.decision);
  assert.match(String(declined.effects[0].summary), /^declined e2e-tests \(d-\d{8}-[0-9a-z]{4}; back when ambition is production\)$/);

  const r = answer(visionDir, [SUG2, 'accept']);
  assert.equal(r.status, 0, r.stderr);
  const second = newDecision(r.stdout);
  assert.match(r.stdout, new RegExp(`: accepted e2e-tests → decision ${second}, superseding ${first}\\n$`));
  assert.deepEqual([decisionData(visionDir, first).status, decisionData(visionDir, first).superseded_by], ['superseded', second]);
  assert.equal(decisionData(visionDir, CHAT).status, 'accepted', 'a decision from the chat is not a verdict on a suggestion');
});

test('a bad trigger writes nothing', (t) => {
  const visionDir = makeVisionDir(t, files());
  const before = snapshot(visionDir);
  /** @param {string[]} args @param {string} [input] */
  const fails = (args, input) => {
    const r = answer(visionDir, args, input);
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(snapshot(visionDir), before);
    return r.stderr;
  };
  assert.match(fails([SUG, 'decline', '--revisit', 'colour=red']), /revisit\.profile\.colour is not a profile dimension/);
  assert.match(fails([SUG, 'decline', '--revisit', 'ambition=enterprise']), /"enterprise" must be one of/);
  assert.match(fails([SUG, 'decline', '--revisit-date', 'next spring']), /is not a date/);
  assert.match(fails([SUG, 'decline', '--revisit', 'ambition']), /--revisit takes a profile dimension and its values/);
  assert.match(fails([SUG, 'decline', '--no-revisit', '--revisit-date', '2027-01-01']), /--no-revisit leaves out every trigger/);
  assert.match(fails(['--revisit-date', '2027-01-01'], `- question: ${SUG}\n  choice: decline\n`), /give each answer its own revisit/);
  assert.match(fails([], `- question: ${SUG}\n  choice: decline\n  revisit: sometimes\n`), /revisit is a map \(profile, date, node_done\) or never/);
});
