// @ts-check
/**
 * The event log: runtime/events.jsonl (design §6.1–6.2).
 *
 * The page posts events; the server checks their shape, stamps `seq` (consecutive, also
 * across restarts), `ts` and `wake`, and appends one JSON line per event. Chat messages
 * also go to runtime/chat.jsonl, which the page shows as the conversation. What the
 * server does first for some types (write a decision, apply a mechanical edit) is in
 * mechanical.js; its `result` and `summary` are stored with the event.
 */
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { RUNTIME_DIR } from '../lock.js';

export const EVENTS_FILE = `${RUNTIME_DIR}/events.jsonl`;
export const CHAT_FILE = `${RUNTIME_DIR}/chat.jsonl`;

/** Event type → whether it wakes the agent (design §6.2). */
export const EVENT_TYPES = Object.freeze({
  chat: true,
  answer: true,
  'expand-node': true,
  research: true,
  review: true,
  execute: true,
  pause: true,
  'node-edit-request': true,
  'visual-feedback': true,
  'accept-suggestion': false,
  'decline-suggestion': false,
  'node-create': false,
  'node-move': false,
  'node-rename': false,
  'node-edit': false,
  'approve-command': false,
  thumb: false,
  // design §16: node workflows, reviews, setup, issues and away mode
  grill: true,
  'review-approve': true,
  'review-reject': true,
  'node-confirm': false,
  'node-stop': false,
  'node-stages': false,
  'node-type-save': false,
  'node-type-reset': false,
  'question-later': false,
  'profile-set': true,
  'profile-confirm': false,
  'issue-dismiss': false,
  'issues-found': true,
  'away-start': true,
  'away-stop': true,
  'away-settings': false,
});

/** Only the server itself sends these. */
const INTERNAL = new Set(['issues-found']);

/** @typedef {{ type: string, node?: string, payload?: Record<string, unknown>, batch?: string }} EventInput */
/** @typedef {import('./mechanical.js').Effect} Effect */
/** @typedef {EventInput & Effect & { seq: number, ts: string, wake: boolean }} StoredEvent */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Check a POST body: a list of events (or one event).
 * @param {unknown} body
 * @returns {{ events: EventInput[] } | { error: string }}
 */
export function checkEvents(body) {
  const list = Array.isArray(body) ? body : [body];
  if (list.length === 0) return { error: 'no events' };
  for (const [i, e] of list.entries()) {
    const where = `event ${i + 1}`;
    if (!isMap(e)) return { error: `${where} is not an object` };
    const extra = Object.keys(e).filter((k) => !['type', 'node', 'payload', 'batch'].includes(k));
    if (extra.length) return { error: `${where}: unknown key ${extra.join(', ')}` };
    if (typeof e.type !== 'string' || !Object.hasOwn(EVENT_TYPES, e.type) || INTERNAL.has(e.type)) return { error: `${where}: unknown type ${JSON.stringify(e.type)}` };
    if (e.node !== undefined && typeof e.node !== 'string') return { error: `${where}: "node" must be a node id` };
    if (e.batch !== undefined && typeof e.batch !== 'string') return { error: `${where}: "batch" must be a string` };
    if (e.payload !== undefined && !isMap(e.payload)) return { error: `${where}: "payload" must be an object` };
    if (e.type === 'chat' && (typeof e.payload?.text !== 'string' || !e.payload.text.trim())) return { error: `${where}: a chat event needs payload.text` };
  }
  return { events: /** @type {EventInput[]} */ (list) };
}

export class EventLog {
  /** @param {string} visionDir */
  constructor(visionDir) {
    mkdirSync(join(visionDir, RUNTIME_DIR), { recursive: true });
    this.path = join(visionDir, ...EVENTS_FILE.split('/'));
    this.chatPath = join(visionDir, ...CHAT_FILE.split('/'));
    this.seq = lastSeq(this.path);
  }

  /**
   * Stamp and append events. One process appends, so seq numbers are consecutive.
   * @param {EventInput[]} events
   * @param {Effect[]} [effects]  what the server did for each event (mechanical.js)
   * @param {Date} [now]
   * @returns {StoredEvent[]}
   */
  append(events, effects = [], now = new Date()) {
    const ts = now.toISOString();
    const stored = events.map((e, i) => ({
      seq: ++this.seq, ts, type: e.type, wake: EVENT_TYPES[/** @type {keyof typeof EVENT_TYPES} */ (e.type)],
      ...(e.batch ? { batch: e.batch } : {}), ...(e.node ? { node: e.node } : {}), ...(e.payload ? { payload: e.payload } : {}),
      ...(effects[i]?.result ? { result: effects[i].result } : {}), ...(effects[i]?.summary ? { summary: effects[i].summary } : {}),
    }));
    appendFileSync(this.path, stored.map((e) => `${JSON.stringify(e)}\n`).join(''));
    const chat = stored.filter((e) => e.type === 'chat').map((e) => ({ seq: e.seq, ts: e.ts, from: 'user', ...(e.node ? { node: e.node } : {}), text: e.payload?.text }));
    if (chat.length) appendFileSync(this.chatPath, chat.map((c) => `${JSON.stringify(c)}\n`).join(''));
    return stored;
  }

  /** A chat message from the agent (`say`). @param {Record<string, unknown>} entry */
  appendChat(entry) {
    appendFileSync(this.chatPath, `${JSON.stringify(entry)}\n`);
  }
}

/**
 * The seq of the last event in the file (0 when there is none). Reads only the tail.
 * @param {string} path
 * @returns {number}
 */
function lastSeq(path) {
  /** @type {number} */
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch {
    return 0;
  }
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, 64 * 1024);
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, size - length);
    const lines = buf.toString('utf8').split('\n').filter((l) => l.trim());
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const seq = JSON.parse(lines[i]).seq;
        if (Number.isInteger(seq)) return seq;
      } catch {
        // a cut-off first line, or a broken one: look further up
      }
    }
    return 0;
  } finally {
    closeSync(fd);
  }
}

/**
 * Events after a seq number, read from runtime/events.jsonl. Used by the server at start
 * and by `pending` and `wait`, which work without a running server. Broken lines are
 * skipped (a line being written right now, for instance).
 * @param {string} visionDir
 * @param {number} [after]
 * @returns {StoredEvent[]}
 */
export function readEvents(visionDir, after = 0) {
  let text;
  try {
    text = readFileSync(join(visionDir, ...EVENTS_FILE.split('/')), 'utf8');
  } catch {
    return [];
  }
  /** @type {StoredEvent[]} */
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (Number.isInteger(e.seq) && e.seq > after) out.push(e);
    } catch {
      // skip
    }
  }
  return out;
}

/**
 * The last `limit` chat entries from runtime/chat.jsonl, oldest first: the page's history.
 * @param {string} visionDir
 * @param {number} [limit]
 * @returns {Record<string, unknown>[]}
 */
export function readChat(visionDir, limit = 200) {
  let text;
  try {
    text = readFileSync(join(visionDir, ...CHAT_FILE.split('/')), 'utf8');
  } catch {
    return [];
  }
  /** @type {Record<string, unknown>[]} */
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // skip
    }
  }
  return out.slice(-limit);
}
