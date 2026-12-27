// @ts-check
/**
 * Moving a node through its workflow, as patch ops (design §16.4): shared by `vi stage` and
 * the page's own edits, so both follow the same rules.
 */
import { failTarget } from '../../assets/shared/flow.js';

/** @typedef {import('../../assets/shared/flow.js').Stage} Stage */
/** @typedef {{ stages: Stage[], at: number }} At */
/** @typedef {Record<string, unknown>} Data */

/** The current stage is done: on to the next one, or finished. @param {string} id @param {At} turn @returns {{ op: Data, next?: Stage }} */
export function doneOp(id, { stages, at }) {
  const next = stages[at + 1];
  return next ? { op: { op: 'update', id, set: { stage: next.id } }, next } : { op: { op: 'update', id, set: { status: 'done' }, unset: ['stage'] } };
}

/**
 * The current stage failed: back to an earlier one, with the reason; a finished node opens again.
 * @param {string} id @param {Data} data @param {At} turn @param {string} why @param {string | undefined} to @param {Date} now
 * @returns {{ op: Data, to: string, limit: boolean }}
 */
export function failOp(id, data, { stages, at }, why, to, now) {
  const from = Math.min(at, stages.length - 1);
  const target = failTarget(stages, from, data.loops, to);
  const loop = { from: stages[from].id, to: target.to, why: why.trim().slice(0, 300), at: now.toISOString().replace(/\.\d{3}Z$/, 'Z') };
  return { op: { op: 'update', id, set: { stage: target.to, ...(data.status === 'done' ? { status: 'ready' } : {}) }, add: { loops: [loop] } }, ...target };
}

/**
 * Where a node stands after its workflow changed: the same stage when it still exists, else
 * the nearest later one that does, else the last. Null: nothing to change.
 * @param {unknown} stage @param {Stage[]} before @param {Stage[]} after @returns {string | null}
 */
export function carryStage(stage, before, after) {
  if (typeof stage !== 'string' || !after.length || after.some((s) => s.id === stage)) return null;
  const later = before.slice(before.findIndex((s) => s.id === stage) + 1).find((s) => after.some((a) => a.id === s.id));
  return (later ?? after[after.length - 1]).id;
}
