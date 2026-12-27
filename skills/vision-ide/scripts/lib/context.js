// @ts-check
/**
 * The context bundle (VISION §8; design §9.5): what an agent working on one node needs, as
 * one block of text that a subagent's brief can hold whole. Its sections come in a fixed
 * order under fixed headings, and each is there even when empty (it then says so), so a
 * prompt can rely on them:
 *
 * 1. `## Project`: the profile, and the first lines of the vision.
 * 2. `## Ancestors`: their summaries, top level first.
 * 3. `## Node`: its file, as it is.
 * 4. `## Children`: their summaries, so a breakdown starts from what is already there.
 * 5. `## Neighbours`: the nodes one hop away, through edges and `touches` either way, and
 *    through the ancestors' edges, which apply to the node too (design §4.3).
 * 6. `## Decisions`: the title and choice of each decision in force (accepted or declined)
 *    linked to the node, its ancestors or its neighbours, then those for the whole project.
 * 7. `## Concerns`: the ranking for this node (T2.5): the open ones with their evidence,
 *    then the ones decided, found in the code, or out of scope.
 *
 * Text taken from files (the node, the vision) is fenced, so its headings can't be taken
 * for the bundle's. The playbook and the skills (VISION §8, item 7) join in Phase 5. The
 * archive is never read. Above BUDGET characters, the bundle names its biggest section.
 */
import { loadConcerns } from './concerns.js';
import { detectConcern, detectContext } from './detectors/index.js';
import { ancestors } from './index.js';
import { notApplicable, rankConcerns } from './ranking.js';
import { describeRevisit } from './revisit.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('./index.js').IndexedRecord} IndexedRecord */
/** @typedef {import('./ranking.js').Ranking} Ranking */
/** @typedef {import('./detectors/index.js').DetectorResult} DetectorResult */
/** @typedef {{ heading: string, text: string }} Section */
/**
 * @typedef {object} Bundle
 * @property {string} node
 * @property {Section[]} sections   in HEADINGS order
 * @property {string} text          what render-context prints
 * @property {Section | null} biggest  the biggest section, when the text is over BUDGET
 */

/** Design §4.8: about 6K tokens. */
export const BUDGET = 24_000;
export const HEADINGS = Object.freeze(['Project', 'Ancestors', 'Node', 'Children', 'Neighbours', 'Decisions', 'Concerns']);
const VISION_LINES = 6;
const VISION_CHARS = 800;

/** What to do when a section makes the bundle too big. */
export const TRIM = Object.freeze(/** @type {Record<string, string>} */ ({
  Project: 'shorten the start of the vision in project.md',
  Ancestors: "shorten the ancestors' summaries",
  Node: 'move detail from the body into child nodes',
  Children: 'group the children under fewer, larger ones',
  Neighbours: 'group the linked nodes under a parent and link to the parent instead',
  Decisions: 'mark the decisions that no longer hold as superseded',
  Concerns: 'decide the open concerns',
}));

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @returns {string[]} */
const list = (v) => (Array.isArray(v) ? v.map(String) : []);
/** @param {string} s @param {number} max */
const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
/** End a sentence with a period unless it has its own mark. @param {string} s */
const sentence = (s) => (/[.!?…]$/.test(s) ? s : `${s}.`);
/** A profile value on one line. @param {unknown} v @returns {string} */
const inline = (v) => (Array.isArray(v) ? v.map(inline).join(', ') : isMap(v) ? JSON.stringify(v) : String(v));
/**
 * Text from a file, in a code fence one backtick longer than any run inside it, so its own
 * headings never pass for the bundle's.
 * @param {string} text
 */
const fence = (text) => {
  const ticks = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));
  return `${ticks}markdown\n${text}\n${ticks}`;
};
/** @param {IndexedRecord} r */
const byCreated = (r) => `${String(r.data.created ?? '')} ${r.id}`;

/**
 * The bundle for one node. Runs the concerns' detectors (approved commands are not run:
 * their last result is used, as in `vi concerns`).
 * @param {ProjectIndex} index
 * @param {string} id   a node id in the index
 * @returns {Promise<Bundle>}
 */
export async function contextBundle(index, id) {
  return formatBundle(index, id, await concernRanking(index, id));
}

/**
 * @param {ProjectIndex} index
 * @param {string} node
 * @returns {Promise<Ranking | null>}  null without a profile
 */
async function concernRanking(index, node) {
  if (!index.profile) return null;
  const concerns = [...loadConcerns(index).active.values()];
  const ctx = detectContext(index.visionDir, { index, commands: 'cached' });
  /** @type {Map<string, DetectorResult[]>} */
  const results = new Map();
  for (const c of concerns) {
    if (!notApplicable(c, index.profile.data)) results.set(c.id, (await detectConcern(c, ctx)).results);
  }
  return rankConcerns({ concerns, results, index, revisit: ctx.revisit, node });
}

/**
 * The bundle's text, from the index and the concern ranking. Reads only the node's file.
 * @param {ProjectIndex} index
 * @param {string} id
 * @param {Ranking | null} ranking
 * @returns {Bundle}
 */
export function formatBundle(index, id, ranking) {
  const node = index.nodes.get(id);
  if (!node) throw new Error(`there is no node "${id}"`);
  const up = ancestors(index, id);
  const near = neighbours(index, id);
  /** @type {Record<string, string>} */
  const body = {
    Project: [projectText(index), ...agreedText(index, [id, ...up, ...list(node.data.touches)])].join('\n'),
    Ancestors: up.length ? up.map((a) => nodeLine(index, a)).join('\n') : 'none: a top-level node',
    Node: `.vision-ide/${node.file}:\n${fence(index.tree.read(node.file).trimEnd())}`,
    Children: node.children.length ? node.children.map((c) => nodeLine(index, c)).join('\n') : 'none: a leaf',
    Neighbours: near.size ? [...near].map(([n, how]) => nodeLine(index, n, how)).join('\n') : 'none',
    Decisions: decisionsText(index, [id, ...up, ...near.keys()]),
    Concerns: concernsText(ranking),
  };
  const sections = HEADINGS.map((heading) => ({ heading, text: body[heading] }));
  const title = String(node.data.title ?? id);
  const text = `# Context for node ${id}: ${title}\n\n${sections.map((s) => `## ${s.heading}\n${s.text}\n`).join('\n')}`;
  const biggest = text.length > BUDGET ? [...sections].sort((a, b) => b.text.length - a.text.length)[0] : null;
  return { node: id, sections, text, biggest };
}

/**
 * The profile, one field a line, then the vision's first lines.
 * @param {ProjectIndex} index
 * @returns {string}
 */
function projectText(index) {
  if (!index.profile) return 'No profile yet: .vision-ide/project.md is missing.';
  const lines = Object.entries(index.profile.data).map(([k, v]) => `${k}: ${inline(v)}`);
  const vision = index.profile.body.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  /** @type {string[]} */
  const shown = [];
  let chars = 0;
  for (const line of vision) {
    if (shown.length === VISION_LINES || chars + line.length > VISION_CHARS) break;
    shown.push(line);
    chars += line.length + 1;
  }
  if (!shown.length && vision.length) shown.push(clip(vision[0], VISION_CHARS));
  if (shown.length) {
    lines.push('', 'Vision (the first lines of .vision-ide/project.md):', fence(shown.join('\n')));
    if (shown.length < vision.length || shown[shown.length - 1] !== vision[shown.length - 1]) lines.push('(more in the file)');
  }
  return lines.join('\n');
}

/**
 * What the setup questions settled for these nodes and the parts around them (design §16.3).
 * @param {ProjectIndex} index @param {string[]} scope @returns {string[]}
 */
function agreedText(index, scope) {
  const about = new Set(scope.flatMap((n) => [n, ...ancestors(index, n)]));
  const chapters = index.chapters.filter((c) => c.data.summary && (!list(c.data.covers).length || list(c.data.covers).some((n) => about.has(n))));
  return chapters.length ? ['', 'Agreed in the setup questions:', ...chapters.map((c) => `- ${String(c.data.title)}: ${String(c.data.summary).replace(/\s+/g, ' ').trim()}`)] : [];
}

/**
 * `- id: Title (status; how it is linked). Summary`
 * @param {ProjectIndex} index
 * @param {string} id
 * @param {string[]} [how]
 * @returns {string}
 */
function nodeLine(index, id, how = []) {
  const n = index.nodes.get(id);
  const data = n?.data ?? {};
  const summary = typeof data.summary === 'string' && data.summary ? ` ${data.summary}` : '';
  return `- ${id}: ${String(data.title ?? id)} (${[String(data.status ?? 'no status'), ...how].join('; ')}).${summary}`;
}

/**
 * The nodes one hop away, each with how it is linked, in a fixed order: the node's own
 * edges, its `touches`, its ancestors' edges (nearest first), then the edges and
 * `touches` of other nodes that point at it, in index order. The node and its ancestors
 * are left out, and so are ids that are not in the index.
 * - `this uses`: the node has an edge to it; `uses this`: it has an edge to the node;
 * - `backend depends-on`: the edge is the ancestor backend's;
 * - `this touches` / `touches this`: a work leaf and the system node it changes.
 * @param {ProjectIndex} index
 * @param {string} id
 * @returns {Map<string, string[]>}  node id → how it is linked
 */
export function neighbours(index, id) {
  const node = index.nodes.get(id);
  const up = ancestors(index, id);
  const skip = new Set([id, ...up]);
  /** @type {Map<string, string[]>} */
  const near = new Map();
  /** @param {string} to @param {string} how */
  const add = (to, how) => {
    if (skip.has(to) || !index.nodes.has(to)) return;
    const hows = near.get(to) ?? [];
    if (!hows.includes(how)) hows.push(how);
    near.set(to, hows);
  };
  /** @param {string} n */
  const edges = (n) => (Array.isArray(index.nodes.get(n)?.data.edges) ? /** @type {unknown[]} */ (index.nodes.get(n)?.data.edges) : []).filter(isMap);
  for (const e of edges(id)) add(String(e.to), `this ${String(e.kind)}`);
  for (const t of list(node?.data.touches)) add(t, 'this touches');
  for (const a of [...up].reverse()) for (const e of edges(a)) add(String(e.to), `${a} ${String(e.kind)}`);
  for (const other of index.nodes.values()) {
    if (other.id === id) continue;
    for (const e of edges(other.id)) if (e.to === id) add(other.id, `${String(e.kind)} this`);
    if (list(other.data.touches).includes(id)) add(other.id, 'touches this');
  }
  return near;
}

/**
 * The decisions in force for these nodes (listing one of them, or listed by one), then
 * those for the whole project (no nodes), each in the order they were made.
 * @param {ProjectIndex} index
 * @param {string[]} scope
 * @returns {string}
 */
function decisionsText(index, scope) {
  const linked = new Set(scope.flatMap((n) => list(index.nodes.get(n)?.data.decisions)));
  /** @type {IndexedRecord[]} */
  const here = [];
  /** @type {IndexedRecord[]} */
  const project = [];
  for (const r of index.records.values()) {
    if (r.kind !== 'decision' || (r.data.status !== 'accepted' && r.data.status !== 'declined')) continue;
    const nodes = list(r.data.nodes);
    if (!nodes.length) project.push(r);
    else if (linked.has(r.id) || nodes.some((n) => scope.includes(n))) here.push(r);
  }
  const all = [...here.sort((a, b) => byCreated(a).localeCompare(byCreated(b))), ...project.sort((a, b) => byCreated(a).localeCompare(byCreated(b)))];
  if (!all.length) return 'none';
  return [...all.map(decisionLine), 'Why each was decided: .vision-ide/decisions/<id>-*.md'].join('\n');
}

/**
 * `- d-… (accepted; nodes: api): Title. Chosen: … Research: r-….`
 * @param {IndexedRecord} r
 * @returns {string}
 */
function decisionLine(r) {
  const nodes = list(r.data.nodes);
  const title = String(r.data.title ?? r.id);
  const chosen = typeof r.data.chosen === 'string' && r.data.chosen && r.data.chosen !== title ? ` Chosen: ${sentence(r.data.chosen)}` : '';
  const research = list(r.data.research);
  const back = r.data.status === 'declined' && describeRevisit(r.data.revisit) ? ` Back ${describeRevisit(r.data.revisit)}.` : '';
  return `- ${r.id} (${String(r.data.status)}; ${nodes.length ? `nodes: ${nodes.join(', ')}` : 'whole project'}): ${sentence(title)}${chosen}${research.length ? ` Research: ${research.join(', ')}.` : ''}${back}`;
}

/**
 * The concerns for this node: the open ones (at most five, best first) with the risk of
 * skipping them and the strongest evidence, then the rest by id.
 * @param {Ranking | null} ranking
 * @returns {string}
 */
function concernsText(ranking) {
  if (!ranking) return 'not known yet: they depend on the profile, which is missing';
  const lines = ranking.suggestions.length ? ['Open, best first:'] : ['Nothing open.'];
  for (const s of ranking.suggestions) {
    const tags = [s.severity, ...(s.oneWay ? ['one-way'] : [])].join(', ');
    const back = s.back ? ` Back: ${s.back.status} in ${s.back.decision}, but ${s.back.why.join('; ')}.` : '';
    const seen = s.evidence ? ` Seen: ${sentence(clip(s.evidence, 80))}` : '';
    lines.push(`- ${s.id} (${tags}): ${sentence(clip(s.skip_risk, 160))}${back}${seen}`);
  }
  if (ranking.more.length) lines.push(`Also open: ${ranking.more.map((s) => `${s.id} (${s.severity})`).join(', ')}.`);
  const decided = ranking.dropped.filter((d) => d.decision).map((d) => `${d.id} (${d.detail})`);
  if (decided.length) lines.push(`Decided: ${decided.join(', ')}.`);
  const found = ranking.dropped.filter((d) => d.reason === 'handled' && !d.decision).map((d) => d.id);
  if (found.length) lines.push(`Found in the code: ${found.join(', ')}.`);
  const parked = ranking.dropped.filter((d) => d.reason === 'out-of-scope').map((d) => `${d.id} (${d.detail})`);
  if (parked.length) lines.push(`Out of scope: ${parked.join(', ')}.`);
  return lines.join('\n');
}
