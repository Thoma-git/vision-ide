// @ts-check
/**
 * What the views need from `/api/state`, worked out once per change of the files, so the
 * graphs, the outline and the node panel can't disagree.
 */
import { criticalPath } from '../shared/frontier.js';
import { turns } from '../shared/flow.js';
import { makeModel } from '../shared/graph.js';

/** @typedef {{ id: string, graph: 'system' | 'work', parent: string | null, children: string[], data: Record<string, any>, body: string }} StateNode */
/** @typedef {{ id: string, kind: string, data: Record<string, any>, body: string }} StateRecord */
/** The nodes that carry a concern. @typedef {{ id: string, title: string, group: string, nodes: { node: string, tagged: boolean, decisions: string[] }[] }} Lens */
/** What the Inbox shows with a suggestion. @typedef {{ severity: string, oneWay: boolean, skip_risk: string, sources: string[], ifDeclined: string, back: { decision: string, status: string, reason: string, why: string[] } | null }} SuggestionFacts */
/** When a decision comes back, and why it is due now. @typedef {{ revisit: string, due: string[] }} DecisionFacts */
/** @typedef {{ data: Record<string, any>, body: string }} Profile */
/** @typedef {{ id: string, title: string, summary: string, stages: import('../shared/flow.js').Stage[], source: 'shipped' | 'project', replaces?: boolean }} NodeType */
/** @typedef {{ id: string, source: string, title: string, url?: string, file?: string, line?: number, detail?: string }} Issue */
/** @typedef {{ phase: string, step: string, at?: number, of?: number, updated: string }} Progress */
/** @typedef {{ mode: string, parallel: number, max_nodes: number | null, until: string | null, pause_at: number, keep_warm: string }} AwaySettings */
/** @typedef {{ on: boolean, settings: AwaySettings, started: string | null, ended: string | null, reason?: string, paused_until: string | null, skipped: Record<string, string>, log: { at: string, node: string, title: string, what: string, note?: string }[] }} Away */
/** @typedef {{ fresh: boolean, five_hour?: { used: number, resets: number }, seven_day?: { used: number, resets: number } }} Usage */
/** Node workflows, setup, issues, reviews and away mode (design §16). @typedef {{ nodeTypes: Record<string, NodeType>, chapters: import('../shared/graph.js').Chapter[], running: Record<string, { stage: string, at: string }>, progress: Progress | null, existing: boolean | null, issues: Issue[], reviews: Record<string, string>, away: Away, usage: Usage }} Setup */
/** @typedef {{ nodes: StateNode[], records: StateRecord[], lenses: Lens[], suggestions: Record<string, SuggestionFacts>, decisions: Record<string, DecisionFacts>, profile: Profile | null } & Setup} State */
/**
 * @typedef {object} Digest
 * @property {import('../shared/graph.js').Model} model
 * @property {Map<string, StateNode>} nodes
 * @property {Map<string, StateRecord>} records
 * @property {Lens[]} lenses
 * @property {Record<string, SuggestionFacts>} suggestions  by concern id
 * @property {Record<string, DecisionFacts>} decisions  by decision id
 * @property {Profile | null} profile  null until the init conversation wrote it
 * @property {{ you: Set<string>, agent: Set<string> }} turns  leaves waiting for you, or for the agent
 * @property {Setup} setup
 * @property {string[]} criticalPath
 * @property {Map<string, number>} questions  open questions by node
 */

/** @param {State} state @returns {Digest} */
export function digest(state) {
  const model = makeModel(state.nodes, state.records, Object.fromEntries(Object.keys(state.running).map((id) => [id, /** @type {const} */ ('in-progress')])), { types: state.nodeTypes, chapters: state.chapters });
  /** @type {Map<string, number>} */
  const questions = new Map();
  for (const r of state.records) {
    if (r.kind === 'question' && r.data.status === 'open' && typeof r.data.node === 'string') questions.set(r.data.node, (questions.get(r.data.node) ?? 0) + 1);
  }
  const turn = turns(model);
  return {
    model, questions, lenses: state.lenses, suggestions: state.suggestions, decisions: state.decisions, profile: state.profile ?? null,
    nodes: new Map(state.nodes.map((n) => [n.id, n])),
    records: new Map(state.records.map((r) => [r.id, r])),
    turns: { you: new Set(turn.you), agent: new Set(turn.agent) },
    setup: state,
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
