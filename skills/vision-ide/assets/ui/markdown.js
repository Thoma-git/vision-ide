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
 * `-`/`*` and numbered lists, `>` quotes, fenced code blocks, `inline code`, **bold**,
 * *italic*, [links](https://…) and bare https:// URLs.
 */

/**
 * @typedef {{ t: 'text', v: string } | { t: 'code', v: string } | { t: 'br' }
 *   | { t: 'strong' | 'em', c: Inline[] } | { t: 'a', href: string, c: Inline[] }} Inline
 */
/**
 * @typedef {{ type: 'p' | 'quote', inline: Inline[] } | { type: 'h', level: number, inline: Inline[] }
 *   | { type: 'ul' | 'ol', items: Inline[][] } | { type: 'code', text: string }} Block
 */

const FENCE = /^\s*```/;
const HEADING = /^(#{1,3})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d{1,3}[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const INLINE = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/g;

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
    } else if (FENCE.test(line)) {
      const body = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) body.push(lines[i]);
      i++; // the closing fence (or the end)
      blocks.push({ type: 'code', text: body.join('\n') });
    } else if (HEADING.test(line)) {
      const m = /** @type {RegExpExecArray} */ (HEADING.exec(line));
      blocks.push({ type: 'h', level: m[1].length, inline: parseInline(m[2]) });
      i++;
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      const re = BULLET.test(line) ? BULLET : NUMBERED;
      const items = [];
      for (; i < lines.length && re.test(lines[i]); i++) items.push(parseInline(/** @type {RegExpExecArray} */ (re.exec(lines[i]))[1]));
      blocks.push({ type: re === BULLET ? 'ul' : 'ol', items });
    } else if (QUOTE.test(line)) {
      const body = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) body.push(/** @type {RegExpExecArray} */ (QUOTE.exec(lines[i]))[1]);
      blocks.push({ type: 'quote', inline: withBreaks(body) });
    } else {
      const body = [];
      for (; i < lines.length && lines[i].trim() && (body.length === 0 || !startsBlock(lines[i])); i++) body.push(lines[i]);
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
    } else if ('items' in b) {
      const list = frag.appendChild(doc.createElement(b.type));
      for (const item of b.items) addInline(list.appendChild(doc.createElement('li')), item);
    } else {
      const tag = b.type === 'h' ? `h${b.level + 3}` : b.type === 'quote' ? 'blockquote' : 'p';
      addInline(frag.appendChild(doc.createElement(tag)), b.inline);
    }
  }
  return frag;
}
