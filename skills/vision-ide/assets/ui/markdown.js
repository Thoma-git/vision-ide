// @ts-check
/**
 * A small markdown renderer for the agent's chat replies (design §6.3).
 *
 * It is safe by construction: `parseMarkdown` turns text into a plain tree, and
 * `renderMarkdown` builds DOM nodes from it with createElement and textContent. Agent text
 * is never inserted as HTML, so `<script>` or `<img onerror>` in a reply stays visible
 * text. Links are kept only for http(s) and mailto addresses.
 *
 * Supported: paragraphs (single newlines are line breaks, as in chat), headings `#`–`###`,
 * `-`/`*` and numbered lists (an increasing numbering is kept as written, so "4." and "7."
 * stay 4 and 7), `>` quotes, fenced code blocks, tables (GitHub style: a
 * header row, a `|---|:---:|` row, then body rows; `\|` is a literal pipe), `inline code`,
 * **bold**, *italic* (also around **bold**), [links](https://…) and bare https:// URLs.
 */

/**
 * @typedef {{ t: 'text', v: string } | { t: 'code', v: string } | { t: 'br' }
 *   | { t: 'strong' | 'em', c: Inline[] } | { t: 'a', href: string, c: Inline[] }} Inline
 */
/**
 * @typedef {{ type: 'p' | 'quote', inline: Inline[] } | { type: 'h', level: number, inline: Inline[] }
 *   | { type: 'ul', items: Inline[][] } | { type: 'ol', items: Inline[][], numbers: number[] }
 *   | { type: 'code', text: string }
 *   | { type: 'table', align: Align[], head: Inline[][], rows: Inline[][][] }} Block
 */
/** @typedef {'' | 'left' | 'center' | 'right'} Align */

const FENCE = /^\s*```/;
const HEADING = /^(#{1,3})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const INLINE = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|(?<![\w*])\*((?:\*\*[^*\n]+\*\*|[^*\s])(?:\*\*[^*\n]+\*\*|[^*\n])*?)\*(?![\w*])|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/g;

/**
 * A table row's cells: outer pipes are optional, and `\|` is a pipe inside a cell (as on
 * GitHub, also inside `code`).
 * @param {string} line
 */
function splitRow(line) {
  const s = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

/**
 * Whether a table starts at line i: a row, then a rule row with as many cells.
 * @param {string[]} lines
 * @param {number} i
 */
function tableAt(lines, i) {
  const rule = lines[i + 1];
  return lines[i].includes('|') && rule !== undefined && rule.includes('|') && TABLE_RULE.test(rule)
    && splitRow(lines[i]).length === splitRow(rule).length;
}

/** @param {string} cell @returns {Align} */
function alignOf(cell) {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  return left && right ? 'center' : right ? 'right' : left ? 'left' : '';
}

/** @param {string} href */
export const safeHref = (href) => /^(https?:\/\/|mailto:)/i.test(href);

/**
 * @param {string} text
 * @returns {Block[]}
 */
export function parseMarkdown(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  /** @type {Block[]} */
  const blocks = [];
  const startsBlock = (/** @type {string} */ l) => FENCE.test(l) || HEADING.test(l) || BULLET.test(l) || NUMBERED.test(l) || QUOTE.test(l);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
    } else if (tableAt(lines, i)) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map(alignOf);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) {
        const cells = splitRow(lines[i]);
        rows.push(head.map((_, k) => parseInline(cells[k] ?? '')));
      }
      blocks.push({ type: 'table', align, head: head.map((c) => parseInline(c)), rows });
    } else if (FENCE.test(line)) {
      const body = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) body.push(lines[i]);
      i++; // the closing fence (or the end)
      blocks.push({ type: 'code', text: body.join('\n') });
    } else if (HEADING.test(line)) {
      const m = /** @type {RegExpExecArray} */ (HEADING.exec(line));
      blocks.push({ type: 'h', level: m[1].length, inline: parseInline(m[2]) });
      i++;
    } else if (BULLET.test(line)) {
      const items = [];
      for (; i < lines.length && BULLET.test(lines[i]); i++) items.push(parseInline(/** @type {RegExpExecArray} */ (BULLET.exec(lines[i]))[1]));
      blocks.push({ type: 'ul', items });
    } else if (NUMBERED.test(line)) {
      const items = [];
      /** @type {number[]} */
      const numbers = [];
      for (; i < lines.length && NUMBERED.test(lines[i]); i++) {
        const m = /** @type {RegExpExecArray} */ (NUMBERED.exec(lines[i]));
        numbers.push(Number(m[1]));
        items.push(parseInline(m[2]));
      }
      // Agents refer to questions by number: keep an increasing numbering as written
      // (a revised "4." and a new "7."); a "1. 1. 1." list counts up from its first number.
      const increasing = numbers.every((n, k) => k === 0 || n > numbers[k - 1]);
      blocks.push({ type: 'ol', items, numbers: increasing ? numbers : numbers.map((_, k) => numbers[0] + k) });
    } else if (QUOTE.test(line)) {
      const body = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) body.push(/** @type {RegExpExecArray} */ (QUOTE.exec(lines[i]))[1]);
      blocks.push({ type: 'quote', inline: withBreaks(body) });
    } else {
      const body = [];
      for (; i < lines.length && lines[i].trim() && (body.length === 0 || !(startsBlock(lines[i]) || tableAt(lines, i))); i++) body.push(lines[i]);
      blocks.push({ type: 'p', inline: withBreaks(body) });
    }
  }
  return blocks;
}

/** @param {string[]} lines @returns {Inline[]} the lines, with line breaks between them */
function withBreaks(lines) {
  return lines.flatMap((l, i) => (i ? [{ t: /** @type {const} */ ('br') }, ...parseInline(l.trim())] : parseInline(l.trim())));
}

/**
 * @param {string} s
 * @returns {Inline[]}
 */
export function parseInline(s) {
  /** @type {Inline[]} */
  const out = [];
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    const at = /** @type {number} */ (m.index);
    if (at > last) out.push({ t: 'text', v: s.slice(last, at) });
    if (m[1] !== undefined) out.push({ t: 'code', v: m[1] });
    else if (m[2] !== undefined) out.push(safeHref(m[3]) ? { t: 'a', href: m[3], c: parseInline(m[2]) } : { t: 'text', v: m[0] });
    else if (m[4] !== undefined) out.push({ t: 'strong', c: parseInline(m[4]) });
    else if (m[5] !== undefined) out.push({ t: 'em', c: parseInline(m[5]) });
    else out.push({ t: 'a', href: m[6], c: [{ t: 'text', v: m[6] }] });
    last = at + m[0].length;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}

/**
 * @param {string} text
 * @param {Document} [doc]
 * @returns {DocumentFragment}
 */
export function renderMarkdown(text, doc = document) {
  const frag = doc.createDocumentFragment();
  /** @param {Node} parent @param {Inline[]} inline */
  const addInline = (parent, inline) => {
    for (const x of inline) {
      if (x.t === 'text') parent.appendChild(doc.createTextNode(x.v));
      else if (x.t === 'br') parent.appendChild(doc.createElement('br'));
      else if (x.t === 'code') parent.appendChild(doc.createElement('code')).textContent = x.v;
      else if (x.t === 'a') {
        const a = doc.createElement('a');
        a.href = x.href;
        a.rel = 'noopener noreferrer';
        a.target = '_blank';
        addInline(a, x.c);
        parent.appendChild(a);
      } else addInline(parent.appendChild(doc.createElement(x.t)), x.c);
    }
  };
  for (const b of parseMarkdown(text)) {
    if (b.type === 'code') {
      frag.appendChild(doc.createElement('pre')).appendChild(doc.createElement('code')).textContent = b.text;
    } else if (b.type === 'table') {
      const wrap = frag.appendChild(doc.createElement('div'));
      wrap.className = 'table-wrap';
      const table = wrap.appendChild(doc.createElement('table'));
      /** @param {Node} parent @param {Inline[][]} cells @param {'th' | 'td'} tag */
      const addRow = (parent, cells, tag) => {
        const tr = parent.appendChild(doc.createElement('tr'));
        cells.forEach((c, k) => {
          const cell = tr.appendChild(doc.createElement(tag));
          if (b.align[k]) cell.className = `align-${b.align[k]}`;
          addInline(cell, c);
        });
      };
      addRow(table.appendChild(doc.createElement('thead')), b.head, 'th');
      const body = table.appendChild(doc.createElement('tbody'));
      for (const r of b.rows) addRow(body, r, 'td');
    } else if ('items' in b) {
      const list = frag.appendChild(doc.createElement(b.type));
      b.items.forEach((item, k) => {
        const li = list.appendChild(doc.createElement('li'));
        if (b.type === 'ol') li.value = b.numbers[k];
        addInline(li, item);
      });
    } else {
      const tag = b.type === 'h' ? `h${b.level + 3}` : b.type === 'quote' ? 'blockquote' : 'p';
      addInline(frag.appendChild(doc.createElement(tag)), b.inline);
    }
  }
  return frag;
}
