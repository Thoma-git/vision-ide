// @ts-check
/**
 * Node types (design §16.4): the workflow template of each kind of work node. The skill
 * ships them in `nodes/<type>.yaml`; a project file `.vision-ide/nodes/<type>.yaml`
 * replaces the one with the same id or adds a new type.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKILL_DIR } from './workflows.js';
import { parseYamlFile } from './yaml-io.js';

/** @typedef {import('../../assets/shared/flow.js').Stage} Stage */
/** @typedef {{ id: string, title: string, summary: string, stages: Stage[], source: 'shipped' | 'project', replaces?: boolean }} NodeType */

/** The order the shipped types are shown in; the project's own come after. */
const ORDER = ['task', 'fix', 'research', 'prototype', 'decide', 'agent-review', 'human-review', 'docs'];

/** @type {NodeType[] | null} */
let shipped = null;

/** @returns {NodeType[]} */
export function shippedNodeTypes() {
  shipped ??= readdirSync(join(SKILL_DIR, 'nodes')).filter((f) => f.endsWith('.yaml')).map((f) => ({
    .../** @type {any} */ (parseYamlFile(readFileSync(join(SKILL_DIR, 'nodes', f), 'utf8'), { file: `nodes/${f}` })), source: /** @type {const} */ ('shipped'),
  })).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  return shipped;
}

/**
 * The types in effect, by id.
 * @param {{ nodeTypes: { data: Record<string, unknown> }[] } | null} index
 * @returns {Record<string, NodeType>}
 */
export function nodeTypes(index) {
  /** @type {Record<string, NodeType>} */
  const out = Object.fromEntries(shippedNodeTypes().map((t) => [t.id, t]));
  for (const { data } of index?.nodeTypes ?? []) {
    if (typeof data.id !== 'string') continue;
    const stages = Array.isArray(data.stages) ? data.stages.filter((s) => s && typeof s === 'object') : [];
    out[data.id] = /** @type {any} */ ({ ...data, title: String(data.title ?? data.id), summary: String(data.summary ?? ''), stages, source: 'project', replaces: data.id in out });
  }
  return out;
}
