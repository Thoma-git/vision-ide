// @ts-check
/**
 * Research notes as a cache (VISION §4.7, §9.6; design §9.3): find earlier research by key
 * words, and tell fresh notes from stale ones.
 *
 * A note is fresh up to and including its `recheck_after` day, and stale from the day
 * after (lint's `research-expired` uses the same rule). Words match the note's question
 * and its summary (the body), ignoring case; a note matches when it has all of them.
 * Small words ("which", "for", "the") are left out, so the agent may pass a whole question.
 */
import { isoDay } from './revisit.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('./index.js').IndexedRecord} IndexedRecord */
/**
 * @typedef {object} Note
 * @property {string} id
 * @property {string} question
 * @property {string} created         the datetime patch stamped
 * @property {string} recheck_after   a date
 * @property {boolean} fresh
 * @property {string} freshness       `fresh until <date>` or `stale since <date>`
 * @property {string[]} nodes
 * @property {{ url: string, title?: string, accessed?: string }[]} sources
 * @property {string} summary
 * @property {string} file            relative to .vision-ide/
 */

/** Words too common to tell notes apart. */
const SMALL_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'best', 'by', 'can', 'could', 'do', 'does', 'for', 'from', 'good', 'how', 'i', 'in',
  'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'should', 'that', 'the', 'this', 'to', 'use', 'using', 'we', 'what',
  'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
]);

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {string} day yyyy-mm-dd @returns {string} the day after */
function dayAfter(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return isoDay(d);
}

/**
 * @param {IndexedRecord} r
 * @param {string} today  yyyy-mm-dd
 * @returns {Note}
 */
function toNote(r, today) {
  const d = r.data;
  const recheck = typeof d.recheck_after === 'string' ? d.recheck_after : '';
  const fresh = recheck >= today;
  return {
    id: r.id,
    question: String(d.question ?? ''),
    created: String(d.created ?? ''),
    recheck_after: recheck,
    fresh,
    freshness: fresh ? `fresh until ${recheck}` : `stale since ${recheck ? dayAfter(recheck) : '(no recheck_after)'}`,
    nodes: Array.isArray(d.nodes) ? d.nodes.map(String) : [],
    sources: Array.isArray(d.sources)
      ? d.sources.filter(isMap).map((s) => ({ url: String(s.url ?? ''), ...(s.title ? { title: String(s.title) } : {}), ...(s.accessed ? { accessed: String(s.accessed) } : {}) }))
      : [],
    summary: r.body.trim(),
    file: r.file,
  };
}

/**
 * Every research note, newest first.
 * @param {ProjectIndex} index
 * @param {Date} [now]
 * @returns {Note[]}
 */
export function researchNotes(index, now = new Date()) {
  const today = isoDay(now);
  return [...index.records.values()].filter((r) => r.kind === 'research').map((r) => toNote(r, today))
    .sort((a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
}

/**
 * The words to look for: lowercased, without punctuation and small words.
 * @param {string[]} words
 * @returns {string[]}
 */
export function keyWords(words) {
  const all = words.join(' ').toLowerCase().split(/[^\p{L}\p{N}+#.-]+/u).map((w) => w.replace(/^[.-]+|[.-]+$/g, '')).filter(Boolean);
  return [...new Set(all.filter((w) => !SMALL_WORDS.has(w)))];
}

/**
 * The notes that hold every word in their question or summary, and, when none does, up to
 * three that hold the most of them (so a differently worded question still finds its note).
 * @param {Note[]} notes   newest first
 * @param {string[]} words key words (keyWords)
 * @returns {{ matches: Note[], partial: { note: Note, found: string[] }[] }}
 */
export function searchNotes(notes, words) {
  if (!words.length) return { matches: notes, partial: [] };
  const scored = notes.map((note) => {
    const text = `${note.question}\n${note.summary}`.toLowerCase();
    return { note, found: words.filter((w) => text.includes(w)) };
  });
  const matches = scored.filter((s) => s.found.length === words.length).map((s) => s.note);
  if (matches.length) return { matches, partial: [] };
  const partial = scored.filter((s) => s.found.length > 0).sort((a, b) => b.found.length - a.found.length).slice(0, 3);
  return { matches: [], partial };
}

/**
 * The decisions and questions that cite a note (`research: [r-…]`).
 * @param {ProjectIndex} index
 * @param {string} id
 * @returns {string[]}
 */
export function citedBy(index, id) {
  return [...index.records.values()]
    .filter((r) => (r.kind === 'decision' || r.kind === 'question') && Array.isArray(r.data.research) && r.data.research.includes(id))
    .map((r) => (r.kind === 'decision' ? `${r.id} (${r.data.status})` : `${r.id} (question, ${r.data.status})`));
}

/** @param {Note} n @returns {string} one line: id, question, freshness, nodes */
const line = (n) => `${n.id}: ${n.question} (${n.freshness}${n.nodes.length ? `; nodes: ${n.nodes.join(', ')}` : ''})`;

/**
 * `vision-ide research [words]` as text.
 * @param {{ matches: Note[], partial: { note: Note, found: string[] }[] }} found
 * @param {string[]} words
 * @param {number} total  notes in the model
 * @returns {string}
 */
export function formatSearch(found, words, total) {
  if (!total) return 'No research notes yet.\n';
  const out = [];
  if (found.matches.length) {
    out.push(...found.matches.map(line));
    const stale = found.matches.filter((n) => !n.fresh).length;
    out.push(`${found.matches.length} note${found.matches.length === 1 ? '' : 's'}${stale ? `, ${stale} stale (refresh one instead of writing another: vision-ide workflow research)` : ''}; read one with vision-ide research <id>.`);
  } else {
    out.push(`No note has all of: ${words.join(', ')}.`);
    if (found.partial.length) {
      out.push('Some of them:', ...found.partial.map((p) => `${line(p.note)} [has ${p.found.join(', ')}]`));
    }
  }
  return `${out.join('\n')}\n`;
}

/**
 * `vision-ide research <id>`: the whole note.
 * @param {Note} n
 * @param {string[]} cites  citedBy
 * @returns {string}
 */
export function formatNote(n, cites) {
  const out = [
    `${n.id}: ${n.question}`,
    `created ${n.created.slice(0, 10)}; ${n.freshness}${n.fresh ? '' : ' (refresh this note: vision-ide workflow research)'}`,
  ];
  if (n.nodes.length) out.push(`nodes: ${n.nodes.join(', ')}`);
  if (cites.length) out.push(`cited by: ${cites.join(', ')}`);
  if (n.sources.length) {
    out.push('sources:', ...n.sources.map((s) => `- ${s.title ? `${s.title} ` : ''}<${s.url}>${s.accessed ? ` (read ${s.accessed})` : ''}`));
  }
  out.push('', n.summary || '(no summary)');
  return `${out.join('\n')}\n`;
}
