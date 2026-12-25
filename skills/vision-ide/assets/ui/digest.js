// @ts-check
/**
 * What the views need from `/api/state`, worked out once per change of the files, so the
 * graphs, the outline and the node panel can't disagree.
 */
import { criticalPath, readyFrontier } from '../shared/frontier.js';
import { makeModel } from '../shared/graph.js';

/** @typedef {{ id: string, graph: 'system' | 'work', parent: string | null, children: string[], data: Record<string, any>, body: string }} StateNode */
/** @typedef {{ id: string, kind: string, data: Record<string, any>, body: string }} StateRecord */
/** The nodes that carry a concern. @typedef {{ id: string, title: string, group: string, nodes: { node: string, tagged: boolean, decisions: string[] }[] }} Lens */
/** What the Inbox shows with a suggestion. @typedef {{ severity: string, oneWay: boolean, skip_risk: string, sources: string[], ifDeclined: string, back: { decision: string, status: string, reason: string, why: string[] } | null }} SuggestionFacts */
/** When a decision comes back, and why it is due now. @typedef {{ revisit: string, due: string[] }} DecisionFacts */
/** @typedef {{ data: Record<string, any>, body: string }} Profile */
/** @typedef {{ nodes: StateNode[], records: StateRecord[], lenses: Lens[], suggestions: Record<string, SuggestionFacts>, decisions: Record<string, DecisionFacts>, profile: Profile | null }} State */
/**
 * @typedef {object} Digest
 * @property {import('../shared/graph.js').Model} model
 * @property {Map<string, StateNode>} nodes
 * @property {Map<string, StateRecord>} records
 * @property {Lens[]} lenses
 * @property {Record<string, SuggestionFacts>} suggestions  by concern id
 * @property {Record<string, DecisionFacts>} decisions  by decision id
 * @property {Profile | null} profile  null until the init conversation wrote it
 * @property {Set<string>} ready        work leaves that can start now
 * @property {string[]} criticalPath
 * @property {Map<string, number>} questions  open questions by node
 */

/** @param {State} state @returns {Digest} */
export function digest(state) {
  const model = makeModel(state.nodes, state.records);
  /** @type {Map<string, number>} */
  const questions = new Map();
  for (const r of state.records) {
    if (r.kind === 'question' && r.data.status === 'open' && typeof r.data.node === 'string') questions.set(r.data.node, (questions.get(r.data.node) ?? 0) + 1);
  }
  return {
    model, questions, lenses: state.lenses, suggestions: state.suggestions, decisions: state.decisions, profile: state.profile ?? null,
    nodes: new Map(state.nodes.map((n) => [n.id, n])),
    records: new Map(state.records.map((r) => [r.id, r])),
    ready: new Set(readyFrontier(model)),
    criticalPath: criticalPath(model),
  };
}

/** @type {Record<string, string>} edge kinds as words between two titles */
const WORDS = { 'depends-on': 'depends on', 'reads-writes': 'reads and writes', emits: 'emits to', 'deploys-to': 'deploys to' };
/** @param {string} kind */
export const words = (kind) => WORDS[kind] ?? kind;

/** @param {number} n @param {string} word */
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** @param {Digest} d @param {string} id */
export const titleOf = (d, id) => String(d.nodes.get(id)?.data.title ?? id);
