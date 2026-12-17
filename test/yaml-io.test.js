// @ts-check
// T0.2: canonical reading and writing of .vision-ide/ files (G11; design §4.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FormatError, parseFrontmatterDoc, parseYamlFile, serializeFrontmatterDoc, serializeYamlFile,
} from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { DECISION, NODE, PROFILE, QUESTION, RESEARCH, SCHEMAS, WORKFLOW } from '../skills/vision-ide/scripts/lib/schema.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
/** @param {string} rel */
const fixture = (rel) => readFileSync(`${FIXTURES}${rel}`, 'utf8');

/** @type {Record<string, import('../skills/vision-ide/scripts/lib/schema.js').RecordSchema>} */
const SCHEMA_FOR = {
  'node-work.md': NODE, 'node-system.md': NODE, 'decision.md': DECISION, 'question.md': QUESTION,
  'research.md': RESEARCH, 'project.md': PROFILE, 'workflow.yaml': WORKFLOW,
};

/**
 * parse → serialize with the right schema.
 * @param {string} text
 * @param {import('../skills/vision-ide/scripts/lib/schema.js').RecordSchema} schema
 */
function rewrite(text, schema) {
  if (schema.container === 'yaml') return serializeYamlFile(parseYamlFile(text), schema);
  const { data, body } = parseFrontmatterDoc(text);
  return serializeFrontmatterDoc(data, body, schema);
}

test('every canonical fixture has a schema (so none is skipped silently)', () => {
  assert.deepEqual(readdirSync(`${FIXTURES}canonical`).sort(), Object.keys(SCHEMA_FOR).sort());
});

for (const [name, schema] of Object.entries(SCHEMA_FOR)) {
  test(`canonical ${name} round-trips byte-identical`, () => {
    const text = fixture(`canonical/${name}`);
    assert.equal(rewrite(text, schema), text);
  });
}

test('a non-canonical node normalizes to the canonical form, and stays stable', () => {
  const once = rewrite(fixture('noncanonical/node-work.md'), NODE);
  assert.equal(once, fixture('canonical/node-work.md'));
  assert.equal(rewrite(once, NODE), once);
});

test('CRLF line endings and a BOM are normalized to LF', () => {
  const canonical = fixture('canonical/node-system.md');
  const windows = `﻿${canonical.replaceAll('\n', '\r\n')}`;
  assert.equal(rewrite(windows, NODE), canonical);
});

test('unknown keys keep their values, after the known keys, in their original order', () => {
  const out = serializeFrontmatterDoc({ 'x-b': 2, status: 'fog', zeta: true, id: 'n1', 'x-a': 1 }, '', NODE);
  assert.equal(out, '---\nid: n1\nstatus: fog\nx-b: 2\nzeta: true\nx-a: 1\n---\n');
});

test('null, empty strings, empty lists and empty maps are omitted; false is kept', () => {
  const out = serializeFrontmatterDoc(
    { id: 'n1', title: '', summary: null, tags: [], edges: [{}], answer: {}, inferred: false },
    '',
    NODE,
  );
  assert.equal(out, '---\nid: n1\ninferred: false\n---\n');
});

test('strings that look like other types stay strings', () => {
  const data = { id: 'n1', title: '0001', summary: 'true', tags: ['2026-12-17', 'null', '3.5', 'yes'] };
  const { data: back } = parseFrontmatterDoc(serializeFrontmatterDoc(data, '', NODE));
  assert.deepEqual(back, data);
});

test('multi-line strings use a literal block and round-trip', () => {
  const prompt = 'Where should sessions live?\n\nOptions: cookies or Redis.';
  const text = serializeFrontmatterDoc({ id: 'q-20261217-x2pd', template: 'text-options', prompt }, '', QUESTION);
  assert.match(text, /^prompt: \|-$/m);
  assert.equal(parseFrontmatterDoc(text).data.prompt, prompt);
});

test('long lists are never wrapped', () => {
  const code = Array.from({ length: 30 }, (_, i) => `src/module-${i}/**`);
  const text = serializeFrontmatterDoc({ id: 'n1', code }, '', NODE);
  assert.equal(text.split('\n').filter((l) => l.startsWith('code: [')).length, 1);
});

test('the body follows one blank line; blank-only bodies are dropped', () => {
  assert.equal(serializeFrontmatterDoc({ id: 'n1' }, '\n\n  \n', NODE), '---\nid: n1\n---\n');
  assert.equal(serializeFrontmatterDoc({ id: 'n1' }, '\n\nHello\n\n\n', NODE), '---\nid: n1\n---\n\nHello\n');
  // Markdown hard line breaks (two trailing spaces) inside the body survive.
  assert.equal(parseFrontmatterDoc('---\nid: n1\n---\n\nline one  \nline two\n').body, 'line one  \nline two');
});

test('malformed files raise FormatError with a line number', () => {
  assert.throws(() => parseFrontmatterDoc('id: n1\n', 'a.md'), (/** @type {FormatError} */ e) => e instanceof FormatError && e.line === 1 && /missing frontmatter/.test(e.message));
  assert.throws(() => parseFrontmatterDoc('---\nid: n1\n', 'a.md'), /unterminated frontmatter/);
  // Line 3 of the file = line 2 of the YAML (the opening --- is line 1).
  assert.throws(() => parseFrontmatterDoc('---\nid: n1\ntitle: [unclosed\n---\n', 'a.md'), (/** @type {FormatError} */ e) => e instanceof FormatError && e.file === 'a.md' && typeof e.line === 'number' && e.line >= 3);
  assert.throws(() => parseFrontmatterDoc('---\nid: a\nid: b\n---\n'), /invalid YAML/);
  assert.throws(() => parseFrontmatterDoc('---\n- just\n- a list\n---\n'), /must be a map/);
});

test('an empty frontmatter block parses to an empty map', () => {
  assert.deepEqual(parseFrontmatterDoc('---\n---\nbody\n'), { data: {}, body: 'body' });
});

test('schemas are well-formed', () => {
  for (const [kind, schema] of Object.entries(SCHEMAS)) {
    assert.equal(schema.kind, kind);
    for (const [key, spec] of Object.entries(schema.fields)) {
      if (spec.type === 'enum') assert.ok(spec.values && spec.values.length > 0, `${kind}.${key}: enum without values`);
      if (spec.type === 'list') assert.ok(spec.of, `${kind}.${key}: list without item spec`);
      if (spec.type === 'union') assert.ok((spec.anyOf ?? []).filter((m) => m.type === 'map').length <= 1, `${kind}.${key}`);
    }
  }
});
