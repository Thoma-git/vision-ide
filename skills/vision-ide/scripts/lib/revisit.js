// @ts-check
/**
 * Revisit triggers (VISION §4.5; design §8.3): when a decision should be looked at again.
 *
 * A decision's `revisit` fires when any one of its parts holds:
 * - `profile`: every dimension it lists matches the current profile (as `applies_when`;
 *   a dimension the profile hasn't set doesn't match);
 * - `date`: that day has come (UTC);
 * - `node_done`: that node is `done`.
 *
 * An accepted or declined decision whose trigger has fired is *revisit-due*: lint reports
 * it, and it stops handling its concerns, so a declined concern comes back with the old
 * reason (T2.4, T2.5). A superseded decision is history and never due.
 */
import { profileMatches } from './concerns.js';
import { utcYmd } from './ids.js';

/** @typedef {Record<string, unknown>} Data */
/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('./index.js').IndexedRecord} IndexedRecord */
/**
 * @typedef {object} RevisitContext
 * @property {Data | null} profile
 * @property {string} today                          yyyy-mm-dd, UTC
 * @property {(id: string) => unknown} nodeStatus    a node's stored status (undefined: no such node)
 */

/** @param {unknown} v @returns {v is Data} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {Date} date @returns {string} yyyy-mm-dd in UTC */
export function isoDay(date) {
  const ymd = utcYmd(date);
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`;
}

/**
 * @param {ProjectIndex} index
 * @param {Date} [now]
 * @returns {RevisitContext}
 */
export function revisitContext(index, now = new Date()) {
  return {
    profile: index.profile?.data ?? null,
    today: isoDay(now),
    nodeStatus: (id) => index.nodes.get(id)?.data.status,
  };
}

/** @param {Data} profileMatch e.g. `{ambition: [product, production]}` @returns {string} */
const describeProfile = (profileMatch) => Object.entries(profileMatch)
  .map(([dim, values]) => `${dim} is ${(Array.isArray(values) ? values : [values]).map(String).join(' or ')}`)
  .join(' and ');

/**
 * Why a trigger has fired: one phrase per part that holds, or none.
 * @param {unknown} revisit
 * @param {RevisitContext} ctx
 * @returns {string[]}
 */
export function firedParts(revisit, ctx) {
  if (!isMap(revisit)) return [];
  /** @type {string[]} */
  const why = [];
  if (isMap(revisit.profile) && Object.keys(revisit.profile).length > 0 && profileMatches(revisit.profile, ctx.profile)) {
    why.push(`the profile now has ${describeProfile(revisit.profile)}`);
  }
  if (typeof revisit.date === 'string' && revisit.date <= ctx.today) why.push(`${revisit.date} has come`);
  if (typeof revisit.node_done === 'string' && ctx.nodeStatus(revisit.node_done) === 'done') why.push(`${revisit.node_done} is done`);
  return why;
}

/**
 * Why a decision is due to be looked at again: the parts of its trigger that hold. Empty
 * when it isn't due; a superseded decision never is.
 * @param {Data} decision  the decision's frontmatter
 * @param {RevisitContext} ctx
 * @returns {string[]}
 */
export function revisitDue(decision, ctx) {
  if (decision.status === 'superseded') return [];
  return firedParts(decision.revisit, ctx);
}

/**
 * The decisions about a concern still in force: accepted or declined ones that list it.
 * `live` ones cover it; `due` ones have a trigger that fired, so they no longer do.
 * @param {ProjectIndex} index
 * @param {string} concern
 * @param {RevisitContext} ctx
 * @param {(decision: Data) => boolean} [applies]  e.g. only decisions about one node
 * @returns {{ live: IndexedRecord[], due: { decision: IndexedRecord, why: string[] }[] }}
 */
export function concernDecisions(index, concern, ctx, applies = () => true) {
  /** @type {IndexedRecord[]} */
  const live = [];
  /** @type {{ decision: IndexedRecord, why: string[] }[]} */
  const due = [];
  for (const r of index.records.values()) {
    if (r.kind !== 'decision' || (r.data.status !== 'accepted' && r.data.status !== 'declined')) continue;
    if (!Array.isArray(r.data.concerns) || !r.data.concerns.includes(concern) || !applies(r.data)) continue;
    const why = revisitDue(r.data, ctx);
    if (why.length) due.push({ decision: r, why });
    else live.push(r);
  }
  return { live, due };
}

/**
 * A trigger in words, for people and the agent: `when ambition is product or production`,
 * `on 2027-03-01`, `when auth is done`, joined with "or".
 * @param {unknown} revisit
 * @returns {string}  '' for none
 */
export function describeRevisit(revisit) {
  if (!isMap(revisit)) return '';
  const parts = [
    ...(isMap(revisit.profile) && Object.keys(revisit.profile).length ? [`when ${describeProfile(revisit.profile)}`] : []),
    ...(typeof revisit.date === 'string' ? [`on ${revisit.date}`] : []),
    ...(typeof revisit.node_done === 'string' ? [`when ${revisit.node_done} is done`] : []),
  ];
  return parts.join(', or ');
}
