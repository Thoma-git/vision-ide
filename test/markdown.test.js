// @ts-check
// The chat's markdown renderer (assets/ui/markdown.js): the parse step, which decides
// what becomes markup. The DOM step only ever uses createElement and textContent; the page
// test checks that HTML in a reply stays text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseMarkdown } from '../skills/vision-ide/assets/ui/markdown.js';

test('blocks: paragraphs with line breaks, headings, lists, quotes, code', () => {
  const blocks = parseMarkdown([
    '## Options', 'Two ways:', 'both work.', '', '- cookies', '- Redis', '1. first', '2) second',
    '> quoted', '```js', 'const a = "<b>";', '```', 'end',
  ].join('\n'));
  assert.deepEqual(blocks.map((b) => b.type), ['h', 'p', 'ul', 'ol', 'quote', 'code', 'p']);
  assert.deepEqual(blocks[1], { type: 'p', inline: [{ t: 'text', v: 'Two ways:' }, { t: 'br' }, { t: 'text', v: 'both work.' }] });
  assert.deepEqual(blocks[2], { type: 'ul', items: [[{ t: 'text', v: 'cookies' }], [{ t: 'text', v: 'Redis' }]] });
  assert.deepEqual(blocks[5], { type: 'code', text: 'const a = "<b>";' });
  assert.deepEqual(parseMarkdown('```\nunclosed'), [{ type: 'code', text: 'unclosed' }]);
  assert.deepEqual(parseMarkdown('\n\n'), []);
});

test('inline: code, bold, italic, links and bare URLs', () => {
  assert.deepEqual(parseInline('use `npm test` and **really** *do* it'), [
    { t: 'text', v: 'use ' }, { t: 'code', v: 'npm test' }, { t: 'text', v: ' and ' },
    { t: 'strong', c: [{ t: 'text', v: 'really' }] }, { t: 'text', v: ' ' }, { t: 'em', c: [{ t: 'text', v: 'do' }] }, { t: 'text', v: ' it' },
  ]);
  assert.deepEqual(parseInline('see [the docs](https://motion.dev/docs).'), [
    { t: 'text', v: 'see ' }, { t: 'a', href: 'https://motion.dev/docs', c: [{ t: 'text', v: 'the docs' }] }, { t: 'text', v: '.' },
  ]);
  assert.deepEqual(parseInline('at https://example.com/a?b=1, then'), [
    { t: 'text', v: 'at ' }, { t: 'a', href: 'https://example.com/a?b=1', c: [{ t: 'text', v: 'https://example.com/a?b=1' }] }, { t: 'text', v: ', then' },
  ]);
  assert.deepEqual(parseInline('2 * 3 * 4 and a_b_c'), [{ t: 'text', v: '2 * 3 * 4 and a_b_c' }], 'arithmetic is not italic');
});

test('unsafe input stays text: script tags, javascript: links, HTML attributes', () => {
  assert.deepEqual(parseInline('<script>alert(1)</script>'), [{ t: 'text', v: '<script>alert(1)</script>' }]);
  const js = parseInline('[click](javascript:alert(1))');
  assert.ok(js.every((x) => x.t === 'text'), 'no link');
  assert.equal(js.map((x) => (x.t === 'text' ? x.v : '')).join(''), '[click](javascript:alert(1))');
  assert.deepEqual(parseInline('[mail](mailto:a@b.c) [data](data:text/html,x)'), [
    { t: 'a', href: 'mailto:a@b.c', c: [{ t: 'text', v: 'mail' }] }, { t: 'text', v: ' ' }, { t: 'text', v: '[data](data:text/html,x)' },
  ]);
});
