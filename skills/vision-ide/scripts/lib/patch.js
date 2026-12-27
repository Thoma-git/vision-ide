// @ts-check
/**
 * patch: the only way to change .vision-ide/ (design §5.2–5.4).
 *
 * A patch is a list of ops applied in order to an in-memory copy of the project. The
 * resulting files are put in an Overlay (lib/tree.js), the index is rebuilt through it
 * and validated, and the files are written only when the patch adds no errors. So an
 * invalid patch changes nothing. Errors the project already had don't block a patch;
 * they are counted in `preexisting`.
 *
 * Everything runs under runtime/write.lock. The CLI (`vision-ide patch`) and the
 * server's mechanical edits (lib/server/mechanical.js) both go through it.
 */
import { createHash } from 'node:crypto';
import { ARCHIVE_DIR, buildIndex, CHAPTERS_DIR, CONCERNS_DIR, descendants, NODE_FILE, NODE_TYPES_DIR, PROFILE_FILE, WORKFLOWS_DIR } from './index.js';
import { isNodeId, newRecordId, recordFileName } from './ids.js';
import { LOCK_FILE, LockTimeoutError, withWriteLock } from './lock.js';
import { findRefs, removeRefs } from './refs.js';
import { revisitContext, revisitDue } from './revisit.js';
import { CHAPTER, CONCERN, GRAPHS, NODE, NODE_TYPE, PROFILE, RECORD_DIRS, SCHEMAS, WORKFLOW } from './schema.js';
import { commit, diskTree, isWithin, Overlay, UnsupportedFileError } from './tree.js';
import { validateIndex } from './validate.js';
import { serializeFrontmatterDoc, serializeYamlFile } from './yaml-io.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('./index.js').IndexedNode} IndexedNode */
/** @typedef {import('./index.js').IndexedRecord} IndexedRecord */
/** @typedef {import('./ids.js').RecordKind} RecordKind */
/** @typedef {import('./schema.js').RecordSchema} RecordSchema */
/** @typedef {import('./tree.js').Tree} Tree */
/** @typedef {import('./tree.js').Changes} Changes */
/** @typedef {import('./validate.js').Issue} Issue */
/** @typedef {Record<string, unknown>} Data */

/** @typedef {{ op?: number, file: string, rule: string, message: string }} PatchIssue  `op` counts from 1 */

/**
 * @typedef {object} PatchResult
 * @property {boolean} ok           the patch is valid
 * @property {boolean} applied      it was written (false with `check` or when rejected)
 * @property {string[]} wrote       files written, or that would be with `check`
 * @property {string[]} removed     files removed, or that would be with `check`
 * @property {Record<string, string>} created   placeholder → the new record's id
 * @property {Record<string, string | null>} hashes  content hash per written item (node or
 *   record id; `project.md`; `workflows/<id>.yaml`, `concerns/<id>.yaml`), for `expect` in a later patch. After an expect mismatch: the
 *   current hashes of the expected items (null = no such item)
 * @property {PatchIssue[]} errors
 * @property {Issue[]} warnings     only the warnings this patch adds
 * @property {number} preexisting   errors the project had before this patch
 * @property {string[]} hints       what to do next: after a profile change, the concern check
 */

/**
 * @typedef {object} PatchOptions
 * @property {boolean} [check]                   validate only; write nothing
 * @property {Date} [now]                        for `created` and new record ids
 * @property {(max: number) => number} [random]  for new record ids (tests)
 * @property {number} [lockTimeoutMs]
 */

const FOLDER_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const REF_RE = /^\$[A-Za-z0-9_-]+$/;
const RECORD_KINDS = /** @type {const} */ (['decision', 'question', 'research']);
/** The field a record's file name is made from. */
const NAME_FIELD = { decision: 'title', question: 'prompt', research: 'question' };
/** @type {Record<'node' | 'record' | 'profile' | 'yaml', Record<string, string>>} fields a patch can't change, and why */
const PROTECTED = {
  node: { id: 'a node id never changes', graph: "a node's graph is fixed by the folder it lives in" },
  record: { id: 'a record id never changes', created: 'patch stamps "created" itself' },
  profile: {},
  yaml: { id: 'the id names the file; create a new one and delete this one instead' },
};

/**
 * Project files that are plain YAML, one per id, which add to or replace the skill's own
 * (design §8.1, §9.1).
 * @type {Record<'workflow' | 'concern' | 'node-type' | 'chapter', { dir: string, schema: RecordSchema, list: 'workflows' | 'concerns' | 'nodeTypes' | 'chapters', example: string }>}
 */
const YAML_KINDS = {
  workflow: { dir: WORKFLOWS_DIR, schema: WORKFLOW, list: 'workflows', example: 'expand-node' },
  concern: { dir: CONCERNS_DIR, schema: CONCERN, list: 'concerns', example: 'e2e-tests' },
  'node-type': { dir: NODE_TYPES_DIR, schema: NODE_TYPE, list: 'nodeTypes', example: 'design-review' },
  chapter: { dir: CHAPTERS_DIR, schema: CHAPTER, list: 'chapters', example: 'users' },
};
/** @param {unknown} kind @returns {kind is keyof typeof YAML_KINDS} */
const isYamlKind = (kind) => typeof kind === 'string' && Object.hasOwn(YAML_KINDS, kind);

/** @param {ProjectIndex} index */
const yamlDocs = (index) => Object.values(YAML_KINDS).flatMap(({ list }) => index[list]);

/** @param {unknown} v @returns {v is Data} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Equal values; map key order doesn't matter. @param {unknown} a @param {unknown} b @returns {boolean} */
function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isMap(a) && isMap(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => k in b && same(a[k], b[k]));
  }
  return false;
}

/** @param {Buffer | string} content @returns {string} a short content hash, e.g. `sha1:3f2a9c01b7de` */
export function contentHash(content) {
  return `sha1:${createHash('sha1').update(content).digest('hex').slice(0, 12)}`;
}

/** @param {Date} date */
const isoSeconds = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

class OpError extends Error {
  /** @param {string} rule @param {string} message @param {string} [file] */
  constructor(rule, message, file = '') {
    super(message);
    this.rule = rule;
    this.file = file;
  }
}

/** @param {string} message */
const badOp = (message) => new OpError('bad-op', message);

/**
 * @param {PatchIssue[]} errors
 * @param {Partial<PatchResult>} [extra]
 * @returns {PatchResult}
 */
const rejected = (errors, extra = {}) => ({
  ok: false, applied: false, wrote: [], removed: [], created: {}, hashes: {}, errors, warnings: [], preexisting: 0, hints: [], ...extra,
});

/**
 * Apply a patch to a .vision-ide/ folder: validate the result, then write it.
 * @param {string} visionDir
 * @param {unknown} patch  parsed JSON
 * @param {PatchOptions} [options]
 * @returns {Promise<PatchResult>}
 */
export async function applyPatch(visionDir, patch, options = {}) {
  return locked(visionDir, options, (tree) => planPatch(visionDir, tree, patch, options));
}

/**
 * Like applyPatch, but the patch is built under the lock, from the project as it is then.
 * The server uses it for page events, whose ops depend on what the files say (design §6.2).
 * @param {string} visionDir
 * @param {(index: ProjectIndex) => { patch: unknown } | { errors: PatchIssue[] }} build
 * @param {PatchOptions} [options]
 * @returns {Promise<PatchResult>}
 */
export async function applyPatchWith(visionDir, build, options = {}) {
  return locked(visionDir, options, (tree) => {
    const built = build(buildIndex(visionDir, tree));
    if ('errors' in built) return { result: rejected(built.errors), changes: null };
    return planPatch(visionDir, tree, built.patch, options);
  });
}

/**
 * Plan under the write lock, then write unless the plan failed or `check` is set.
 * @param {string} visionDir
 * @param {PatchOptions} options
 * @param {(tree: Tree) => { result: PatchResult, changes: Changes | null }} plan
 * @returns {Promise<PatchResult>}
 */
async function locked(visionDir, options, plan) {
  try {
    return await withWriteLock(visionDir, () => {
      const { result, changes } = plan(diskTree(visionDir));
      if (!result.ok || options.check || !changes) return result;
      commit(visionDir, changes);
      return { ...result, applied: true };
    }, { timeoutMs: options.lockTimeoutMs });
  } catch (err) {
    if (err instanceof LockTimeoutError) return rejected([{ file: LOCK_FILE, rule: 'lock-timeout', message: err.message }]);
    throw err;
  }
}

/**
 * Work out what a patch would change, without writing. The caller holds the lock.
 * @param {string} visionDir
 * @param {Tree} tree
 * @param {unknown} patch
 * @param {PatchOptions} [options]
 * @returns {{ result: PatchResult, changes: Changes | null }}
 */
export function planPatch(visionDir, tree, patch, options = {}) {
  const shapeErrors = checkShape(patch);
  if (shapeErrors.length) return { result: rejected(shapeErrors), changes: null };
  const { ops, expect } = /** @type {{ ops: unknown[], expect?: Record<string, string> }} */ (patch);

  const index = buildIndex(visionDir, tree);
  const before = validateIndex(index);
  const preexisting = before.errors.length;

  if (expect) {
    const { mismatches, current } = checkExpect(index, expect);
    if (mismatches.length) return { result: rejected(mismatches, { hashes: current, preexisting }), changes: null };
  }

  // the ops change the index's data in place: keep what the profile hint compares with
  const was = { profile: index.profile ? structuredClone(index.profile.data) : null, due: dueDecisions(index, options.now) };
  const state = new PatchState(index, options);
  /** @type {PatchIssue[]} */
  const opErrors = [];
  ops.forEach((op, i) => {
    try {
      state.apply(op);
    } catch (err) {
      if (!(err instanceof OpError)) throw err;
      opErrors.push({ op: i + 1, file: err.file, rule: err.rule, message: err.message });
    }
  });
  if (opErrors.length) return { result: rejected(opErrors, { preexisting }), changes: null };

  /** @type {Overlay} */
  let overlay;
  try {
    overlay = state.materialize();
  } catch (err) {
    if (!(err instanceof UnsupportedFileError)) throw err;
    return { result: rejected([{ file: '', rule: 'unsupported-file', message: err.message }], { preexisting }), changes: null };
  }

  const afterIndex = buildIndex(visionDir, overlay);
  const after = validateIndex(afterIndex);
  /** @param {Issue} i */
  const key = (i) => `${i.file}\0${i.rule}\0${i.message}`;
  const known = new Set([...before.errors, ...before.warnings].map(key));
  const errors = after.errors.filter((i) => !known.has(key(i))).map(({ file, rule, message }) => ({ file, rule, message }));
  const warnings = after.warnings.filter((i) => !known.has(key(i)));
  if (errors.length) return { result: rejected(errors, { warnings, preexisting }), changes: null };

  const changes = overlay.changes();
  return {
    result: {
      ok: true,
      applied: false,
      wrote: [...changes.writes.keys()],
      removed: changes.deletes,
      created: Object.fromEntries(state.refs),
      hashes: hashesOf(afterIndex, changes),
      errors: [],
      warnings,
      preexisting,
      hints: [...profileHints(was, afterIndex, options.now), ...(ops.some((op) => isMap(op) && op.op === 'create' && op.kind === 'chapter') ? [...researchHint(afterIndex), ...chapterHint(afterIndex)] : [])],
    },
    changes,
  };
}

/** @param {unknown} v @returns {string} */
const shown = (v) => (v === undefined ? '(none)' : Array.isArray(v) ? `[${v.map(String).join(', ')}]` : String(v));

/**
 * The ids of the decisions whose revisit trigger has fired.
 * @param {ProjectIndex} index
 * @param {Date} [now]
 * @returns {Set<string>}
 */
function dueDecisions(index, now = new Date()) {
  const ctx = revisitContext(index, now);
  return new Set([...index.records.values()].filter((r) => r.kind === 'decision' && revisitDue(r.data, ctx).length).map((r) => r.id));
}

/**
 * After a change to the profile, the concerns are checked again (the profile-change
 * moment, design §8.3): one line naming what changed, and the decisions whose revisit
 * trigger the change fired. A profile created for the first time gets none: init runs
 * its own concern check.
 * @param {{ profile: Data | null, due: Set<string> }} before  taken before the ops ran
 * @param {ProjectIndex} after
 * @param {Date} [now]
 * @returns {string[]}
 */
function profileHints(before, after, now = new Date()) {
  const was = before.profile;
  const is = after.profile?.data;
  if (!was || !is) return [];
  const dims = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((k) => JSON.stringify(was[k]) !== JSON.stringify(is[k]));
  if (!dims.length) return [];
  const due = dueDecisions(after, now);
  const back = [...after.records.values()].filter((r) => due.has(r.id) && !before.due.has(r.id)).map((r) => {
    const about = Array.isArray(r.data.concerns) && r.data.concerns.length ? r.data.concerns.map(String).join(', ') : String(r.data.title);
    return `${about} (${String(r.data.status)} in ${r.id})`;
  });
  const changed = dims.map((k) => `${k} ${shown(was[k])} → ${shown(is[k])}`).join(', ');
  return [`the profile changed (${changed}): check the concerns again with vision-ide workflow concern-check, moment profile-change${back.length ? `. Back for another look: ${back.join(', ')}` : ''}`];
}

/** Setup questions without research only ask what the user thought of already. @param {ProjectIndex} index @returns {string[]} */
export const researchHint = (index) => (index.chapters.some((c) => c.data.status === 'open') && ![...index.records.values()].some((r) => r.kind === 'research') && ![...index.archived.keys()].some((id) => id.startsWith('r-'))
  ? ['nothing is researched yet: do the look-around step of vision-ide workflow align now, and store at least one note; the questions should raise what the user did not think of'] : []);

/** Few chapters on a map with many parts: most parts would never be asked about. @param {ProjectIndex} index @returns {string[]} */
function chapterHint(index) {
  const parts = index.roots.system.length;
  const n = index.chapters.length;
  return parts >= 5 && n < 7 ? [`only ${n} setup chapters for ${parts} main parts: add one for each part the user cares about, and one for the users, so that no part goes unasked`] : [];
}

/** @param {unknown} patch @returns {PatchIssue[]} */
function checkShape(patch) {
  /** @param {string} message @returns {PatchIssue[]} */
  const bad = (message) => [{ file: '', rule: 'bad-patch', message }];
  if (!isMap(patch)) return bad('a patch is a JSON object: {"ops": [...], "expect": {...}}');
  const extra = Object.keys(patch).filter((k) => k !== 'ops' && k !== 'expect');
  if (extra.length) return bad(`unknown key ${extra.map((k) => `"${k}"`).join(', ')}; a patch has "ops" and, optionally, "expect"`);
  if (!Array.isArray(patch.ops)) return bad('"ops" must be a list of ops');
  if (patch.expect !== undefined && (!isMap(patch.expect) || !Object.values(patch.expect).every((v) => typeof v === 'string'))) {
    return bad('"expect" maps ids to content hashes, e.g. {"backend-auth": "sha1:3f2a9c01b7de"}');
  }
  return [];
}

/**
 * @param {ProjectIndex} index
 * @param {Record<string, string>} expect
 * @returns {{ mismatches: PatchIssue[], current: Record<string, string | null> }}
 */
function checkExpect(index, expect) {
  /** @type {PatchIssue[]} */
  const mismatches = [];
  /** @type {Record<string, string | null>} */
  const current = {};
  for (const [key, want] of Object.entries(expect)) {
    const file = index.nodes.get(key)?.file ?? index.records.get(key)?.file
      ?? (key === PROFILE_FILE || yamlDocs(index).some((w) => w.file === key) ? key : null);
    const now = file && index.tree.isFile(file) ? contentHash(index.tree.readBytes(file)) : null;
    current[key] = now;
    if (now === want) continue;
    mismatches.push({
      file: file ?? '',
      rule: 'expect-mismatch',
      message: now === null ? `"${key}" does not exist` : `"${key}" has changed since you read it (expected ${want}, now ${now}); read it again`,
    });
  }
  return { mismatches, current };
}

/**
 * @param {ProjectIndex} index the index after the patch
 * @param {Changes} changes
 * @returns {Record<string, string>}
 */
function hashesOf(index, changes) {
  /** @type {Map<string, string>} */
  const keyOfFile = new Map();
  for (const n of index.nodes.values()) keyOfFile.set(n.file, n.id);
  for (const r of index.records.values()) keyOfFile.set(r.file, r.id);
  keyOfFile.set(PROFILE_FILE, PROFILE_FILE);
  for (const w of yamlDocs(index)) keyOfFile.set(w.file, w.file);
  /** @type {Record<string, string>} */
  const out = {};
  for (const [file, content] of changes.writes) {
    const key = keyOfFile.get(file);
    if (key) out[key] = contentHash(content);
  }
  return out;
}

/** @typedef {{ key: string, file: string, kind: string, schema: RecordSchema, holder: { data: Data, body: string } }} Item */

/** The project as the ops change it, plus what it takes to write the result. */
class PatchState {
  /**
   * @param {ProjectIndex} index  mutated in place
   * @param {PatchOptions} options
   */
  constructor(index, { now = new Date(), random } = {}) {
    this.index = index;
    this.tree = index.tree;
    this.now = now;
    this.random = random;
    /** @type {Map<string, string>} node id → its folder on disk before the patch */
    this.origin = new Map([...index.nodes.values()].map((n) => [n.id, n.dir]));
    /** @type {Set<string>} nodes on disk that this patch deletes */
    this.deletedNodes = new Set();
    /** @type {Set<string>} */
    this.createdNodes = new Set();
    /** @type {Map<string, string>} record id → file, for records on disk that this patch deletes */
    this.deletedRecords = new Map();
    /** @type {Set<string>} node ids, record ids, `project.md` and YAML files whose content changed */
    this.dirty = new Set();
    /** @type {Set<string>} project workflow and concern files on disk that this patch deletes */
    this.deletedYaml = new Set();
    /** @type {Map<string, { record: IndexedRecord, to: string, changed: boolean }>} records this patch archives */
    this.archivedRecords = new Map();
    /** @type {Map<string, string>} placeholder → record id */
    this.refs = new Map();
    this.takenIds = new Set([...index.records.keys(), ...index.archived.keys()]);
  }

  /** @param {unknown} raw */
  apply(raw) {
    if (!isMap(raw)) throw badOp('an op is an object such as {"op": "update", "id": "…", "set": {…}}');
    const op = this.resolve(raw);
    switch (op.op) {
      case 'create': return this.create(op);
      case 'update': return this.update(op);
      case 'move': return this.move(op);
      case 'delete': return this.delete(op);
      case 'archive': return this.archive(op);
      default: throw badOp(`unknown op ${JSON.stringify(op.op)}; use create, update, move, delete or archive`);
    }
  }

  /**
   * Replace placeholders ("$d1") with the ids created by earlier ops.
   * @param {Data} op
   * @returns {Data}
   */
  resolve(op) {
    /** @param {unknown} v @returns {unknown} */
    const sub = (v) => {
      if (typeof v === 'string' && REF_RE.test(v)) {
        const id = this.refs.get(v);
        if (!id) throw new OpError('unknown-ref', `${v} is not defined; an earlier op must create it with "ref": "${v}"`);
        return id;
      }
      if (Array.isArray(v)) return v.map(sub);
      if (isMap(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)]));
      return v;
    };
    return Object.fromEntries(Object.entries(op).map(([k, v]) => [k, k === 'ref' ? v : sub(v)]));
  }

  // ---- create -------------------------------------------------------------------------

  /** @param {Data} op */
  create(op) {
    if (op.kind === 'node') return this.createNode(op);
    if (op.kind === 'profile') return this.createProfile(op);
    if (isYamlKind(op.kind)) return this.createYaml(op, op.kind);
    const kind = RECORD_KINDS.find((k) => k === op.kind);
    if (kind) return this.createRecord(op, kind);
    throw badOp('create needs "kind": node, decision, question, research, profile, workflow, concern, node-type or chapter');
  }

  /** @param {Data} op */
  createNode(op) {
    allowKeys(op, ['kind', 'id', 'graph', 'parent', 'folder', 'set', 'body'], 'create node');
    const { id } = op;
    if (typeof id !== 'string' || !isNodeId(id)) {
      throw badOp(`create node needs "id": lowercase letters, digits and single hyphens, like "backend-auth" (got ${JSON.stringify(id)})`);
    }
    const existing = this.index.nodes.get(id);
    if (existing) throw new OpError('exists', `node "${id}" already exists (${existing.file})`, existing.file);
    const parent = op.parent === undefined || op.parent === null ? null : this.node(op.parent, 'parent');
    const graph = parent ? parent.graph : GRAPHS.find((g) => g === op.graph);
    if (!graph) throw badOp('a top-level node needs "graph": "system" or "work" (or give a "parent")');
    if (op.graph !== undefined && op.graph !== graph) throw badOp(`parent "${parent?.id}" is in the ${graph} graph, not "${op.graph}"`);

    const dir = `${parent ? parent.dir : graph}/${folderName(op.folder ?? id)}`;
    this.checkFree(dir);
    const set = fieldMap(op.set, 'set');
    protect(Object.keys(set), PROTECTED.node);
    /** @type {Data} */
    const data = { id, graph, ...dropNulls(set) };
    if (!('status' in data)) data.status = 'fog';
    /** @type {IndexedNode} */
    const node = {
      id, graph, dir, file: `${dir}/${NODE_FILE}`, parent: parent?.id ?? null, children: [], depth: parent ? parent.depth + 1 : 0, data, body: bodyText(op.body),
    };
    this.index.nodes.set(id, node);
    this.attach(node);
    this.createdNodes.add(id);
  }

  /** @param {Data} op @param {RecordKind} kind */
  createRecord(op, kind) {
    allowKeys(op, ['kind', 'ref', 'set', 'body'], `create ${kind}`);
    const { ref } = op;
    if (ref !== undefined) {
      if (typeof ref !== 'string' || !REF_RE.test(ref)) throw badOp('"ref" names a placeholder, like "$d1"');
      if (this.refs.has(ref)) throw badOp(`${ref} is already used in this patch`);
    }
    const set = fieldMap(op.set, 'set');
    protect(Object.keys(set), PROTECTED.record);
    const id = newRecordId(kind, { now: this.now, taken: this.takenIds, random: this.random });
    this.takenIds.add(id);
    /** @type {Data} */
    const data = { id, created: isoSeconds(this.now), ...dropNulls(set) };
    if (kind === 'question') {
      data.status ??= 'open';
      data.template ??= 'text-options';
    }
    const name = data[NAME_FIELD[kind]];
    const file = `${RECORD_DIRS[kind]}/${recordFileName(id, typeof name === 'string' ? name : '')}`;
    this.index.records.set(id, { id, kind, file, data, body: bodyText(op.body) });
    this.dirty.add(id);
    if (typeof ref === 'string') this.refs.set(ref, id);
  }

  /** @param {Data} op */
  createProfile(op) {
    allowKeys(op, ['kind', 'set', 'body'], 'create profile');
    if (this.index.profile) {
      throw new OpError('exists', `${PROFILE_FILE} already exists; change it with {"op": "update", "kind": "profile", …}`, PROFILE_FILE);
    }
    this.index.profile = { file: PROFILE_FILE, data: dropNulls(fieldMap(op.set, 'set')), body: bodyText(op.body) };
    this.dirty.add(PROFILE_FILE);
  }

  /**
   * A project workflow or concern (design §8.1, §9.1): a new one, or one that replaces the
   * skill's own with the same id.
   * @param {Data} op
   * @param {keyof typeof YAML_KINDS} kind
   */
  createYaml(op, kind) {
    const { dir, list, example } = YAML_KINDS[kind];
    allowKeys(op, ['kind', 'set'], `create ${kind}`);
    const set = dropNulls(fieldMap(op.set, 'set'));
    if (typeof set.id !== 'string' || !isNodeId(set.id)) {
      throw badOp(`create ${kind} needs set.id: lowercase letters, digits and single hyphens, like "${example}" (got ${JSON.stringify(set.id)})`);
    }
    const file = `${dir}/${set.id}.yaml`;
    if (this.index[list].some((w) => w.file === file || w.data.id === set.id)) {
      throw new OpError('exists', `the project already has ${kind} "${set.id}"; change it with an update op (kind: ${kind}, id: ${set.id})`, file);
    }
    this.index[list].push({ file, data: set, body: '' });
    this.deletedYaml.delete(file);
    this.dirty.add(file);
  }

  /**
   * @param {keyof typeof YAML_KINDS} kind @param {unknown} id
   * @returns {import('./index.js').IndexedDoc}
   */
  yamlDoc(kind, id) {
    const { dir, list } = YAML_KINDS[kind];
    if (typeof id !== 'string') throw badOp(`a ${kind} op needs "id": the ${kind} id`);
    const doc = this.index[list].find((w) => w.data.id === id);
    if (!doc) {
      throw new OpError('not-found', `the project has no ${kind} "${id}" in ${dir}/ (to change one the skill ships, create a project ${kind} with the same id)`);
    }
    return doc;
  }

  // ---- update -------------------------------------------------------------------------

  /** @param {Data} op */
  update(op) {
    allowKeys(op, ['id', 'kind', 'set', 'unset', 'add', 'remove', 'body'], 'update');
    const { item, schema, key, locked } = this.target(op);
    const set = fieldMap(op.set, 'set');
    const unset = nameList(op.unset);
    const add = listMap(op.add, 'add');
    const remove = listMap(op.remove, 'remove');

    /** @type {Map<string, string>} */
    const seen = new Map();
    for (const [part, fields] of /** @type {[string, string[]][]} */ ([['set', Object.keys(set)], ['unset', unset], ['add', Object.keys(add)], ['remove', Object.keys(remove)]])) {
      protect(fields, locked);
      for (const f of fields) {
        if (seen.has(f)) throw badOp(`"${f}" is in both "${seen.get(f)}" and "${part}"; use one`);
        seen.set(f, part);
      }
    }

    const data = structuredClone(item.data);
    for (const [f, v] of Object.entries(set)) {
      if (v === null) delete data[f];
      else data[f] = v;
    }
    for (const f of unset) delete data[f];
    for (const [f, values] of Object.entries(add)) {
      const list = listField(data, schema, f);
      for (const v of values) if (!list.some((x) => same(x, v))) list.push(v);
      data[f] = list;
    }
    for (const [f, values] of Object.entries(remove)) {
      const list = listField(data, schema, f);
      for (const v of values) {
        const i = list.findIndex((x) => same(x, v));
        if (i < 0) throw new OpError('not-in-list', `"${f}" has no ${JSON.stringify(v)}`, item.file);
        list.splice(i, 1);
      }
      data[f] = list;
    }
    if (op.body !== undefined && schema.container === 'yaml') throw badOp(`a ${schema.kind} is a plain YAML file and has no "body"`);
    item.data = data;
    if (op.body !== undefined) item.body = bodyText(op.body);
    this.dirty.add(key);
  }

  /**
   * @param {Data} op
   * @returns {{ item: { data: Data, body: string, file: string }, schema: RecordSchema, key: string, locked: Record<string, string> }}
   */
  target(op) {
    if (op.kind === 'profile') {
      if (op.id !== undefined) throw badOp('an update of the profile takes "kind": "profile" and no "id"');
      const profile = this.index.profile;
      if (!profile) throw new OpError('not-found', `there is no ${PROFILE_FILE} yet; create it with {"op": "create", "kind": "profile", …}`);
      return { item: profile, schema: PROFILE, key: PROFILE_FILE, locked: PROTECTED.profile };
    }
    if (isYamlKind(op.kind)) {
      const doc = this.yamlDoc(op.kind, op.id);
      return { item: doc, schema: YAML_KINDS[op.kind].schema, key: doc.file, locked: PROTECTED.yaml };
    }
    if (op.kind !== undefined) throw badOp('update finds nodes and records by "id"; "kind" is only for "profile", "workflow", "concern", "node-type" and "chapter"');
    if (typeof op.id !== 'string') throw badOp('update needs "id" (or "kind": "profile")');
    const node = this.index.nodes.get(op.id);
    if (node) return { item: node, schema: NODE, key: node.id, locked: PROTECTED.node };
    const record = this.index.records.get(op.id);
    if (record) return { item: record, schema: SCHEMAS[record.kind], key: record.id, locked: PROTECTED.record };
    const other = Object.entries(YAML_KINDS).find(([, k]) => this.index[k.list].some((d) => d.data?.id === op.id))?.[0];
    throw new OpError('not-found', `there is no node or record "${op.id}"${other ? `; it is a ${other}: add "kind": "${other}"` : ''}`);
  }

  // ---- move ---------------------------------------------------------------------------

  /** @param {Data} op */
  move(op) {
    allowKeys(op, ['id', 'parent', 'folder'], 'move');
    if (typeof op.id === 'string' && this.index.records.has(op.id)) throw badOp('only nodes move; records stay in their folders');
    const node = this.node(op.id, 'id');
    if (!('parent' in op)) throw badOp('move needs "parent": a node id, or null for the top level');
    const parent = op.parent === null ? null : this.node(op.parent, 'parent');
    if (parent && parent.graph !== node.graph) {
      throw new OpError('bad-move', `"${node.id}" is in the ${node.graph} graph and "${parent.id}" in the ${parent.graph} graph; a node stays in its graph`, node.file);
    }
    if (parent && (parent.id === node.id || descendants(this.index, node.id).includes(parent.id))) {
      throw new OpError('bad-move', `can't move "${node.id}" into itself ("${parent.id}" is ${parent.id === node.id ? 'the node' : 'inside it'})`, node.file);
    }
    const dir = `${parent ? parent.dir : node.graph}/${folderName(op.folder ?? lastSegment(node.dir))}`;
    if (dir === node.dir) return;
    this.checkFree(dir);

    this.detach(node);
    const oldDir = node.dir;
    const shift = (parent ? parent.depth + 1 : 0) - node.depth;
    for (const id of [node.id, ...descendants(this.index, node.id)]) {
      const n = this.index.nodes.get(id);
      if (!n) continue;
      n.dir = dir + n.dir.slice(oldDir.length);
      n.file = `${n.dir}/${NODE_FILE}`;
      n.depth += shift;
    }
    node.parent = parent?.id ?? null;
    this.attach(node);
  }

  // ---- delete -------------------------------------------------------------------------

  /** @param {Data} op */
  delete(op) {
    if (isYamlKind(op.kind)) {
      allowKeys(op, ['kind', 'id'], `delete ${op.kind}`);
      const doc = this.yamlDoc(op.kind, op.id);
      const list = this.index[YAML_KINDS[op.kind].list];
      list.splice(list.indexOf(doc), 1);
      if (this.tree.isFile(doc.file)) this.deletedYaml.add(doc.file);
      this.dirty.delete(doc.file);
      return;
    }
    allowKeys(op, ['id', 'cascade'], 'delete');
    if (typeof op.id !== 'string') throw badOp('delete needs "id"');
    if (op.cascade !== undefined && typeof op.cascade !== 'boolean') throw badOp('"cascade" is true or false');
    const cascade = op.cascade === true;
    const node = this.index.nodes.get(op.id);
    const record = node ? undefined : this.index.records.get(op.id);
    if (!node && !record) throw new OpError('not-found', `there is no node or record "${op.id}"`);
    const file = node?.file ?? record?.file ?? '';

    const gone = new Set(node ? [node.id, ...descendants(this.index, node.id)] : [op.id]);
    if (node && gone.size > 1 && !cascade) {
      throw new OpError('has-children', `"${node.id}" has ${gone.size - 1} node(s) inside it; delete those first, or add "cascade": true to delete them too`, file);
    }
    const referrers = this.items()
      .filter((item) => !gone.has(item.key))
      .flatMap((item) => findRefs(item.holder.data, item.schema).filter((r) => gone.has(r.id)).map((r) => ({ item, path: r.path })));
    if (referrers.length && !cascade) {
      const list = referrers.slice(0, 5).map((r) => `${r.item.file} (${r.path})`).join(', ');
      const more = referrers.length > 5 ? ` and ${referrers.length - 5} more` : '';
      throw new OpError('referenced', `"${op.id}" is still referenced by ${list}${more}; remove those references, or add "cascade": true to remove them with it`, file);
    }
    for (const item of new Set(referrers.map((r) => r.item))) {
      const { data } = item.holder;
      // An open question about a node that no longer exists can't be answered any more.
      if (node && item.kind === 'question' && typeof data.node === 'string' && gone.has(data.node) && data.status === 'open') data.status = 'withdrawn';
      removeRefs(data, item.schema, (id) => gone.has(id));
      this.dirty.add(item.key);
    }

    if (node) {
      this.detach(node);
      for (const id of gone) {
        this.index.nodes.delete(id);
        if (this.origin.has(id)) this.deletedNodes.add(id);
        this.createdNodes.delete(id);
        this.dirty.delete(id);
      }
    } else if (record) {
      this.index.records.delete(record.id);
      if (this.tree.isFile(record.file)) this.deletedRecords.set(record.id, record.file);
      this.dirty.delete(record.id);
    }
  }

  // ---- archive ------------------------------------------------------------------------

  /**
   * Move a finished question or a research note to archive/. References to it stay
   * valid: the index keeps archived ids (design §5.5).
   * @param {Data} op
   */
  archive(op) {
    allowKeys(op, ['id'], 'archive');
    if (typeof op.id !== 'string') throw badOp('archive needs "id"');
    if (this.index.nodes.has(op.id)) throw new OpError('not-archivable', `"${op.id}" is a node; nodes stay (set their status to done or dropped)`);
    const record = this.index.records.get(op.id);
    if (!record) throw new OpError('not-found', `there is no record "${op.id}"${this.index.archived.has(op.id) ? ' (it is already archived)' : ''}`);
    if (record.kind === 'decision') throw new OpError('not-archivable', `"${record.id}" is a decision; decisions are durable (supersede it instead)`, record.file);
    if (record.kind === 'question' && record.data.status === 'open') {
      throw new OpError('not-archivable', `"${record.id}" is still open; answer or withdraw it first`, record.file);
    }
    const to = `${ARCHIVE_DIR}/${record.file}`;
    if (this.tree.isFile(to)) throw new OpError('exists', `${to} already exists`, to);
    this.archivedRecords.set(record.id, { record, to, changed: this.dirty.has(record.id) || !this.tree.isFile(record.file) });
    this.index.records.delete(record.id);
    this.index.archived.set(record.id, to);
    this.dirty.delete(record.id);
  }

  // ---- helpers ------------------------------------------------------------------------

  /** @returns {Item[]} every node and record */
  items() {
    return [
      ...[...this.index.nodes.values()].map((n) => ({ key: n.id, file: n.file, kind: 'node', schema: NODE, holder: n })),
      ...[...this.index.records.values()].map((r) => ({ key: r.id, file: r.file, kind: r.kind, schema: SCHEMAS[r.kind], holder: r })),
      ...this.index.chapters.map((c) => ({ key: c.file, file: c.file, kind: 'chapter', schema: CHAPTER, holder: c })),
    ];
  }

  /** @param {unknown} id @param {string} what @returns {IndexedNode} */
  node(id, what) {
    if (typeof id !== 'string') throw badOp(`"${what}" must be a node id`);
    const node = this.index.nodes.get(id);
    if (!node) throw new OpError('not-found', `there is no node "${id}"`);
    return node;
  }

  /**
   * A folder is free when no node uses it and nothing is on disk there, except what this
   * patch moves or deletes away.
   * @param {string} dir
   */
  checkFree(dir) {
    for (const n of this.index.nodes.values()) {
      if (isWithin(n.dir, dir)) throw new OpError('folder-taken', `${dir}/ is already used by node "${n.id}"; choose another "folder"`, n.file);
    }
    if (!this.tree.isDir(dir) && !this.tree.isFile(dir)) return;
    for (const [id, origin] of this.origin) {
      const now = this.index.nodes.get(id);
      const left = this.deletedNodes.has(id) || !now || now.dir !== origin;
      if (left && isWithin(dir, origin)) return;
    }
    throw new OpError('folder-taken', `${dir} already exists on disk; choose another "folder"`, dir);
  }

  /** @param {IndexedNode} node */
  attach(node) {
    const list = node.parent === null ? this.index.roots[node.graph] : this.index.nodes.get(node.parent)?.children;
    if (!list) return;
    list.push(node.id);
    /** @param {string} id */
    const folder = (id) => lastSegment(this.index.nodes.get(id)?.dir ?? '');
    list.sort((a, b) => (folder(a) < folder(b) ? -1 : folder(a) > folder(b) ? 1 : 0));
  }

  /** @param {IndexedNode} node */
  detach(node) {
    const list = node.parent === null ? this.index.roots[node.graph] : this.index.nodes.get(node.parent)?.children;
    const i = list ? list.indexOf(node.id) : -1;
    if (list && i >= 0) list.splice(i, 1);
  }

  /**
   * The files the patch produces, as an overlay on the disk. A moved node takes all its
   * own files along, byte for byte (other files in its folder too, hidden ones included);
   * only nodes and records the patch changed are re-serialized.
   * @returns {Overlay}
   */
  materialize() {
    const { index, tree } = this;
    const overlay = new Overlay(tree);
    const baseDirs = [...this.origin.values()];
    /** @type {[string, string][]} */
    const moves = [];
    for (const [id, origin] of this.origin) {
      const now = this.deletedNodes.has(id) ? undefined : index.nodes.get(id);
      if (now && now.dir === origin) continue;
      const nested = baseDirs.filter((d) => d !== origin && isWithin(d, origin));
      const own = tree.allFiles(origin).filter((f) => !nested.some((d) => isWithin(f, d)));
      for (const f of own) overlay.delete(f);
      overlay.prune(origin);
      if (now) for (const f of own) moves.push([now.dir + f.slice(origin.length), f]);
    }
    // Writes after all deletes, so a write wins where a moved node lands on a freed path.
    for (const [to, from] of moves) overlay.write(to, tree.readBytes(from));
    for (const n of index.nodes.values()) {
      if (this.createdNodes.has(n.id) || this.dirty.has(n.id)) overlay.write(n.file, serializeFrontmatterDoc(n.data, n.body, NODE));
    }
    for (const file of this.deletedRecords.values()) overlay.delete(file);
    for (const { record, to, changed } of this.archivedRecords.values()) {
      if (this.tree.isFile(record.file)) overlay.delete(record.file);
      overlay.write(to, changed ? serializeFrontmatterDoc(record.data, record.body, SCHEMAS[record.kind]) : this.tree.readBytes(record.file));
    }
    for (const r of index.records.values()) {
      if (this.dirty.has(r.id)) overlay.write(r.file, serializeFrontmatterDoc(r.data, r.body, SCHEMAS[r.kind]));
    }
    if (index.profile && this.dirty.has(PROFILE_FILE)) {
      overlay.write(PROFILE_FILE, serializeFrontmatterDoc(index.profile.data, index.profile.body, PROFILE));
    }
    for (const file of this.deletedYaml) overlay.delete(file);
    for (const { list, schema } of Object.values(YAML_KINDS)) {
      for (const doc of index[list]) if (this.dirty.has(doc.file)) overlay.write(doc.file, serializeYamlFile(doc.data, schema));
    }
    return overlay;
  }
}

// ---- op parts ---------------------------------------------------------------------------

/** @param {Data} op @param {string[]} allowed (besides "op") @param {string} what */
function allowKeys(op, allowed, what) {
  const extra = Object.keys(op).filter((k) => k !== 'op' && !allowed.includes(k));
  if (extra.length) throw badOp(`${what} does not take ${extra.map((k) => `"${k}"`).join(', ')}; it takes ${allowed.map((k) => `"${k}"`).join(', ')}`);
}

/** @param {string[]} fields @param {Record<string, string>} locked */
function protect(fields, locked) {
  for (const f of fields) if (Object.hasOwn(locked, f)) throw badOp(`"${f}" can't be changed: ${locked[f]}`);
}

/** @param {unknown} v @param {string} what @returns {Data} */
function fieldMap(v, what) {
  if (v === undefined) return {};
  if (!isMap(v)) throw badOp(`"${what}" must be an object of field: value`);
  return v;
}

/** @param {unknown} v @param {string} what @returns {Record<string, unknown[]>} */
function listMap(v, what) {
  const map = fieldMap(v, what);
  if (!Object.values(map).every(Array.isArray)) throw badOp(`"${what}" maps each field to a list of values, like {"tags": ["security"]}`);
  return /** @type {Record<string, unknown[]>} */ (map);
}

/** @param {unknown} v @returns {string[]} */
function nameList(v) {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw badOp('"unset" is a list of field names');
  return v;
}

/** @param {Data} data @returns {Data} */
const dropNulls = (data) => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null));

/** @param {unknown} v @returns {string} */
function bodyText(v) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw badOp('"body" is markdown text');
  return v;
}

/** @param {unknown} name @returns {string} */
function folderName(name) {
  if (typeof name !== 'string' || !FOLDER_RE.test(name)) {
    throw badOp(`"folder" ${JSON.stringify(name)}: use lowercase letters, digits and hyphens (at most 48)`);
  }
  return name;
}

/** @param {Data} data @param {RecordSchema} schema @param {string} field @returns {unknown[]} */
function listField(data, schema, field) {
  const spec = schema.fields[field];
  if (spec && spec.type !== 'list') throw badOp(`"${field}" is not a list; use "set"`);
  const v = data[field];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw badOp(`"${field}" is not a list in the file; use "set"`);
  return v;
}

/** @param {string} path */
const lastSegment = (path) => path.slice(path.lastIndexOf('/') + 1);

// ---- output -----------------------------------------------------------------------------

/**
 * Compact text for people and agents.
 * @param {PatchResult} result
 * @returns {string}
 */
export function formatPatchResult(result) {
  const lines = result.errors.map((e) => `error ${e.op ? `op ${e.op}` : e.file || '-'} [${e.rule}] ${e.message}`);
  if (result.ok) {
    for (const [ref, id] of Object.entries(result.created)) lines.push(`created ${ref} = ${id}`);
    for (const f of result.wrote) lines.push(`wrote   ${f}`);
    for (const f of result.removed) lines.push(`removed ${f}`);
  }
  for (const w of result.warnings) lines.push(`warn  ${w.file} [${w.rule}] ${w.message}`);
  if (result.applied) for (const h of result.hints ?? []) lines.push(`hint  ${h}`);
  if (result.preexisting) {
    lines.push(`note: the project already had ${plural(result.preexisting, 'error')} before this patch; they don't block patches (run validate)`);
  }
  const files = plural(result.wrote.length + result.removed.length, 'file');
  if (!result.ok) lines.push(`patch: rejected, nothing written (${plural(result.errors.length, 'error')})`);
  else if (result.applied) lines.push(`patch: ok (${files} changed)`);
  else lines.push(`patch --check: ok, nothing written (${files} would change)`);
  return `${lines.join('\n')}\n`;
}

/** @param {number} n @param {string} word */
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
