// @ts-check
/**
 * The order of the Inbox (design §10; VISION §17): blocking questions, then the rest; a
 * question that waits for another open one comes last. Within each, what deserves the most
 * thought first, then the oldest. Setup questions come first, chapter by chapter, and what
 * the user isn't sure about yet comes last (VISION §19 H5).
 */

/** @typedef {{ id: string, kind: string, data: Record<string, any> }} Question */

const IMPORTANCE = ['decide-carefully', 'your-call', 'check', 'skim'];
/** @param {Question} q */
const weight = (q) => {
  const i = IMPORTANCE.indexOf(q.data.importance);
  return i < 0 ? IMPORTANCE.indexOf('check') : i;
};

/**
 * @template {Question} T
 * @param {Iterable<T>} records
 * @param {{ id: string, title: string, order?: number }[]} [chapters]
 * @returns {{ setup: { title: string, questions: T[] }[], blocking: T[], open: T[], later: T[], unsure: T[] }}
 */
export function inboxOrder(records, chapters = []) {
  const all = [...records].filter((r) => r.kind === 'question' && r.data.status === 'open')
    .sort((a, b) => weight(a) - weight(b) || String(a.data.created).localeCompare(String(b.data.created)) || a.id.localeCompare(b.id));
  const ids = new Set(all.map((q) => q.id));
  /** @type {{ setup: { title: string, questions: T[] }[], blocking: T[], open: T[], later: T[], unsure: T[] }} */
  const out = { setup: [], blocking: [], open: [], later: [], unsure: [] };
  const setup = new Map([...chapters].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((c) => [c.id, { title: c.title, questions: /** @type {T[]} */ ([]) }]));
  for (const q of all) {
    if (q.data.deferred === true) {
      out.unsure.push(q);
      continue;
    }
    const chapter = setup.get(q.data.chapter);
    if (chapter) {
      chapter.questions.push(q);
      continue;
    }
    const waits = Array.isArray(q.data.deps) && q.data.deps.some((d) => d !== q.id && ids.has(d));
    (waits ? out.later : q.data.blocking === true ? out.blocking : out.open).push(q);
  }
  out.setup = [...setup.values()].filter((c) => c.questions.length);
  return out;
}

/** The concern a question suggests, or null for an ordinary question. @param {Question} q @returns {string | null} */
export const concernOf = (q) => (typeof q.data.source === 'string' && q.data.source.startsWith('concern:') ? q.data.source.slice('concern:'.length) : null);
