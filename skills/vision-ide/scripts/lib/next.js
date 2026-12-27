// @ts-check
/**
 * What to work on next (`vi next`; design §4.5, §7, §16.4): whose turn it is on every unfinished
 * leaf, the blocking questions, and the critical path. The answers come from
 * assets/shared/, so the page shows the same.
 */
import { criticalPath, obstacles, unfinishedLeaves } from '../../assets/shared/frontier.js';
import { groupOf, turnOf } from '../../assets/shared/flow.js';
import { loadModel } from './model.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('../../assets/shared/frontier.js').Obstacle} Obstacle */

/** @typedef {{ id: string, title: string, status: string, type?: string, stage?: string, label: string, chapter?: string, group?: string, stop?: true, critical: boolean, obstacles: Obstacle[] }} Leaf */
/** @typedef {{ id: string, node: string, prompt: string, recommended?: string, holds: string[] }} HoldingQuestion */

/**
 * @typedef {object} Next
 * @property {number} leaves              every work leaf, finished ones included
 * @property {Leaf[]} running
 * @property {Leaf[]} agent               the agent can go on now
 * @property {Leaf[]} you                 the user is next
 * @property {HoldingQuestion[]} questions  open blocking questions that hold up leaves
 * @property {Leaf[]} shape               nothing blocks them, but they aren't worked out yet
 * @property {Leaf[]} waiting             for other work or an open setup chapter
 * @property {{ id: string, status: string }[]} criticalPath  first to last
 */

/** Lines per list in the text output; `--json` has them all. */
const MAX_LINES = 10;

/**
 * @param {ProjectIndex} index
 * @returns {Next}
 */
export function whatNext(index) {
  const model = loadModel(index);
  const path = criticalPath(model);
  const critical = new Set(path);
  const statusOf = (/** @type {string} */ id) => String(index.nodes.get(id)?.data.status ?? 'fog');
  /** @type {Next} */
  const next = {
    leaves: [...index.nodes.values()].filter((n) => n.graph === 'work' && n.children.length === 0).length,
    running: [], agent: [], you: [], questions: [], shape: [], waiting: [],
    criticalPath: path.map((id) => ({ id, status: statusOf(id) })),
  };
  /** @type {Map<string, HoldingQuestion>} */
  const questions = new Map();
  for (const id of unfinishedLeaves(model)) {
    const data = index.nodes.get(id)?.data ?? {};
    const turn = turnOf(model, id);
    if (turn.who === 'finished') continue;
    const why = obstacles(model, id);
    const group = groupOf(model, id);
    /** @type {Leaf} */
    const leaf = {
      id, title: String(data.title ?? id), status: statusOf(id),
      ...(typeof data.type === 'string' ? { type: data.type } : {}), ...(turn.stages[turn.at] ? { stage: turn.stages[turn.at].title } : {}),
      label: turn.label, ...(turn.why ? { chapter: turn.why } : {}), ...(group ? { group } : {}), ...(data.stop === true ? { stop: true } : {}),
      critical: critical.has(id), obstacles: why,
    };
    next[turn.who].push(leaf);
    for (const o of why) {
      if (o.kind !== 'question') continue;
      const q = questions.get(o.question) ?? holding(index, o.question, o.on);
      q.holds.push(id);
      questions.set(q.id, q);
    }
  }
  next.questions = [...questions.values()];
  return next;
}

/**
 * @param {ProjectIndex} index @param {string} id @param {string} node
 * @returns {HoldingQuestion}
 */
function holding(index, id, node) {
  const data = index.records.get(id)?.data ?? {};
  const options = Array.isArray(data.options) ? data.options : [];
  const label = options.find((o) => o?.key === data.recommended)?.label;
  return {
    id, node, prompt: String(data.prompt ?? ''),
    ...(typeof data.recommended === 'string' ? { recommended: label ? `${data.recommended}, "${label}"` : data.recommended } : {}),
    holds: [],
  };
}

/**
 * @param {Next} next
 * @returns {string}
 */
export function formatNext(next) {
  if (next.leaves === 0) return 'The work graph is empty: there is nothing to pick from yet.\n';
  if (!next.criticalPath.length) return 'Every leaf of the work graph is finished.\n';
  /** @type {string[]} */
  const lines = [];
  /** @param {string} title @param {string[]} items */
  const section = (title, items) => {
    lines.push(items.length ? `${title} (${items.length}):` : `${title}: none`, ...items.slice(0, MAX_LINES).map((i) => `- ${i}`));
    if (items.length > MAX_LINES) lines.push(`- … and ${items.length - MAX_LINES} more (--json lists them all)`);
  };
  /** @param {Leaf} l @param {string[]} [facts] */
  const line = (l, facts = []) => `${l.id}: ${l.title} (${[[l.type, l.stage].filter(Boolean).join(', ') || l.status, ...facts, ...(l.group ? [`group ${l.group}`] : []), ...(l.stop ? ['a stop point'] : []), ...(l.critical ? ['on the critical path'] : [])].join('; ')})`;

  if (next.running.length) section('Being worked on', next.running.map((l) => line(l)));
  section('The agent can go on', next.agent.map((l) => line(l)));
  section('The user is next', next.you.map((l) => line(l)));
  if (next.questions.length) {
    section('Blocking questions', next.questions.map((q) => `${q.id}: ${q.prompt}${q.recommended ? ` (recommended: ${q.recommended})` : ''} Holds up: ${q.holds.join(', ')}`));
  }
  if (next.shape.length) section('Not worked out yet', next.shape.map((l) => line(l, shapeFacts(l))));
  if (next.waiting.length) {
    const setup = next.waiting.filter((l) => l.chapter).length;
    lines.push(`Waiting for other work: ${next.waiting.length - setup}${setup ? `; for open setup chapters: ${setup}` : ''}`);
  }
  const n = next.criticalPath.length;
  lines.push(`Critical path (${n} unfinished ${n === 1 ? 'leaf' : 'leaves'}): ${next.criticalPath.map((s) => `${s.id} (${s.status})`).join(' → ')}`);
  return `${lines.join('\n')}\n`;
}

/** @param {Leaf} leaf @returns {string[]} */
function shapeFacts(leaf) {
  return [leaf.status, ...leaf.obstacles.flatMap((o) => (o.kind === 'fog' ? [`${o.on} above it is fog`] : o.kind === 'missing' ? [`no ${o.field}`] : []))];
}
