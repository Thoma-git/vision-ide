// @ts-check
/**
 * Ids and file names (G12; docs/design.md §4.2).
 *
 * - Nodes: a stable, human-chosen slug, e.g. `backend-auth`.
 * - Decisions, questions, research notes: `<d|q|r>-<yyyymmdd>-<4 chars>`, e.g.
 *   `d-20261217-k3f9`. The date is UTC; the suffix is random Crockford base32 (no i, l, o,
 *   u), so ids created in parallel worktrees practically never clash. If two ever do,
 *   validate reports a duplicate id when the branches merge.
 * - Record files are named `<id>-<slug>.md`.
 */
import { randomInt } from 'node:crypto';

export const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz';

/** @typedef {'decision'|'question'|'research'} RecordKind */

/** @type {Readonly<Record<RecordKind, string>>} */
export const RECORD_PREFIX = Object.freeze({ decision: 'd', question: 'q', research: 'r' });

export const RECORD_ID_RE = /^([dqr])-(\d{8})-([0-9a-hjkmnp-tv-z]{4})$/;
export const NODE_ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;

/**
 * A valid node id: 2–48 chars of a-z, 0-9 and single hyphens, not ending in a hyphen,
 * and not shaped like a record id (so the two can never be confused).
 * @param {unknown} s
 * @returns {s is string}
 */
export function isNodeId(s) {
  return typeof s === 'string' && NODE_ID_RE.test(s) && !s.endsWith('-') && !s.includes('--') && !RECORD_ID_RE.test(s);
}

/**
 * @param {unknown} s
 * @param {RecordKind} [kind] if given, the prefix must match it
 * @returns {s is string}
 */
export function isRecordId(s, kind) {
  if (typeof s !== 'string') return false;
  const m = RECORD_ID_RE.exec(s);
  if (!m || !isValidYmd(m[2])) return false;
  return kind ? m[1] === RECORD_PREFIX[kind] : true;
}

/** @param {string} id @returns {RecordKind | null} */
export function recordKindOf(id) {
  const m = RECORD_ID_RE.exec(id);
  if (!m) return null;
  const kind = /** @type {RecordKind[]} */ (Object.keys(RECORD_PREFIX)).find((k) => RECORD_PREFIX[k] === m[1]);
  return kind ?? null;
}

/** @param {string} ymd @returns {boolean} */
function isValidYmd(ymd) {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(4, 6));
  const d = Number(ymd.slice(6, 8));
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** @param {Date} date @returns {string} yyyymmdd in UTC */
export function utcYmd(date) {
  return date.toISOString().slice(0, 10).replaceAll('-', '');
}

/**
 * @typedef {object} NewIdOptions
 * @property {Date} [now]                     defaults to the current time
 * @property {{ has(id: string): boolean }} [taken]  ids already in use; we retry on a clash
 * @property {(max: number) => number} [random]      integer in [0, max); for tests
 */

/**
 * @param {RecordKind} kind
 * @param {NewIdOptions} [options]
 * @returns {string}
 */
export function newRecordId(kind, { now = new Date(), taken, random = randomInt } = {}) {
  const prefix = `${RECORD_PREFIX[kind]}-${utcYmd(now)}-`;
  for (let attempt = 0; attempt < 100; attempt++) {
    let suffix = '';
    for (let i = 0; i < 4; i++) suffix += CROCKFORD[random(32)];
    const id = prefix + suffix;
    if (!taken?.has(id)) return id;
  }
  throw new Error(`could not find a free ${kind} id for ${utcYmd(now)} after 100 attempts`);
}

/**
 * Turn a title into a file-name slug: lowercase ASCII, hyphen-separated, at most `max`
 * chars, cut at a hyphen when possible. Returns '' when nothing usable is left.
 * @param {string} text
 * @param {number} [max]
 * @returns {string}
 */
export function slugify(text, max = 40) {
  const plain = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const lastHyphen = cut.lastIndexOf('-');
  return (lastHyphen >= max / 2 ? cut.slice(0, lastHyphen) : cut).replace(/-+$/, '');
}

/**
 * @param {string} id a record id
 * @param {string} title
 * @returns {string} e.g. `d-20261217-k3f9-use-postgres.md`
 */
export function recordFileName(id, title) {
  return `${id}-${slugify(title) || 'untitled'}.md`;
}

/**
 * @param {string} name a file name such as `d-20261217-k3f9-use-postgres.md`
 * @returns {{ id: string, slug: string } | null}
 */
export function parseRecordFileName(name) {
  const m = /^([dqr]-\d{8}-[0-9a-hjkmnp-tv-z]{4})(?:-([a-z0-9-]+))?\.md$/.exec(name);
  if (!m || !isRecordId(m[1])) return null;
  return { id: m[1], slug: m[2] ?? '' };
}
