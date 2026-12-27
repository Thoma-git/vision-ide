// @ts-check
/**
 * Working while the user is away (VISION §19 H14, H15; design §16.7). This decides what comes
 * next; the agent does it. It holds the rules the agent must not bend: stop points,
 * limits, and that a grilling or a decision is never skipped.
 */
import { criticalPath } from '../../assets/shared/frontier.js';
import { groupOf, turnOf, turns } from '../../assets/shared/flow.js';
import { lineage } from '../../assets/shared/graph.js';
import { RUNTIME_DIR } from './lock.js';
import { readRuntime, writeRuntime } from './model.js';

/** @typedef {import('../../assets/shared/graph.js').Model} Model */
/**
 * @typedef {object} Settings
 * @property {'careful' | 'keep-going'} mode
 * @property {number} parallel      1 to 3
 * @property {number | null} max_nodes  stop after finishing this many
 * @property {string | null} until  ISO time
 * @property {number} pause_at      percent of the 5-hour window
 * @property {'auto' | 'on' | 'off'} keep_warm
 */
/** @typedef {{ at: string, node: string, title: string, what: 'finished' | 'stage' | 'failed' | 'skipped', note?: string }} Entry */
/**
 * @typedef {object} Away
 * @property {boolean} on
 * @property {Settings} settings
 * @property {string | null} started
 * @property {string | null} ended
 * @property {string} [reason]       why it ended
 * @property {string | null} paused_until
 * @property {Record<string, string>} skipped  node id → why
 * @property {Entry[]} log
 */
/** @typedef {{ used: number, resets: number }} Window  percent; epoch ms */
/** @typedef {{ at: string, five_hour?: Window, seven_day?: Window, context?: number }} Usage */

export const AWAY_FILE = `${RUNTIME_DIR}/away.json`;
export const USAGE_FILE = `${RUNTIME_DIR}/usage.json`;
/** @type {Readonly<Settings>} */
export const DEFAULTS = Object.freeze({ mode: 'careful', parallel: 1, max_nodes: null, until: null, pause_at: 95, keep_warm: 'auto' });
const FRESH_MS = 15 * 60_000;
/** One request keeps a one-hour cache; this leaves room for a late wake-up. */
export const WARM_MS = 55 * 60_000;
/** Below this, reading the context again costs less than keeping it. */
export const WARM_TOKENS = 50_000;

/** @param {string} visionDir @returns {Away} */
export function readAway(visionDir) {
  const a = readRuntime(visionDir, AWAY_FILE, /** @type {Partial<Away>} */ ({}));
  return { on: false, started: null, ended: null, paused_until: null, skipped: {}, log: [], ...a, settings: { ...DEFAULTS, ...a.settings } };
}
/** @param {string} visionDir @param {Away} away */
export const writeAway = (visionDir, away) => writeRuntime(visionDir, AWAY_FILE, away);

/** Switched on: a fresh log, the settings kept. @param {Away} away @param {Partial<Settings>} settings @returns {Away} */
export const startAway = (away, settings) => ({ on: true, settings: { ...away.settings, ...settings }, started: new Date().toISOString(), ended: null, paused_until: null, skipped: {}, log: [] });

/** Settings from the page, checked. @param {Record<string, unknown>} p @returns {{ settings: Partial<Settings> } | { error: string }} */
export function checkSettings(p) {
  /** @type {Record<string, [(v: any) => boolean, string]>} */
  const rules = {
    mode: [(v) => v === 'careful' || v === 'keep-going', 'careful or keep-going'],
    parallel: [(v) => Number.isInteger(v) && v >= 1 && v <= 3, 'a number from 1 to 3'],
    max_nodes: [(v) => v === null || (Number.isInteger(v) && v >= 1), 'a whole number, or null'],
    until: [(v) => v === null || (typeof v === 'string' && !Number.isNaN(Date.parse(v))), 'a time, or null'],
    pause_at: [(v) => Number.isInteger(v) && v >= 50 && v <= 100, 'a number from 50 to 100'],
    keep_warm: [(v) => ['auto', 'on', 'off'].includes(v), 'auto, on or off'],
  };
  for (const [k, v] of Object.entries(p)) {
    if (!Object.hasOwn(rules, k)) return { error: `unknown setting "${k}"` };
    if (!rules[k][0](v)) return { error: `${k} is ${rules[k][1]}` };
  }
  return { settings: p };
}

/** @param {string} visionDir @param {Omit<Entry, 'at'>} entry */
export function logAway(visionDir, entry) {
  const away = readAway(visionDir);
  if (!away.on) return;
  away.log.push({ at: new Date().toISOString(), ...entry });
  writeAway(visionDir, away);
}

/**
 * What Claude Code's status line said last; windows that have reset since count as empty.
 * @param {string} visionDir @param {number} [now]
 * @returns {{ fresh: boolean, five_hour?: Window, seven_day?: Window, context?: number }}
 */
export function readUsage(visionDir, now = Date.now()) {
  const u = readRuntime(visionDir, USAGE_FILE, /** @type {Usage | null} */ (null));
  if (!u) return { fresh: false };
  const live = (/** @type {Window | undefined} */ w) => (w && w.resets <= now ? { used: 0, resets: w.resets } : w);
  return { fresh: now - Date.parse(u.at) < FRESH_MS, five_hour: live(u.five_hour), seven_day: live(u.seven_day), context: u.context };
}

/**
 * The model in keep-going mode: work behind a review that only waits for the user can go on.
 * @param {Model} model @returns {{ model: Model, passed: string[] }}
 */
export function passReviews(model) {
  const passed = [...model.nodes.values()].filter((n) => n.graph === 'work' && n.data.type === 'human-review' && !n.data.stop && (() => {
    const t = turnOf(model, n.id);
    return t.who === 'you' && t.stages[t.at]?.who === 'human';
  })()).map((n) => n.id);
  if (!passed.length) return { model, passed };
  const nodes = new Map(model.nodes);
  for (const id of passed) nodes.set(id, { .../** @type {any} */ (nodes.get(id)), data: { ...nodes.get(id)?.data, status: 'done' } });
  return { model: { ...model, nodes }, passed };
}

/** @param {Model} model @param {string} id */
const stopAt = (model, id) => lineage(model, id).find((n) => model.nodes.get(n)?.data.stop === true);

/**
 * @typedef {{ do: 'off' } | { do: 'finish', reason: string } | { do: 'pause', until: number, warm: boolean }
 *   | { do: 'work', nodes: { id: string, over: string[] }[], busy: string[] } | { do: 'wait', busy: string[] }} Next
 *   `over`: open reviews this work goes past
 */

/**
 * @param {Model} real @param {Away} away @param {ReturnType<typeof readUsage>} usage @param {number} [now]
 * @returns {Next}
 */
export function nextAway(real, away, usage, now = Date.now()) {
  if (!away.on) return { do: 'off' };
  const { settings } = away;
  const busy = Object.keys(real.running);
  if (settings.until && Date.parse(settings.until) <= now) return { do: 'finish', reason: 'the end time you set has come' };
  const finished = away.log.filter((e) => e.what === 'finished').length;
  if (settings.max_nodes !== null && finished >= settings.max_nodes) return { do: 'finish', reason: `${finished} nodes are finished, the limit you set` };
  if (usage.fresh || away.paused_until) {
    if (usage.seven_day && usage.seven_day.used >= settings.pause_at) return { do: 'finish', reason: `${Math.round(usage.seven_day.used)}% of the weekly limit is used` };
    if (usage.five_hour && usage.five_hour.used >= settings.pause_at) {
      return { do: 'pause', until: usage.five_hour.resets, warm: settings.keep_warm === 'on' || (settings.keep_warm === 'auto' && (usage.context ?? Infinity) >= WARM_TOKENS) };
    }
  }
  const { model, passed } = settings.mode === 'keep-going' ? passReviews(real) : { model: real, passed: [] };
  const path = new Set(criticalPath(model));
  const open = turns(model).agent.filter((id) => !stopAt(model, id) && !away.skipped[id]).sort((a, b) => Number(path.has(b)) - Number(path.has(a)));
  /** @type {{ id: string, over: string[] }[]} */
  const nodes = [];
  // Two workers never share a branch.
  const groups = new Set(busy.map((id) => groupOf(model, id) ?? id));
  for (const id of open) {
    if (nodes.length + busy.length >= settings.parallel) break;
    const group = groupOf(model, id) ?? id;
    if (groups.has(group)) continue;
    groups.add(group);
    const over = passed.filter((r) => dependsOn(model, id, r));
    nodes.push({ id, over });
  }
  if (nodes.length) return { do: 'work', nodes, busy };
  if (busy.length) return { do: 'wait', busy };
  const you = turns(real).you.length;
  const stops = turns(model).agent.filter((id) => stopAt(model, id)).length;
  return { do: 'finish', reason: you ? `every path that is left needs you (${you} node${you === 1 ? '' : 's'})` : stops ? 'the rest is behind your stop points' : 'there is no more work the agent can do alone' };
}

/** Does a leaf wait for this one, directly or through others? @param {Model} model @param {string} id @param {string} on */
function dependsOn(model, id, on) {
  const seen = new Set();
  const queue = [id];
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    for (const a of lineage(model, n)) {
      for (const e of model.edges.get(a) ?? []) {
        if (e.kind !== 'depends-on' || seen.has(e.to)) continue;
        if (lineage(model, on).includes(e.to)) return true;
        seen.add(e.to);
        queue.push(e.to, ...(model.nodes.get(e.to)?.children ?? []));
      }
    }
  }
  return false;
}
