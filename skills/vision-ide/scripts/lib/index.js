// @ts-check
/**
 * The project index: everything in .vision-ide/ that the other commands need, read once.
 *
 * - Nodes: every folder under `system/` or `work/` that holds a `node.md`. Folder nesting
 *   is the abstraction-layer nesting; the parent is the nearest folder above with a
 *   `node.md`. Children are ordered by folder name.
 * - Records: the `*.md` files directly in `decisions/`, `questions/` and `research/`.
 * - Archived records: only the ids in the file names under `archive/`, so references to
 *   them stay valid. Their content is never read (design §4.1, §5.5).
 * - The profile (`project.md`), and the project's workflow and concern files
 *   (`workflows/*.yaml`, `concerns/*.yaml`), which add to or replace the skill's own.
 *
 * The index never throws on bad content. Anything it can't make sense of becomes a
 * problem; validate (T0.3) reports problems together with its own checks.
 *
 * It reads through a Tree (lib/tree.js): the disk by default, or the disk plus a patch's
 * pending changes, so patch can validate a state before writing it.
 */
import { parseRecordFileName } from './ids.js';
import { parseFrontmatterDoc, parseYamlFile } from './yaml-io.js';
import { GRAPHS, RECORD_DIRS } from './schema.js';
import { diskTree } from './tree.js';

/** @typedef {'system'|'work'} Graph */
/** @typedef {import('./ids.js').RecordKind} RecordKind */
/** @typedef {import('./tree.js').Tree} Tree */

/**
 * @typedef {object} IndexedNode
 * @property {string} id
 * @property {Graph} graph            the graph folder it lives in
 * @property {string} dir             folder relative to .vision-ide/, '/'-separated
 * @property {string} file            `${dir}/node.md`
 * @property {string | null} parent   parent node id; null for a top-level node
 * @property {string[]} children      child node ids, by folder name
 * @property {number} depth           0 for top-level nodes
 * @property {Record<string, unknown>} data
 * @property {string} body
 */

/**
 * @typedef {object} IndexedRecord
 * @property {string} id
 * @property {RecordKind} kind
 * @property {string} file            relative to .vision-ide/
 * @property {Record<string, unknown>} data
 * @property {string} body
 */

/**
 * @typedef {object} IndexedDoc        project.md, a workflow or a concern file
 * @property {string} file            relative to .vision-ide/
 * @property {Record<string, unknown>} data
 * @property {string} body            '' for plain YAML files
 */

/** @typedef {{ file: string, rule: string, message: string }} IndexProblem */

/**
 * @typedef {object} ProjectIndex
 * @property {string} visionDir
 * @property {Map<string, IndexedNode>} nodes
 * @property {Record<Graph, string[]>} roots   top-level node ids per graph
 * @property {Map<string, IndexedRecord>} records
 * @property {Map<string, string>} archived      archived record id → file under archive/
 * @property {IndexedDoc | null} profile         project.md, if present and readable
 * @property {IndexedDoc[]} workflows            workflows/*.yaml, by file name
 * @property {IndexedDoc[]} concerns             concerns/*.yaml, by file name
 * @property {IndexedDoc[]} nodeTypes            nodes/*.yaml, by file name (design §16.4)
 * @property {IndexedDoc[]} chapters             chapters/*.yaml, by file name (design §16.3)
 * @property {IndexProblem[]} problems
 * @property {Tree} tree                         what it was read from
 */

export const NODE_FILE = 'node.md';
export const PROFILE_FILE = 'project.md';
export const WORKFLOWS_DIR = 'workflows';
export const CONCERNS_DIR = 'concerns';
export const NODE_TYPES_DIR = 'nodes';
/** Review manuals, one per human-review node (design §16.6); read when they are shown. */
export const REVIEWS_DIR = 'reviews';
export const CHAPTERS_DIR = 'chapters';
export const ARCHIVE_DIR = 'archive';

/**
 * Read a frontmatter file (or, with `yaml`, a plain YAML file); on failure record a
 * problem and return null.
 * @param {Tree} tree
 * @param {string} rel
 * @param {IndexProblem[]} problems
 * @param {{ yaml?: boolean }} [options]
 * @returns {{ data: Record<string, unknown>, body: string } | null}
 */
function readDoc(tree, rel, problems, { yaml = false } = {}) {
  try {
    const text = tree.read(rel);
    return yaml ? { data: parseYamlFile(text), body: '' } : parseFrontmatterDoc(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    problems.push({ file: rel, rule: 'parse-error', message });
    return null;
  }
}

/**
 * @param {string} visionDir absolute path of the .vision-ide/ folder
 * @param {Tree} [tree] what to read; defaults to the disk
 * @returns {ProjectIndex}
 */
export function buildIndex(visionDir, tree = diskTree(visionDir)) {
  /** @type {ProjectIndex} */
  const index = {
    visionDir, nodes: new Map(), roots: { system: [], work: [] }, records: new Map(), archived: new Map(), profile: null, workflows: [], concerns: [], nodeTypes: [], chapters: [], problems: [], tree,
  };

  if (tree.isFile(PROFILE_FILE)) {
    const doc = readDoc(tree, PROFILE_FILE, index.problems);
    if (doc) index.profile = { file: PROFILE_FILE, ...doc };
  }
  for (const [dir, list] of /** @type {[string, IndexedDoc[]][]} */ ([[WORKFLOWS_DIR, index.workflows], [CONCERNS_DIR, index.concerns], [NODE_TYPES_DIR, index.nodeTypes], [CHAPTERS_DIR, index.chapters]])) {
    for (const name of tree.list(dir).filter((n) => n.endsWith('.yaml'))) {
      const file = `${dir}/${name}`;
      const doc = readDoc(tree, file, index.problems, { yaml: true });
      if (doc) list.push({ file, ...doc });
    }
  }

  for (const graph of GRAPHS) walkGraph(index, graph, graph, null, 0);
  for (const [kind, folder] of /** @type {[RecordKind, string][]} */ (Object.entries(RECORD_DIRS))) {
    readRecords(index, kind, folder);
  }
  readArchive(index, ARCHIVE_DIR);

  index.problems.sort((a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule));
  return index;
}

/**
 * @param {ProjectIndex} index
 * @param {Graph} graph
 * @param {string} relDir   folder whose subfolders are candidate child nodes
 * @param {string | null} parentId
 * @param {number} depth
 */
function walkGraph(index, graph, relDir, parentId, depth) {
  const { tree } = index;
  for (const name of tree.list(relDir)) {
    const dir = `${relDir}/${name}`;
    if (!tree.isDir(dir)) continue;
    const file = `${dir}/${NODE_FILE}`;
    if (!tree.isFile(file)) {
      index.problems.push({ file: dir, rule: 'orphan-folder', message: `folder has no ${NODE_FILE}; its contents are ignored` });
      continue;
    }
    const doc = readDoc(tree, file, index.problems);
    if (!doc) continue;
    const id = doc.data.id;
    if (typeof id !== 'string' || id === '') {
      index.problems.push({ file, rule: 'missing-id', message: 'node has no id; it and its children are ignored' });
      continue;
    }
    const existing = index.nodes.get(id);
    if (existing) {
      index.problems.push({ file, rule: 'duplicate-id', message: `id "${id}" is already used by ${existing.file}; this node and its children are ignored` });
      continue;
    }
    index.nodes.set(id, { id, graph, dir, file, parent: parentId, children: [], depth, data: doc.data, body: doc.body });
    if (parentId === null) index.roots[graph].push(id);
    else index.nodes.get(parentId)?.children.push(id);
    walkGraph(index, graph, dir, id, depth + 1);
  }
}

/**
 * @param {ProjectIndex} index
 * @param {RecordKind} kind
 * @param {string} folder
 */
function readRecords(index, kind, folder) {
  for (const name of index.tree.list(folder)) {
    if (!name.endsWith('.md')) continue;
    const file = `${folder}/${name}`;
    const doc = readDoc(index.tree, file, index.problems);
    if (!doc) continue;
    const id = doc.data.id;
    if (typeof id !== 'string' || id === '') {
      index.problems.push({ file, rule: 'missing-id', message: `${kind} has no id; it is ignored` });
      continue;
    }
    const existing = index.records.get(id);
    if (existing) {
      index.problems.push({ file, rule: 'duplicate-id', message: `id "${id}" is already used by ${existing.file}; this file is ignored` });
      continue;
    }
    index.records.set(id, { id, kind, file, data: doc.data, body: doc.body });
  }
}

/**
 * Collect archived record ids from file names, in any folder under archive/.
 * @param {ProjectIndex} index
 * @param {string} dir
 */
function readArchive(index, dir) {
  for (const name of index.tree.list(dir)) {
    const path = `${dir}/${name}`;
    if (index.tree.isDir(path)) {
      readArchive(index, path);
      continue;
    }
    const id = parseRecordFileName(name)?.id;
    if (!id) continue;
    const live = index.records.get(id);
    const other = live?.file ?? index.archived.get(id);
    if (other) {
      index.problems.push({ file: path, rule: 'duplicate-id', message: `id "${id}" is also used by ${other}; keep only one of the two files` });
      continue;
    }
    index.archived.set(id, path);
  }
}

/**
 * Ancestor ids, from the top-level node down to the parent.
 * @param {ProjectIndex} index
 * @param {string} id
 * @returns {string[]}
 */
export function ancestors(index, id) {
  /** @type {string[]} */
  const out = [];
  for (let p = index.nodes.get(id)?.parent ?? null; p !== null; p = index.nodes.get(p)?.parent ?? null) out.unshift(p);
  return out;
}

/**
 * Descendant ids, depth-first in folder order.
 * @param {ProjectIndex} index
 * @param {string} id
 * @returns {string[]}
 */
export function descendants(index, id) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} n */
  const visit = (n) => {
    for (const child of index.nodes.get(n)?.children ?? []) {
      out.push(child);
      visit(child);
    }
  };
  visit(id);
  return out;
}

/**
 * @param {ProjectIndex} index
 * @param {string} id
 * @returns {boolean} true when the node has no children
 */
export function isLeaf(index, id) {
  return (index.nodes.get(id)?.children.length ?? 0) === 0;
}
