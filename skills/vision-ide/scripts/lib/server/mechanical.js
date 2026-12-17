// @ts-check
/**
 * What the server does with page events before it logs them (design §6.2; G24).
 *
 * Answers and mechanical edits (node-create, node-move, node-rename, node-edit,
 * accept-suggestion, decline-suggestion) from one send become one patch. It is built
 * under the write lock from the files as they are then, and applied through the same
 * validated path as `vision-ide patch`. If any event is invalid, or the patch would add
 * an error to the project, nothing is written and nothing is logged: the page gets the
 * error instead.
 *
 * Each event gets an `effect`: a `result` (the id of the decision or node it created)
 * and, for events that don't wake the agent, a one-line `summary`, which `pending` shows
 * at the agent's next wake-up. Thumbs are appended to signals.jsonl (design §4.7).
 *
 * `approve-command` adds a command a concern runs to runtime/approvals.json (G21). Only
 * the server's page route passes `page: true`; from anywhere else (`vi answer` uses this
 * module too) the event is refused, so no CLI command can approve.
 */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { concernCommands, writeApprovals } from '../approvals.js';
import { defaultRevisit, loadConcerns } from '../concerns.js';
import { buildIndex } from '../index.js';
import { isNodeId, slugify } from '../ids.js';
import { applyPatchWith } from '../patch.js';
import { describeRevisit } from '../revisit.js';

/** @typedef {import('./events.js').EventInput} EventInput */
/** @typedef {import('../index.js').ProjectIndex} ProjectIndex */
/** @typedef {Record<string, unknown>} Data */
/** @typedef {{ event?: number, rule: string, message: string, file?: string }} EventIssue  `event` counts from 1 */
/** @typedef {{ result?: Record<string, string>, summary?: string }} Effect */
/**
 * @typedef {{ ok: true, changed: boolean, effects: Effect[] }
 *   | { ok: false, status: number, error: string, errors: EventIssue[] }} ApplyResult
 */
/** @typedef {{ ops: Data[], expect?: Record<string, string>, result?: Record<string, string>, summary?: string }} Built */
/** @typedef {{ at: string, ids: Set<string>, answered: Set<string> }} Context */

export const SIGNALS_FILE = 'signals.jsonl';

/** The event types that change files through patch. */
export const PATCH_TYPES = new Set(['answer', 'accept-suggestion', 'decline-suggestion', 'node-create', 'node-move', 'node-rename', 'node-edit']);

class EventError extends Error {
  /** @param {string} rule @param {string} message */
  constructor(rule, message) {
    super(message);
    this.rule = rule;
  }
}
/** @param {string} message */
const bad = (message) => new EventError('bad-event', message);

/** @param {unknown} v @returns {v is Data} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {string} s @param {number} max */
const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
/** @param {string} s */
const firstLine = (s) => s.split('\n').find((l) => l.trim())?.trim() ?? '';

/**
 * Apply what a send of page events changes, before the events are logged.
 * @param {string} visionDir
 * @param {EventInput[]} events  already shape-checked (checkEvents)
 * @param {{ now?: Date, lockTimeoutMs?: number, random?: (max: number) => number, page?: boolean }} [options]
 *   `page`: the events come from the page (the only place commands are approved)
 * @returns {Promise<ApplyResult>}
 */
export async function applyEvents(visionDir, events, { now = new Date(), lockTimeoutMs, random, page = false } = {}) {
  /** @type {Effect[]} */
  const effects = events.map(() => ({}));
  /** @type {Data[]} */
  const signals = [];
  /** @type {EventIssue[]} */
  const errors = [];
  events.forEach((e, i) => {
    if (e.type !== 'thumb') return;
    try {
      const { signal, summary } = thumb(e, now);
      signals.push(signal);
      effects[i].summary = summary;
    } catch (err) {
      if (!(err instanceof EventError)) throw err;
      errors.push({ event: i + 1, rule: err.rule, message: err.message });
    }
  });
  /** @type {import('../approvals.js').ConcernCommand[]} */
  const approvals = [];
  if (events.some((e) => e.type === 'approve-command')) {
    const commands = page ? concernCommands(buildIndex(visionDir)) : [];
    events.forEach((e, i) => {
      if (e.type !== 'approve-command') return;
      try {
        const command = approval(e, commands, page);
        approvals.push(command);
        effects[i] = { result: { hash: command.hash }, summary: `approved the command ${JSON.stringify(clip(command.cmd, 80))} (${command.concern})` };
      } catch (err) {
        if (!(err instanceof EventError)) throw err;
        errors.push({ event: i + 1, rule: err.rule, message: err.message });
      }
    });
  }
  if (errors.length) return failed(events, errors);

  let changed = false;
  if (events.some((e) => PATCH_TYPES.has(e.type))) {
    /** @type {ReturnType<typeof planEvents> | undefined} */
    let planned;
    const result = await applyPatchWith(visionDir, (index) => {
      planned = planEvents(index, events, now);
      if (planned.errors.length) return { errors: [] };
      return { patch: { ops: planned.ops, ...(Object.keys(planned.expect).length ? { expect: planned.expect } : {}) } };
    }, { now, lockTimeoutMs, random });
    if (planned?.errors.length) return failed(events, planned.errors);
    if (!result.ok || !planned) {
      const opEvent = planned?.opEvent ?? [];
      return failed(events, result.errors.map((issue) => ({
        ...(issue.op !== undefined && opEvent[issue.op - 1] !== undefined ? { event: opEvent[issue.op - 1] + 1 } : {}),
        rule: issue.rule,
        message: issue.message,
        ...(issue.file ? { file: issue.file } : {}),
      })));
    }
    changed = result.wrote.length + result.removed.length > 0;
    /** @param {string} s */
    const fill = (s) => s.replace(/\$e\d+\b/g, (ref) => result.created[ref] ?? ref);
    planned.effects.forEach((effect, i) => {
      if (effect.summary) effects[i].summary = fill(effect.summary);
      if (effect.result) effects[i].result = Object.fromEntries(Object.entries(effect.result).map(([k, v]) => [k, fill(v)]));
    });
  }
  if (signals.length) appendFileSync(join(visionDir, SIGNALS_FILE), signals.map((s) => `${JSON.stringify(s)}\n`).join(''));
  if (approvals.length) {
    writeApprovals(visionDir, approvals, now);
    changed = true; // the page's list of commands to approve changes
  }
  return { ok: true, changed, effects };
}

/**
 * Which command an `approve-command` event approves: `payload.hash` must name a command a
 * concern in effect runs now, so the user approves exactly the text the page showed.
 * @param {EventInput} e
 * @param {import('../approvals.js').ConcernCommand[]} commands
 * @param {boolean} page
 */
function approval(e, commands, page) {
  if (!page) throw bad('commands are approved on the page only (design §11)');
  const p = payload(e, ['hash']);
  if (typeof p.hash !== 'string' || !/^[0-9a-f]{64}$/.test(p.hash)) throw bad('payload.hash is the sha256 of the command, as /api/state lists it');
  const command = commands.find((c) => c.hash === p.hash);
  if (!command) throw bad('no concern runs this command now (its file may have changed since the page loaded); reload and look again');
  return command;
}

/**
 * @param {EventInput[]} events @param {EventIssue[]} errors
 * @returns {ApplyResult}
 */
function failed(events, errors) {
  const rules = new Set(errors.map((e) => e.rule));
  const status = rules.has('lock-timeout') ? 503 : rules.has('expect-mismatch') ? 409 : 400;
  const first = errors[0];
  // An op error names its event; a validation error (the result would break a rule) its file.
  const where = first.event ? `event ${first.event} (${events[first.event - 1].type}): ` : first.file ? `${first.file}: ` : '';
  const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : '';
  return { ok: false, status, error: `${where}${first.message}${more}; nothing was changed`, errors };
}

/**
 * The patch for the events of one send. Placeholders `$e<n>` name what event n creates.
 * @param {ProjectIndex} index
 * @param {EventInput[]} events
 * @param {Date} now
 */
export function planEvents(index, events, now) {
  /** @type {Context} */
  const ctx = { at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), ids: new Set(), answered: new Set() };
  /** @type {Data[]} */
  const ops = [];
  /** @type {number[]} op index → event index */
  const opEvent = [];
  /** @type {Record<string, string>} */
  const expect = {};
  /** @type {Effect[]} */
  const effects = events.map(() => ({}));
  /** @type {EventIssue[]} */
  const errors = [];
  events.forEach((e, i) => {
    const build = BUILDERS[e.type];
    if (!build) return;
    try {
      const built = build(index, e, `$e${i + 1}`, ctx);
      for (const op of built.ops) {
        ops.push(op);
        opEvent.push(i);
      }
      for (const [id, hash] of Object.entries(built.expect ?? {})) expect[id] ??= hash;
      effects[i] = { ...(built.result ? { result: built.result } : {}), ...(built.summary ? { summary: built.summary } : {}) };
    } catch (err) {
      if (!(err instanceof EventError)) throw err;
      errors.push({ event: i + 1, rule: err.rule, message: err.message });
    }
  });
  return { ops, opEvent, expect, effects, errors };
}

// ---- payloads -------------------------------------------------------------------------

/**
 * @param {EventInput} e @param {string[]} keys the keys this type takes
 * @returns {Data}
 */
function payload(e, keys) {
  const p = e.payload ?? {};
  const extra = Object.keys(p).filter((k) => !keys.includes(k));
  if (extra.length) throw bad(`unknown payload key ${extra.map((k) => `"${k}"`).join(', ')}; ${e.type} takes ${keys.map((k) => `"${k}"`).join(', ')}`);
  return p;
}

/** @param {EventInput} e @returns {string} */
function nodeOf(e) {
  if (typeof e.node !== 'string') throw bad(`${e.type} needs "node": the id of the node`);
  return e.node;
}

/** @param {Data} p @param {string} id @returns {Record<string, string> | undefined} */
function expectOf(p, id) {
  if (p.expect === undefined) return undefined;
  if (typeof p.expect !== 'string') throw bad('payload.expect is the content hash the page read, e.g. "sha1:3f2a9c01b7de"');
  return { [id]: p.expect };
}

/** @param {Data} p @param {string} key @returns {string} */
function text(p, key) {
  const v = p[key];
  if (typeof v !== 'string' || !v.trim()) throw bad(`payload.${key} must be non-empty text`);
  return v.trim();
}

// ---- builders -------------------------------------------------------------------------

/** @type {Record<string, (index: ProjectIndex, e: EventInput, ref: string, ctx: Context) => Built>} */
const BUILDERS = {
  answer: (index, e, ref, ctx) => answer(index, e, ref, ctx, undefined),
  'accept-suggestion': (index, e, ref, ctx) => answer(index, e, ref, ctx, 'accept'),
  'decline-suggestion': (index, e, ref, ctx) => answer(index, e, ref, ctx, 'decline'),

  'node-create': (index, e, ref, ctx) => {
    const p = payload(e, ['title', 'parent', 'graph', 'id']);
    const title = text(p, 'title');
    const underParent = p.parent !== undefined && p.parent !== null;
    if (underParent === (p.graph !== undefined)) throw bad('node-create needs payload.parent (a node id), or payload.graph ("system" or "work") for a top-level node');
    if (underParent && typeof p.parent !== 'string') throw bad('payload.parent must be a node id');
    if (!underParent && p.graph !== 'system' && p.graph !== 'work') throw bad('payload.graph is "system" or "work"');
    const parent = underParent ? index.nodes.get(String(p.parent)) : undefined;
    const base = underParent ? parent?.dir : String(p.graph);
    /** @type {string} */
    let id;
    if (p.id !== undefined) {
      if (!isNodeId(p.id)) throw bad(`payload.id ${JSON.stringify(p.id)} is not a node id (2–48 characters: a-z, 0-9 and single hyphens)`);
      id = /** @type {string} */ (p.id);
    } else {
      id = freeNodeId(index, ctx, title, base);
    }
    ctx.ids.add(id);
    const where = underParent ? `under ${p.parent}` : `at the top of the ${p.graph} graph`;
    return {
      ops: [{ op: 'create', kind: 'node', id, ...(underParent ? { parent: p.parent } : { graph: p.graph }), set: { title, status: 'fog' } }],
      result: { node: id },
      summary: `created ${id} ("${clip(title, 60)}") ${where}`,
    };
  },

  'node-move': (_index, e) => {
    const id = nodeOf(e);
    const p = payload(e, ['parent', 'expect']);
    if (!('parent' in p) || (p.parent !== null && typeof p.parent !== 'string')) throw bad('node-move needs payload.parent: a node id, or null for the top level');
    return {
      ops: [{ op: 'move', id, parent: p.parent }],
      expect: expectOf(p, id),
      summary: p.parent === null ? `moved ${id} to the top level` : `moved ${id} under ${p.parent}`,
    };
  },

  'node-rename': (_index, e) => {
    const id = nodeOf(e);
    const p = payload(e, ['title', 'expect']);
    const title = text(p, 'title');
    return { ops: [{ op: 'update', id, set: { title } }], expect: expectOf(p, id), summary: `renamed ${id} to "${clip(title, 60)}"` };
  },

  'node-edit': (_index, e) => {
    const id = nodeOf(e);
    const p = payload(e, ['summary', 'body', 'expect']);
    if (p.summary === undefined && p.body === undefined) throw bad('node-edit needs payload.summary or payload.body');
    if (p.summary !== undefined && p.summary !== null && typeof p.summary !== 'string') throw bad('payload.summary must be text (empty or null removes it)');
    if (p.body !== undefined && typeof p.body !== 'string') throw bad('payload.body must be text');
    const summary = typeof p.summary === 'string' && p.summary.trim() ? p.summary.trim() : null;
    const parts = [...(p.summary !== undefined ? ['summary'] : []), ...(p.body !== undefined ? ['body'] : [])];
    return {
      ops: [{ op: 'update', id, ...(p.summary !== undefined ? { set: { summary } } : {}), ...(p.body !== undefined ? { body: p.body } : {}) }],
      expect: expectOf(p, id),
      summary: `edited the ${parts.join(' and ')} of ${id}`,
    };
  },
};

/**
 * An answer, or a suggestion accepted or declined: the question is answered, a decision
 * records it, and the node links the decision. Answering again supersedes the earlier
 * decision, and so does a new verdict on the same concern (design §8.3).
 *
 * `payload.revisit` sets the decision's revisit trigger (null: none). A declined
 * suggestion without one gets its concern's default (G28): it comes back when the profile
 * reaches the level where the concern gets more severe.
 * @param {ProjectIndex} index @param {EventInput} e @param {string} ref @param {Context} ctx
 * @param {'accept' | 'decline' | undefined} verdict  set for accept-/decline-suggestion
 * @returns {Built}
 */
function answer(index, e, ref, ctx, verdict) {
  const p = payload(e, verdict ? ['question', 'note', 'revisit'] : ['question', 'option', 'note', 'revisit']);
  if (p.revisit !== undefined && p.revisit !== null && !isMap(p.revisit)) {
    throw bad('payload.revisit is a map with profile, date and/or node_done, or null for no trigger');
  }
  if (typeof p.question !== 'string') throw bad(`${e.type} needs payload.question: the question id`);
  const q = index.records.get(p.question);
  if (!q || q.kind !== 'question') throw new EventError('not-found', `there is no question "${p.question}"`);
  if (ctx.answered.has(q.id)) throw bad(`question ${q.id} is answered twice in one send`);
  ctx.answered.add(q.id);
  const d = q.data;
  if (d.status === 'withdrawn') throw new EventError('not-open', `question ${q.id} was withdrawn; it can't be answered`);
  if (p.note !== undefined && typeof p.note !== 'string') throw bad('payload.note must be text');
  const note = typeof p.note === 'string' && p.note.trim() ? p.note.trim() : undefined;
  const concern = typeof d.source === 'string' && d.source.startsWith('concern:') ? d.source.slice('concern:'.length) : null;
  if (verdict && !concern) throw bad(`question ${q.id} is not a suggestion (its source is not concern:<id>); send an answer instead`);

  const key = verdict ?? p.option;
  if (key !== undefined && typeof key !== 'string') throw bad('payload.option must be an option key, like "A"');
  if (key === undefined && !note) throw bad('an answer needs payload.option, or free text in payload.note');
  const options = Array.isArray(d.options) ? d.options.filter(isMap) : [];
  const chosen = key === undefined ? undefined : options.find((o) => o.key === key);
  const isVerdict = concern !== null && (key === 'accept' || key === 'decline');
  if (key !== undefined && !chosen && !isVerdict) {
    const keys = options.map((o) => String(o.key));
    throw new EventError('unknown-option', `question ${q.id} has no option "${key}" (${keys.length ? `its options: ${keys.join(', ')}` : 'it has no options; answer with free text in payload.note'})`);
  }

  const declined = concern !== null && key === 'decline';
  /** @type {Data | null} */
  let revisit = p.revisit === undefined ? null : /** @type {Data | null} */ (p.revisit);
  if (p.revisit === undefined && declined && concern) {
    const c = loadConcerns(index).active.get(concern);
    revisit = c ? defaultRevisit(c.data, index.profile?.data) : null;
  }
  // A question about a node that no longer exists still gets its answer recorded.
  const node = typeof d.node === 'string' && index.nodes.has(d.node) ? d.node : undefined;
  const label = chosen ? String(chosen.label) : undefined;
  const title = isVerdict ? `${declined ? 'Declined' : 'Accepted'}: ${String(d.prompt)}` : label ?? firstLine(/** @type {string} */ (note));
  const alternatives = isVerdict ? [] : options.filter((o) => o !== chosen).map((o) => String(o.label));
  /** @type {Data[]} */
  const ops = [
    {
      op: 'create',
      kind: 'decision',
      ref,
      set: {
        title: clip(title, 80),
        status: declined ? 'declined' : 'accepted',
        source: q.id,
        ...(label ? { chosen: label } : key === undefined ? { chosen: clip(firstLine(/** @type {string} */ (note)), 200) } : {}),
        ...(alternatives.length ? { alternatives } : {}),
        ...(node ? { nodes: [node] } : {}),
        ...(concern ? { concerns: [concern] } : {}),
        ...(Array.isArray(d.research) && d.research.length ? { research: d.research } : {}),
        ...(revisit ? { revisit } : {}),
      },
      ...(note ? { body: note } : {}),
    },
    { op: 'update', id: q.id, set: { status: 'answered', answer: { ...(key !== undefined ? { option: key } : {}), ...(note ? { note } : {}), at: ctx.at }, decision: ref } },
  ];
  if (node) ops.push({ op: 'update', id: node, add: { decisions: [ref] } });
  /** @type {Set<string>} */
  const replaced = new Set();
  if (d.status === 'answered' && typeof d.decision === 'string' && index.records.has(d.decision)) replaced.add(d.decision);
  if (isVerdict && concern) for (const id of earlierVerdicts(index, concern)) replaced.add(id);
  for (const id of replaced) ops.push({ op: 'update', id, set: { status: 'superseded', superseded_by: ref } });
  const back = declined && revisit ? `; back ${describeRevisit(revisit)}` : '';
  return {
    ops,
    result: { decision: ref },
    ...(concern ? { summary: `${declined ? 'declined' : 'accepted'} ${concern} (${ref}${back})` } : {}),
  };
}

/**
 * The verdicts already recorded on a concern that are still in force: accepted or declined
 * decisions about that concern alone, made on one of its suggestions.
 * @param {ProjectIndex} index @param {string} concern
 * @returns {string[]}
 */
function earlierVerdicts(index, concern) {
  return [...index.records.values()].filter((r) => {
    const d = r.data;
    if (r.kind !== 'decision' || (d.status !== 'accepted' && d.status !== 'declined')) return false;
    if (!Array.isArray(d.concerns) || d.concerns.length !== 1 || d.concerns[0] !== concern) return false;
    const source = typeof d.source === 'string' ? d.source : '';
    return source === `concern:${concern}` || index.records.get(source)?.data.source === `concern:${concern}`;
  }).map((r) => r.id);
}

/**
 * A node id from a title that no node, sibling folder or earlier event of this send uses:
 * `threat-model`, then `threat-model-2`, …
 * @param {ProjectIndex} index @param {Context} ctx @param {string} title
 * @param {string | undefined} base  the folder the new node goes into
 */
function freeNodeId(index, ctx, title, base) {
  let stem = slugify(title, 40);
  if (!isNodeId(stem)) stem = stem ? `node-${stem}`.slice(0, 40).replace(/-+$/, '') : 'node';
  if (!isNodeId(stem)) stem = 'node';
  /** @param {string} id */
  const free = (id) => isNodeId(id) && !index.nodes.has(id) && !ctx.ids.has(id) && !(base && index.tree.isDir(`${base}/${id}`));
  if (free(stem)) return stem;
  for (let n = 2; ; n++) if (free(`${stem}-${n}`)) return `${stem}-${n}`;
}

/**
 * A thumb up or down: a line for signals.jsonl (design §4.7).
 * @param {EventInput} e @param {Date} now
 * @returns {{ signal: Data, summary: string }}
 */
function thumb(e, now) {
  const p = payload(e, ['value', 'note', 'skill', 'step']);
  if (p.value !== 1 && p.value !== -1) throw bad('payload.value is 1 (thumb up) or -1 (thumb down)');
  for (const k of ['note', 'skill', 'step']) if (p[k] !== undefined && typeof p[k] !== 'string') throw bad(`payload.${k} must be text`);
  const signal = {
    ts: now.toISOString(), kind: 'thumb', ...(e.node ? { node: e.node } : {}),
    ...(p.skill ? { skill: p.skill } : {}), ...(p.step ? { step: p.step } : {}), value: p.value, ...(p.note ? { note: p.note } : {}),
  };
  const summary = `thumb ${p.value === 1 ? 'up' : 'down'}${e.node ? ` @${e.node}` : ''}${p.note ? `: ${JSON.stringify(clip(String(p.note), 80))}` : ''}`;
  return { signal, summary };
}
