// @ts-check
// T0.2: ids and file names (G12; design §4.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RECORD_ID_RE, isNodeId, isRecordId, newRecordId, parseRecordFileName, recordFileName, recordKindOf, slugify,
} from '../skills/vision-ide/scripts/lib/ids.js';

const NOW = new Date('2026-12-17T23:30:00Z');

test('record ids have the form <prefix>-<UTC yyyymmdd>-<4 Crockford base32 chars>', () => {
  for (const [kind, prefix] of /** @type {const} */ ([['decision', 'd'], ['question', 'q'], ['research', 'r']])) {
    const id = newRecordId(kind, { now: NOW });
    assert.match(id, RECORD_ID_RE);
    assert.ok(id.startsWith(`${prefix}-20261217-`), id);
    assert.ok(isRecordId(id, kind));
    assert.equal(recordKindOf(id), kind);
  }
});

test('the date part is UTC, not local time', () => {
  // 23:30 UTC on the 17th is already the 18th east of UTC; the id must still say 17.
  assert.ok(newRecordId('decision', { now: NOW }).includes('-20261217-'));
});

test('10,000 generated ids are unique and well-formed', () => {
  const taken = new Set();
  for (let i = 0; i < 10_000; i++) {
    const id = newRecordId('question', { now: NOW, taken });
    assert.match(id, RECORD_ID_RE);
    taken.add(id);
  }
  assert.equal(taken.size, 10_000);
});

test('a clash with a taken id is retried; giving up after 100 attempts throws', () => {
  let calls = 0;
  const zeros = () => (calls++ < 4 ? 0 : 1); // first id: 0000, second: 1111
  const id = newRecordId('decision', { now: NOW, taken: new Set(['d-20261217-0000']), random: zeros });
  assert.equal(id, 'd-20261217-1111');
  const everything = { has: () => true };
  assert.throws(() => newRecordId('decision', { now: NOW, taken: everything }), /after 100 attempts/);
});

test('isRecordId rejects malformed ids, impossible dates and excluded letters', () => {
  assert.ok(isRecordId('d-20261217-k3f9'));
  assert.ok(!isRecordId('d-20261217-k3f9', 'question'), 'prefix must match the kind');
  assert.ok(!isRecordId('d-20261332-k3f9'), 'month 13');
  assert.ok(!isRecordId('d-20260230-k3f9'), 'February 30');
  assert.ok(!isRecordId('d-20261217-k3fi'), '"i" is not Crockford base32');
  assert.ok(!isRecordId('d-20261217-K3F9'), 'uppercase');
  assert.ok(!isRecordId('x-20261217-k3f9'));
  assert.ok(!isRecordId(42));
});

test('isNodeId accepts slugs and rejects everything else', () => {
  for (const ok of ['backend-auth', 'a1', 'design-sheet', '0-day', 'x'.repeat(48)]) assert.ok(isNodeId(ok), ok);
  for (const bad of ['a', 'Backend', 'backend_auth', '-auth', 'auth-', 'back--end', 'x'.repeat(49), '', 'd-20261217-k3f9', null]) {
    assert.ok(!isNodeId(bad), String(bad));
  }
});

test('slugify makes short ASCII file-name slugs', () => {
  assert.equal(slugify('Use Postgres!'), 'use-postgres');
  assert.equal(slugify('Zürich café — déjà vu'), 'zurich-cafe-deja-vu');
  assert.equal(slugify('  --hello__world--  '), 'hello-world');
  assert.equal(slugify('???'), '');
  const long = slugify('which animation library should the marketing site use in 2027');
  assert.ok(long.length <= 40 && !long.endsWith('-'), long);
  assert.equal(long, 'which-animation-library-should-the');
});

test('record file names round-trip', () => {
  const name = recordFileName('d-20261217-k3f9', 'Use Postgres');
  assert.equal(name, 'd-20261217-k3f9-use-postgres.md');
  assert.deepEqual(parseRecordFileName(name), { id: 'd-20261217-k3f9', slug: 'use-postgres' });
  assert.equal(recordFileName('q-20261217-x2pd', '???'), 'q-20261217-x2pd-untitled.md');
  assert.deepEqual(parseRecordFileName('q-20261217-x2pd.md'), { id: 'q-20261217-x2pd', slug: '' });
  assert.equal(parseRecordFileName('notes.md'), null);
  assert.equal(parseRecordFileName('d-20261217-k3f9-use-postgres.txt'), null);
});
