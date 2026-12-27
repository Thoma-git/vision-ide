// @ts-check
/**
 * Each work leaf carries a small workflow (VISION §19 H7; design §16.4): the stages of its
 * type, or its own. This works out where it stands and whose turn it is (H9), the same way
 * for the page and the CLI.
 */
import { isLeaf, lineage, storedStatus } from './graph.js';
import { obstacles, unfinishedLeaves } from './frontier.js';
import { blockers, isFinished } from './rollup.js';

/** @typedef {import('./graph.js').Model} Model */
/** @typedef {{ id: string, title: string, who: 'human' | 'agent', do: string, early?: boolean, skill?: string, on_fail?: string }} Stage */
/**
 * - `running`: the agent is on it;  - `you`: a human is next;  - `agent`: the agent can go on;
 * - `waiting`: for other work or an open setup chapter;  - `shape`: not worked out enough;
 * - `finished`.
 * @typedef {'running' | 'you' | 'agent' | 'waiting' | 'shape' | 'finished'} Who
 */
/**
 * @typedef {object} Turn
 * @property {Who} who
 * @property {Stage[]} stages
 * @property {number} at             index of the current stage; stages.length when finished
 * @property {boolean} human         a human takes part from here on
 * @property {string} label
 * @property {string} [why]          a chapter id, when an open setup chapter holds it up
 */

/** Failures in a row, without a human stage in between, before it goes back to the user (H8). */
export const MAX_LOOPS = 3;

/** @param {Model} model @param {string} id @returns {Stage[]} */
export function stagesOf(model, id) {
  const data = model.nodes.get(id)?.data ?? {};
  if (Array.isArray(data.stages) && data.stages.length) return data.stages;
  return model.types?.[String(data.type ?? '')]?.stages ?? [];
}

/** The open setup chapter that covers a leaf, itself or through what it touches. @param {Model} model @param {string} id */
export function openChapter(model, id) {
  const touches = model.nodes.get(id)?.data.touches;
  const about = new Set([id, ...(Array.isArray(touches) ? touches : [])].flatMap((n) => lineage(model, String(n))));
  return (model.chapters ?? []).find((c) => c.status === 'open' && Array.isArray(c.covers) && c.covers.some((n) => about.has(n)));
}

/** @param {Model} model @param {string} id a work leaf @returns {Turn} */
export function turnOf(model, id) {
  const stages = stagesOf(model, id);
  /** @param {Who} who @param {number} at @param {string} label @param {string} [why] @returns {Turn} */
  const turn = (who, at, label, why) => ({ who, stages, at, human: stages.slice(at).some((s) => s.who === 'human'), label, ...(why ? { why } : {}) });
  if (isFinished(model, id)) return turn('finished', stages.length, 'Finished');
  const at = Math.max(0, stages.findIndex((s) => s.id === model.nodes.get(id)?.data.stage));
  if (model.running[id]) return turn('running', at, 'Agent working');
  if (!stages.length || storedStatus(model, id) === 'fog') return turn('shape', at, 'Not worked out yet');
  const stage = stages[at];
  const held = blockers(model, id);
  const waits = !stage.early && held.some((b) => b.kind === 'dependency');
  if (held.some((b) => b.kind === 'question')) return turn('you', at, 'Your turn: a question');
  if (stage.who === 'human') return waits ? turn('waiting', at, 'Waiting, then you') : turn('you', at, 'Your turn');
  if (waits) return turn('waiting', at, 'Waiting for other work');
  const chapter = openChapter(model, id);
  if (chapter) return turn('waiting', at, 'Setup questions first', chapter.id);
  if (!stage.early && obstacles(model, id).length) return turn('shape', at, 'Not worked out yet');
  return turn('agent', at, stages.slice(at).some((s) => s.who === 'human') ? 'Agent, then you' : 'Agent only');
}

/**
 * The unfinished leaves a human or the agent can go on with now, in stored order.
 * @param {Model} model
 * @returns {{ you: string[], agent: string[] }}
 */
export function turns(model) {
  /** @type {{ you: string[], agent: string[] }} */
  const out = { you: [], agent: [] };
  for (const id of unfinishedLeaves(model)) {
    const { who } = turnOf(model, id);
    if (who === 'you' || who === 'agent') out[who].push(id);
  }
  return out;
}

/** The group a leaf belongs to: the nearest node with a `branch` (H11). @param {Model} model @param {string} id @returns {string | null} */
export const groupOf = (model, id) => lineage(model, id).find((n) => typeof model.nodes.get(n)?.data.branch === 'string') ?? null;

/**
 * Where a failed stage goes: the stage asked for, its `on_fail`, or the one before; after
 * MAX_LOOPS failures without a human stage in between, the first human stage.
 * @param {Stage[]} stages @param {number} at @param {unknown} loops  the node's `loops` @param {string} [to]
 * @returns {{ to: string, limit: boolean }}
 */
export function failTarget(stages, at, loops, to) {
  const humans = new Set(stages.filter((s) => s.who === 'human').map((s) => s.id));
  let recent = 0;
  for (const l of (Array.isArray(loops) ? loops : []).toReversed()) {
    if (humans.has(l.to)) break;
    recent += 1;
  }
  const human = stages.find((s) => s.who === 'human');
  if (human && recent >= MAX_LOOPS && !(to && humans.has(to))) return { to: human.id, limit: true };
  return { to: to ?? stages[at].on_fail ?? stages[Math.max(0, at - 1)].id, limit: false };
}

/** @param {Model} model @param {string} id @returns {boolean} an unfinished work leaf with a workflow */
export const hasFlow = (model, id) => model.nodes.get(id)?.graph === 'work' && isLeaf(model, id) && stagesOf(model, id).length > 0;
