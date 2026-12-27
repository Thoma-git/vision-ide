// @ts-check
// T2.3 acceptance (docs/plan.md): each trigger kind fires and doesn't, including a profile
// that hasn't set the dimension; lint lists exactly the revisit-due decisions of a fixture;
// a decline's default trigger comes from its concern (design §8.3; G28).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultRevisit, effectiveSeverity, profileMatches } from '../skills/vision-ide/scripts/lib/concerns.js';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { lintProject } from '../skills/vision-ide/scripts/lib/lint.js';
import { describeRevisit, firedParts, revisitContext, revisitDue } from '../skills/vision-ide/scripts/lib/revisit.js';
import { DECISION } from '../skills/vision-ide/scripts/lib/schema.js';
import { makeVisionDir } from './helpers.js';
import { DEC, DECF, LOGIN, baseModel, data, toFiles } from './model.js';

const PROTOTYPE = { ambition: 'prototype', lifespan: 'months', audience: 'team', platforms: ['web', 'cli'], stack: ['typescript'] };

/** @param {Record<string, unknown> | null} profile @param {Record<string, string>} [statuses] */
const ctx = (profile, statuses = {}) => ({ profile, today: '2026-12-17', nodeStatus: (/** @type {string} */ id) => statuses[id] });

test('profile matching: every listed dimension, any value; an unset dimension never matches', () => {
  assert.ok(profileMatches({ ambition: ['prototype', 'product'] }, PROTOTYPE));
  assert.ok(profileMatches({ ambition: ['prototype'], audience: ['team', 'public'] }, PROTOTYPE));
  assert.ok(!profileMatches({ ambition: ['prototype'], audience: ['public'] }, PROTOTYPE), 'every dimension must match');
  assert.ok(profileMatches({ platforms: ['mobile', 'cli'] }, PROTOTYPE), 'a list dimension matches on any shared value');
  assert.ok(!profileMatches({ platforms: ['mobile'] }, PROTOTYPE));
  assert.ok(!profileMatches({ data_sensitivity: ['none', 'personal', 'regulated'] }, PROTOTYPE), 'not set: no match, whatever the values');
  assert.ok(!profileMatches({ ambition: ['prototype'] }, null), 'no profile at all');
  assert.ok(profileMatches({ ambition: 'prototype' }, PROTOTYPE), 'a single value works like a list of one');
  assert.ok(profileMatches({}, PROTOTYPE) && profileMatches(undefined, PROTOTYPE), 'nothing listed: everything matches (applies_when)');
});

test('severity: the highest of the base and the matching overrides; the default trigger is the next one up', () => {
  const e2e = {
    severity: 'low',
    severity_when: [
      { when: { ambition: ['product', 'production'] }, severity: 'medium' },
      { when: { ambition: ['production'], audience: ['public'] }, severity: 'high' },
      { when: { lifespan: ['months', 'years'] }, severity: 'low' },
    ],
  };
  assert.equal(effectiveSeverity(e2e, PROTOTYPE), 'low');
  assert.deepEqual(defaultRevisit(e2e, PROTOTYPE), { profile: { ambition: ['product', 'production'] } });

  const product = { ...PROTOTYPE, ambition: 'product' };
  assert.equal(effectiveSeverity(e2e, product), 'medium');
  assert.deepEqual(defaultRevisit(e2e, product), { profile: { ambition: ['production'], audience: ['public'] } }, 'the first entry that would raise it');

  const top = { ...PROTOTYPE, ambition: 'production', audience: 'public' };
  assert.equal(effectiveSeverity(e2e, top), 'high');
  assert.equal(defaultRevisit(e2e, top), null, 'nothing would raise it further');

  assert.equal(effectiveSeverity({ severity: 'high', severity_when: [{ when: { ambition: ['prototype'] }, severity: 'low' }] }, PROTOTYPE), 'high', 'overrides only raise');
  assert.equal(defaultRevisit({ severity: 'critical' }, PROTOTYPE), null, 'no overrides, no default');
  assert.equal(defaultRevisit({ severity: 'low', severity_when: [{ when: {}, severity: 'high' }] }, PROTOTYPE), null, 'an empty condition is no trigger');
});

test('each trigger kind fires, and does not, on its own', () => {
  const profile = { profile: { ambition: ['product', 'production'] } };
  assert.deepEqual(firedParts(profile, ctx(PROTOTYPE)), []);
  assert.deepEqual(firedParts(profile, ctx({ ...PROTOTYPE, ambition: 'product' })), ['the profile now has ambition is product or production']);
  assert.deepEqual(firedParts({ profile: { data_sensitivity: ['none'] } }, ctx(PROTOTYPE)), [], 'the profile has not set it');
  assert.deepEqual(firedParts({ profile: {} }, ctx(PROTOTYPE)), [], 'an empty profile trigger never fires');

  assert.deepEqual(firedParts({ date: '2026-12-18' }, ctx(PROTOTYPE)), []);
  assert.deepEqual(firedParts({ date: '2026-12-17' }, ctx(PROTOTYPE)), ['2026-12-17 has come']);
  assert.deepEqual(firedParts({ date: '2026-01-01' }, ctx(PROTOTYPE)), ['2026-01-01 has come']);

  assert.deepEqual(firedParts({ node_done: 'auth' }, ctx(PROTOTYPE, { auth: 'ready' })), []);
  assert.deepEqual(firedParts({ node_done: 'auth' }, ctx(PROTOTYPE, {})), [], 'a node that no longer exists');
  assert.deepEqual(firedParts({ node_done: 'auth' }, ctx(PROTOTYPE, { auth: 'done' })), ['auth is done']);

  const all = { profile: { ambition: ['prototype'] }, date: '2026-01-01', node_done: 'auth' };
  assert.equal(firedParts(all, ctx(PROTOTYPE, { auth: 'done' })).length, 3, 'any part is enough; all are named');
  assert.deepEqual(firedParts(undefined, ctx(PROTOTYPE)), []);
});

test('only accepted and declined decisions are due; triggers read as words', () => {
  const revisit = { date: '2026-01-01' };
  assert.equal(revisitDue({ status: 'declined', revisit }, ctx(PROTOTYPE)).length, 1);
  assert.equal(revisitDue({ status: 'accepted', revisit }, ctx(PROTOTYPE)).length, 1);
  assert.deepEqual(revisitDue({ status: 'superseded', revisit }, ctx(PROTOTYPE)), []);
  assert.equal(
    describeRevisit({ profile: { ambition: ['product', 'production'], audience: ['public'] }, date: '2027-03-01', node_done: 'auth' }),
    'when ambition is product or production and audience is public, or on 2027-03-01, or when auth is done',
  );
  assert.equal(describeRevisit(null), '');
});

test('lint lists exactly the revisit-due decisions', (t) => {
  const m = baseModel();
  // The base decision comes back when auth-login is done (or at ambition production).
  data(m, LOGIN).status = 'done';
  /** @param {string} id @param {string} status @param {Record<string, unknown>} revisit */
  const decision = (id, status, revisit) => {
    m[`decisions/${id}-x.md`] = { schema: DECISION, data: { id, title: id, status, created: '2026-12-01T09:00:00Z', revisit, ...(status === 'superseded' ? { superseded_by: DEC } : {}) }, body: '' };
  };
  decision('d-20261201-aaaa', 'declined', { date: '2026-12-01' });                          // due: the date has come
  decision('d-20261201-bbbb', 'declined', { profile: { audience: ['public'] } });            // due: the profile is public
  decision('d-20261201-cccc', 'declined', { date: '2027-06-01' });                          // not yet
  decision('d-20261201-dddd', 'declined', { profile: { ambition: ['production'] } });       // the profile is product
  decision('d-20261201-eeee', 'superseded', { date: '2026-12-01' });                        // history
  decision('d-20261201-ffff', 'accepted', {});                                              // no trigger

  const visionDir = makeVisionDir(t, toFiles(m));
  const result = lintProject(buildIndex(visionDir), { now: new Date('2026-12-17T12:00:00Z') });
  const due = result.findings.filter((f) => f.rule === 'decision-revisit-due');
  assert.deepEqual(due.map((f) => f.id).sort(), ['d-20261201-aaaa', 'd-20261201-bbbb', DEC]);
  assert.deepEqual(result.findings.filter((f) => f.rule !== 'decision-revisit-due'), [], 'nothing else is stale');
  const dec = due.find((f) => f.id === DEC);
  assert.equal(dec?.file, DECF);
  assert.match(String(dec?.message), /^its revisit trigger fired \(auth-login is done\); look at it again with the user/);
  assert.deepEqual(revisitContext(buildIndex(visionDir), new Date('2026-12-17T23:59:59Z')).today, '2026-12-17');
});
