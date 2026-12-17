// @ts-check
/**
 * archive: once a leaf is done, move its ephemeral records to archive/ (VISION §5,
 * design §5.5). Agents never load the archive, so the live model stays small.
 *
 * - Questions about the leaf that are answered or withdrawn. "About the leaf": the
 *   question's `node` is the leaf, or it has no `node` and the leaf lists it.
 * - Research notes past `recheck_after` that list the leaf, when no node they list is
 *   still active (all are done, dropped or out of scope).
 *
 * Decisions stay: they are durable. References to archived records stay valid, because
 * the index keeps archived ids. The moves run as one patch (`archive` ops), so they are
 * validated, locked and all-or-nothing like any other change.
 */
import { utcYmd } from './ids.js';
import { isLeaf } from './index.js';
import { TERMINAL_STATUSES } from './schema.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */

const TERMINAL = new Set(/** @type {readonly string[]} */ (TERMINAL_STATUSES));

/**
 * @param {ProjectIndex} index
 * @param {string} nodeId
 * @param {{ now?: Date }} [options]
 * @returns {{ error: string } | { ids: string[] }}  the records to archive, by id
 */
export function planArchive(index, nodeId, { now = new Date() } = {}) {
  const node = index.nodes.get(nodeId);
  if (!node) return { error: `there is no node "${nodeId}"` };
  if (!isLeaf(index, nodeId)) return { error: `"${nodeId}" has nodes inside it; archive works on leaves (archive each done leaf)` };
  if (node.data.status !== 'done') return { error: `"${nodeId}" is ${String(node.data.status)}, not done; archive it once it is done` };

  const ymd = utcYmd(now);
  const today = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`;
  const listed = new Set(Array.isArray(node.data.questions) ? node.data.questions : []);
  /** @type {string[]} */
  const ids = [];
  for (const r of index.records.values()) {
    const d = r.data;
    if (r.kind === 'question') {
      const about = d.node === nodeId || (d.node === undefined && listed.has(r.id));
      if (about && (d.status === 'answered' || d.status === 'withdrawn')) ids.push(r.id);
    } else if (r.kind === 'research') {
      const nodes = Array.isArray(d.nodes) ? d.nodes : [];
      const expired = typeof d.recheck_after === 'string' && d.recheck_after < today;
      const stillUsed = nodes.some((id) => {
        const status = index.nodes.get(id)?.data.status;
        return typeof status === 'string' && !TERMINAL.has(status);
      });
      if (nodes.includes(nodeId) && expired && !stillUsed) ids.push(r.id);
    }
  }
  return { ids: ids.sort() };
}
