// @ts-check
/**
 * Ranking (G15; design §8.3): which concerns to raise now, best first. A pure function of
 * the concerns, their detector results, the model (decisions, nodes, profile), the moment
 * and the node: it reads nothing and runs nothing.
 *
 * 1. Keep the concerns that apply: `applies_when` matches the profile, and, when a moment
 *    is given, `when_to_raise` includes it.
 * 2. Drop the ones that are
 *    - out of scope: a node tagged with the concern's id is `out-of-scope` (the user
 *      parked it; it never resurfaces, VISION §4.3);
 *    - declined, or accepted (handled): a decision in force lists the concern. With a node,
 *      only decisions for the whole project, that node or one of its ancestors count. A
 *      decision whose revisit trigger fired is not in force: the concern comes back,
 *      marked with that decision and its reason;
 *    - handled by a sensor: a detector other than the rubric is `present` with
 *      confidence ≥ 0.6 (design §8.2).
 * 3. Score = weight(effective severity) × cost(retrofit) ÷ cost(now): weights
 *    2.5/5/7.5/10, costs 1/2/3.
 * 4. One-way doors first, then the score, then more `absent` evidence, then the id.
 * 5. The top 5 are the suggestions; the rest are counted. A concern that is back is always
 *    a suggestion, even past the top 5: the user was told it would come back.
 */
import { defaultRevisit, effectiveSeverity, profileMatches } from './concerns.js';
import { handlingSensor } from './detectors/index.js';
import { ancestors } from './index.js';
import { concernDecisions, describeRevisit } from './revisit.js';

/** @typedef {Record<string, unknown>} Data */
/** @typedef {import('./concerns.js').Concern} Concern */
/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('./index.js').IndexedRecord} IndexedRecord */
/** @typedef {import('./revisit.js').RevisitContext} RevisitContext */
/** @typedef {import('./detectors/index.js').DetectorResult} DetectorResult */
/** @typedef {'not-applicable' | 'not-now' | 'out-of-scope' | 'declined' | 'handled'} DropReason */
/**
 * @typedef {object} RankInput
 * @property {Concern[]} concerns                     the concerns in effect
 * @property {Map<string, DetectorResult[]>} results  detector results by concern id
 * @property {ProjectIndex} index
 * @property {RevisitContext} revisit
 * @property {string} [moment]
 * @property {string} [node]
 * @property {number} [limit]                         default 5
 */
/**
 * @typedef {object} Back  a concern back because the trigger of its decision fired
 * @property {string} decision
 * @property {string} status   accepted or declined
 * @property {string} reason   the first line of the decision's body, else its title
 * @property {string[]} why    the parts of the trigger that fired
 */
/**
 * @typedef {object} Suggestion
 * @property {string} id
 * @property {string} title
 * @property {string} group
 * @property {string} severity       for the current profile
 * @property {number} score
 * @property {boolean} oneWay
 * @property {string} cost_now
 * @property {string} retrofit_cost
 * @property {string} skip_risk
 * @property {string[]} sources
 * @property {Data | null} ratings
 * @property {DetectorResult[]} results  the detectors' results, without the decision check
 * @property {number} absent             how many of them are `absent`
 * @property {string | null} evidence    the strongest, in one line
 * @property {Back | null} back
 * @property {Data | null} ifDeclined    the revisit trigger a "no" gets by default (G28)
 * @property {string | null} asked       an open suggestion question about it: ask that one
 *   again rather than a second
 */
/** @typedef {{ id: string, reason: DropReason, detail: string, decision?: string }} Dropped  `decision`: the decision in force that settled it */
/** @typedef {{ suggestions: Suggestion[], more: Suggestion[], dropped: Dropped[] }} Ranking */

export const WEIGHTS = Object.freeze({ low: 2.5, medium: 5, high: 7.5, critical: 10 });
export const COSTS = Object.freeze({ low: 1, medium: 2, high: 3 });
export const TOP = 5;

/** @param {unknown} v @returns {v is Data} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {string} s @param {number} max */
const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
/** End a sentence with a period unless it has its own mark. @param {string} s */
const sentence = (s) => (/[.!?…]$/.test(s) ? s : `${s}.`);
/** @param {Record<string, number>} table @param {unknown} key */
const lookup = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : 0);

/**
 * Does the concern apply to this profile and moment? Cheap: callers run the detectors only
 * for the concerns that do.
 * @param {Concern} concern
 * @param {Data | null | undefined} profile
 * @param {string} [moment]
 * @returns {DropReason | null}  why not, or null when it applies
 */
export function notApplicable(concern, profile, moment) {
  if (!profileMatches(concern.data.applies_when, profile)) return 'not-applicable';
  const when = Array.isArray(concern.data.when_to_raise) ? concern.data.when_to_raise : [];
  if (moment !== undefined && !when.includes(moment)) return 'not-now';
  return null;
}

/**
 * Do this decision's nodes reach the node in question? A decision for no node in
 * particular covers the whole project.
 * @param {ProjectIndex} index
 * @param {string | undefined} node
 * @returns {(decision: Data) => boolean}
 */
function coversNode(index, node) {
  if (node === undefined) return () => true;
  const scope = [node, ...ancestors(index, node)];
  const linked = new Set(scope.flatMap((id) => {
    const d = index.nodes.get(id)?.data.decisions;
    return Array.isArray(d) ? d : [];
  }));
  return (decision) => {
    const nodes = Array.isArray(decision.nodes) ? decision.nodes : [];
    return linked.has(decision.id) || nodes.length === 0 || nodes.some((n) => scope.includes(String(n)));
  };
}

/** @param {IndexedRecord} d */
const reasonOf = (d) => clip(d.body.split('\n').find((l) => l.trim())?.trim() ?? String(d.data.title), 100);

/**
 * The latest decision whose trigger fired.
 * @param {{ decision: IndexedRecord, why: string[] }[]} due
 * @returns {Back | null}
 */
function lastBack(due) {
  const last = [...due].sort((a, b) => String(b.decision.data.created).localeCompare(String(a.decision.data.created)))[0];
  return last ? { decision: last.decision.id, status: String(last.decision.data.status), reason: reasonOf(last.decision), why: last.why } : null;
}

/**
 * The strongest evidence in one line: what was found missing, then what was found but not
 * surely enough, then what couldn't be told.
 * @param {DetectorResult[]} results
 * @returns {string | null}
 */
function strongest(results) {
  const order = { absent: 0, present: 1, unknown: 2 };
  const best = [...results].sort((a, b) => order[a.state] - order[b.state] || b.confidence - a.confidence
    || Number(a.type === 'reviewer_rubric') - Number(b.type === 'reviewer_rubric'))[0];
  return best ? `${best.state}: ${best.evidence[0] ?? ''}` : null;
}

/**
 * @param {RankInput} input
 * @returns {Ranking}
 */
export function rankConcerns({ concerns, results, index, revisit, moment, node, limit = TOP }) {
  const profile = index.profile?.data ?? null;
  const covers = coversNode(index, node);
  const parked = [...index.nodes.values()].filter((n) => n.data.status === 'out-of-scope' && Array.isArray(n.data.tags));
  /** @type {Map<string, string>} concern id → its open suggestion question */
  const asked = new Map();
  for (const r of index.records.values()) {
    const source = r.kind === 'question' && r.data.status === 'open' && typeof r.data.source === 'string' ? r.data.source : '';
    if (source.startsWith('concern:') && !asked.has(source.slice(8))) asked.set(source.slice(8), r.id);
  }
  /** @type {Dropped[]} */
  const dropped = [];
  /** @type {Suggestion[]} */
  const ranked = [];
  for (const c of concerns) {
    const not = notApplicable(c, profile, moment);
    if (not) {
      dropped.push({ id: c.id, reason: not, detail: not === 'not-now' ? `raised at ${(/** @type {unknown[]} */ (c.data.when_to_raise ?? [])).join(', ')}` : 'applies_when does not match the profile' });
      continue;
    }
    const off = parked.find((n) => /** @type {unknown[]} */ (n.data.tags).includes(c.id));
    if (off) {
      dropped.push({ id: c.id, reason: 'out-of-scope', detail: `node ${off.id} is out of scope` });
      continue;
    }
    const { live, due } = concernDecisions(index, c.id, revisit, covers);
    if (live.length) {
      const d = live[0];
      dropped.push({ id: c.id, reason: d.data.status === 'declined' ? 'declined' : 'handled', detail: `${d.data.status} in ${d.id}`, decision: d.id });
      continue;
    }
    const all = (results.get(c.id) ?? []).filter((r) => r.type !== 'decision_exists');
    const sensor = handlingSensor(all);
    if (sensor) {
      dropped.push({ id: c.id, reason: 'handled', detail: `${sensor.type}: ${sensor.evidence[0] ?? 'present'}` });
      continue;
    }
    const severity = effectiveSeverity(c.data, profile);
    ranked.push({
      id: c.id,
      title: String(c.data.title),
      group: String(c.data.group),
      severity,
      score: Math.round(((lookup(WEIGHTS, severity) * lookup(COSTS, c.data.retrofit_cost)) / (lookup(COSTS, c.data.cost_now) || 1)) * 100) / 100,
      oneWay: c.data.reversibility === 'one-way',
      cost_now: String(c.data.cost_now),
      retrofit_cost: String(c.data.retrofit_cost),
      skip_risk: String(c.data.skip_risk),
      sources: Array.isArray(c.data.sources) ? c.data.sources.map(String) : [],
      ratings: isMap(c.data.ratings) ? c.data.ratings : null,
      results: all,
      absent: all.filter((r) => r.state === 'absent').length,
      evidence: strongest(all),
      back: lastBack(due),
      ifDeclined: defaultRevisit(c.data, profile),
      asked: asked.get(c.id) ?? null,
    });
  }
  ranked.sort((a, b) => Number(b.oneWay) - Number(a.oneWay) || b.score - a.score || b.absent - a.absent || a.id.localeCompare(b.id));
  const shown = ranked.filter((s, i) => i < limit || s.back);
  return { suggestions: shown, more: ranked.filter((s) => !shown.includes(s)), dropped };
}

/**
 * Lenses (VISION §4.4; the Phase 1 UI): for each concern, the nodes that carry it: tagged
 * with its id or its group, or linked to a decision about it in force (the decision's
 * `nodes`, or a node's `decisions`).
 * @param {Concern[]} concerns
 * @param {ProjectIndex} index
 * @param {RevisitContext} revisit
 * @returns {Record<string, { node: string, tagged: boolean, decisions: string[] }[]>}
 */
export function lenses(concerns, index, revisit) {
  /** @type {Record<string, { node: string, tagged: boolean, decisions: string[] }[]>} */
  const out = {};
  for (const c of concerns) {
    const { live } = concernDecisions(index, c.id, revisit);
    /** @type {Map<string, { node: string, tagged: boolean, decisions: string[] }>} */
    const at = new Map();
    /** @param {string} id */
    const entry = (id) => {
      let e = at.get(id);
      if (!e) at.set(id, (e = { node: id, tagged: false, decisions: [] }));
      return e;
    };
    for (const n of index.nodes.values()) {
      const tags = Array.isArray(n.data.tags) ? n.data.tags : [];
      if (tags.includes(c.id) || tags.includes(c.data.group)) entry(n.id).tagged = true;
      const linked = Array.isArray(n.data.decisions) ? n.data.decisions : [];
      for (const d of live) if (linked.includes(d.id)) entry(n.id).decisions.push(d.id);
    }
    for (const d of live) {
      for (const id of Array.isArray(d.data.nodes) ? d.data.nodes : []) {
        if (index.nodes.has(String(id)) && !entry(String(id)).decisions.includes(d.id)) entry(String(id)).decisions.push(d.id);
      }
    }
    if (at.size) out[c.id] = [...at.values()].sort((a, b) => a.node.localeCompare(b.node));
  }
  return out;
}

/**
 * What the page shows with each open suggestion question (design §4.4): why the concern
 * matters here, and when a "no" would come back.
 * @param {Concern[]} concerns
 * @param {ProjectIndex} index
 * @param {RevisitContext} revisit
 * @returns {Record<string, { severity: string, oneWay: boolean, skip_risk: string, sources: string[], ifDeclined: string, back: Back | null }>}
 */
export function suggestionFacts(concerns, index, revisit) {
  const profile = index.profile?.data ?? null;
  const asked = new Set([...index.records.values()].filter((r) => r.kind === 'question' && r.data.status === 'open').map((r) => r.data.source));
  return Object.fromEntries(concerns.filter((c) => asked.has(`concern:${c.id}`)).map((c) => [c.id, {
    severity: effectiveSeverity(c.data, profile),
    oneWay: c.data.reversibility === 'one-way',
    skip_risk: String(c.data.skip_risk ?? ''),
    sources: Array.isArray(c.data.sources) ? c.data.sources.map(String) : [],
    ifDeclined: describeRevisit(defaultRevisit(c.data, profile)),
    back: lastBack(concernDecisions(index, c.id, revisit).due),
  }]));
}

const REASON_WORDS = /** @type {Record<DropReason, string>} */ ({
  handled: 'handled', declined: 'declined', 'out-of-scope': 'out of scope', 'not-applicable': 'not for this profile', 'not-now': 'not at this moment',
});

/**
 * `vi concerns` as text: two lines per suggestion (the risk and the evidence; then the
 * ratings and the first source), then what wasn't raised and why. About 380 characters a
 * suggestion, so five fit in about 1,900 (G10).
 * @param {Ranking} ranking
 * @param {{ moment?: string, node?: string }} where
 * @returns {string}
 */
export function formatRanking(ranking, { moment, node }) {
  const at = [moment && `moment ${moment}`, node && `node ${node}`].filter(Boolean).join(', ');
  const total = ranking.suggestions.length + ranking.more.length;
  const lines = [total
    ? `Concerns to raise${at ? ` (${at})` : ''}: ${ranking.suggestions.length}${ranking.more.length ? ` of ${total}` : ''}`
    : `Nothing to raise${at ? ` (${at})` : ''}.`];
  ranking.suggestions.forEach((s, i) => {
    const tags = [s.severity, `score ${s.score}`, ...(s.oneWay ? ['one-way'] : [])].join(', ');
    const back = s.back ? ` BACK: ${s.back.status} in ${s.back.decision} ("${clip(s.back.reason, 60)}"); ${sentence(s.back.why.join('; '))}` : '';
    const seen = s.evidence ? ` Seen: ${sentence(clip(s.evidence, 80))}` : '';
    const no = s.ifDeclined ? ` A no returns ${describeRevisit(s.ifDeclined)}.` : " A no doesn't come back on its own.";
    const asked = s.asked ? ` Asked already in ${s.asked}: ask it again, not a second time.` : '';
    lines.push(`${i + 1}. ${s.id} (${tags}):${back} ${sentence(clip(s.skip_risk, 110))}${seen}${no}${asked}`);
    const ratings = s.ratings ? `now: ${Object.entries(s.ratings).map(([k, v]) => `${k} ${String(v)}`).join(', ')}` : '';
    const source = s.sources.length ? `${clip(s.sources[0], 70)}${s.sources.length > 1 ? ` (+${s.sources.length - 1})` : ''}` : '';
    if (ratings || source) lines.push(`   ${[ratings, source].filter(Boolean).join(' · ')}`);
  });
  /** @type {Map<DropReason, number>} */
  const counts = new Map();
  for (const d of ranking.dropped) counts.set(d.reason, (counts.get(d.reason) ?? 0) + 1);
  const order = /** @type {DropReason[]} */ (['handled', 'declined', 'out-of-scope', 'not-applicable', 'not-now']);
  const not = order.filter((r) => counts.has(r)).map((r) => `${counts.get(r)} ${REASON_WORDS[r]}`);
  if (not.length) lines.push(`Not raised: ${not.join(', ')}.`);
  return `${lines.join('\n')}\n`;
}
