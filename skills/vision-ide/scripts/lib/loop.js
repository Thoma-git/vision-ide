// @ts-check
/**
 * The agent loop, client side (design §6.3): the wake line `listen` prints, the text
 * `pending` prints, and a small client for the server's event stream.
 */
import { request } from 'node:http';

/** @typedef {import('./server/events.js').StoredEvent} StoredEvent */
/** @typedef {{ seq: number, type: string, node?: string }} EventRef */

/** @param {EventRef[]} events @returns {string} e.g. "chat, answer×2" */
function countTypes(events) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const e of events) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  return [...counts].map(([type, n]) => (n > 1 ? `${type}×${n}` : type)).join(', ');
}

/**
 * The one line `listen` prints per batch: it becomes the agent's wake-up notification.
 * It names the skill rather than a command, because the Monitor outlives /clear: a
 * cleared session has forgotten the skill and must load it before running `pending`.
 * @param {EventRef[]} events  waking events
 * @returns {string}
 */
export function wakeLine(events) {
  return `vision-ide: ${events.length} new (${countTypes(events)}) → with the vision-ide skill (load it if needed), run pending`;
}

/**
 * Compact text for `pending`: one line per waking event, one summary line for the rest.
 * @param {StoredEvent[]} events  everything after `handled`
 * @param {number} handled
 * @returns {string}
 */
export function formatPending(events, handled) {
  if (!events.length) return `nothing pending (handled up to #${handled})\n`;
  const lines = events.filter((e) => e.wake).map(describe);
  const quiet = events.filter((e) => !e.wake);
  if (quiet.length) lines.push(`since last wake: ${summarize(quiet)}`);
  lines.push(`when handled: vision-ide ack ${events[events.length - 1].seq}`);
  return `${lines.join('\n')}\n`;
}

/** @param {StoredEvent} e @returns {string} */
function describe(e) {
  const at = e.node ? ` @${e.node}` : '';
  const p = e.payload ?? {};
  if (e.type === 'chat') return `#${e.seq} chat${at}: ${JSON.stringify(p.text)}`;
  if (e.type === 'answer') {
    const note = typeof p.note === 'string' && p.note ? p.note : '';
    const what = p.option !== undefined ? `${String(p.option)}${note ? ` (note: ${JSON.stringify(note)})` : ''}` : JSON.stringify(note);
    const decision = e.result?.decision ? ` ⇒ ${e.result.decision}` : '';
    return `#${e.seq} answer ${String(p.question ?? '?')} → ${what}${decision}`;
  }
  return `#${e.seq} ${e.type}${at}${Object.keys(p).length ? ` ${JSON.stringify(p)}` : ''}`;
}

/** Only the last move and the last rename of a node matter. */
const LAST_WINS = new Set(['node-move', 'node-rename']);

/**
 * The "since last wake" line: each mechanical edit's summary, in order. A node's last move
 * and last rename stand for the earlier ones; repeats are counted (`thumb up @auth×2`).
 * @param {StoredEvent[]} events  events that don't wake the agent
 * @returns {string}
 */
function summarize(events) {
  /** @type {Map<string, string>} */
  const byKey = new Map();
  for (const e of events) {
    const key = LAST_WINS.has(e.type) && e.node ? `${e.type}:${e.node}` : `#${e.seq}`;
    byKey.delete(key);
    byKey.set(key, e.summary ?? `${e.type}${e.node ? ` @${e.node}` : ''}`);
  }
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const text of byKey.values()) counts.set(text, (counts.get(text) ?? 0) + 1);
  return [...counts].map(([text, n]) => (n > 1 ? `${text}×${n}` : text)).join('; ');
}

/**
 * Follow the server's event stream until it ends (server stopped, connection lost, or
 * 60 s of silence: the server sends a heartbeat every 25 s).
 * @param {{ port: number, token: string }} info
 * @param {string | null} client  `listen` marks this connection as the agent's listener
 * @param {(event: string, data: any) => void} onFrame
 * @returns {Promise<void>}
 */
export function followStream(info, client, onFrame) {
  return new Promise((resolve) => {
    const req = request({
      host: '127.0.0.1',
      port: info.port,
      path: `/api/stream${client ? `?client=${client}` : ''}`,
      agent: false,
      headers: { authorization: `Bearer ${info.token}` },
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve();
        return;
      }
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
          const raw = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const event = /^event: (.+)$/m.exec(raw)?.[1];
          const data = /^data: (.+)$/m.exec(raw)?.[1];
          if (!event) continue;
          try {
            onFrame(event, data === undefined ? null : JSON.parse(data));
          } catch {
            // a frame we can't read: skip it
          }
        }
      });
      res.on('close', () => resolve());
    });
    req.setTimeout(60_000, () => req.destroy());
    req.on('error', () => resolve());
    req.end();
  });
}
