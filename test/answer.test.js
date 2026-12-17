// @ts-check
// T2.1 acceptance (docs/plan.md): `vi answer` writes the same records as the page's
// events for the same input (apart from ids and timestamps), for an answer, an accept and
// a decline; a round goes in with one call, all or nothing (design §6.2, §7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUESTION } from '../skills/vision-ide/scripts/lib/schema.js';
import { applyEvents } from '../skills/vision-ide/scripts/lib/server/mechanical.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, DEC, Q1, Q2, T, toFiles } from './model.js';
import { snapshot } from './server-helpers.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/server/events.js').EventInput} EventInput */

const CLI = fileURLToPath(new URL('../skills/vision-ide/scripts/vision-ide.mjs', import.meta.url));
const SUG = 'q-20261217-s9gg';

/** The base model plus a suggestion from the concern engine. */
function files() {
  const m = baseModel();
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
