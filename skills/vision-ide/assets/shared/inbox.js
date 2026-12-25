// @ts-check
/**
 * The order of the Inbox (design §10; VISION §17): blocking questions, then the rest; a
 * question that waits for another open one comes last. Within each, what deserves the most
 * thought first, then the oldest.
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
 * @returns {{ blocking: T[], open: T[], later: T[] }}
 */
export function inboxOrder(records) {
  const all = [...records].filter((r) => r.kind === 'question' && r.data.status === 'open')
    .sort((a, b) => weight(a) - weight(b) || String(a.data.created).localeCompare(String(b.data.created)) || a.id.localeCompare(b.id));
  const ids = new Set(all.map((q) => q.id));
  /** @type {{ blocking: T[], open: T[], later: T[] }} */
  const out = { blocking: [], open: [], later: [] };
  for (const q of all) {
    const waits = Array.isArray(q.data.deps) && q.data.deps.some((d) => d !== q.id && ids.has(d));
    (waits ? out.later : q.data.blocking === true ? out.blocking : out.open).push(q);
  }
  return out;
}

/** The concern a question suggests, or null for an ordinary question. @param {Question} q @returns {string | null} */
export const concernOf = (q) => (typeof q.data.source === 'string' && q.data.source.startsWith('concern:') ? q.data.source.slice('concern:'.length) : null);
