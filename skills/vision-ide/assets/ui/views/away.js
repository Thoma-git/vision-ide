// @ts-check
/**
 * "Work while I'm away" (VISION §19 H14, H15; design §16.7): the switch, how far the agent may
 * go, how much of the usage limit is left, and afterwards what it did.
 */
import { plural } from '../digest.js';
import { el } from '../dom.js';

/** @typedef {import('../digest.js').Digest} Digest */
/** @typedef {import('../digest.js').Away} Away */

/** @param {string | number} at */
export const clock = (at) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
};

/** What the agent is doing, in one line. @param {Away} away */
export function awayLine(away) {
  const done = away.log.filter((e) => e.what === 'finished').length;
  const moved = movedOn(away).length;
  if (away.on) return away.paused_until ? `Paused until ${clock(away.paused_until)}: the usage limit is nearly reached.` : `The agent works on its own. Finished so far: ${done}.`;
  return away.ended && away.log.length ? `While you were away: ${plural(done, 'node')} finished${moved ? `, ${moved} more moved on` : ''}. It stopped because ${away.reason}.` : '';
}

/** The last step of each node that went further without finishing, such as a review now ready. @param {Digest['setup']['away']} away */
function movedOn(away) {
  const finished = new Set(away.log.filter((e) => e.what === 'finished').map((e) => e.node));
  return [...new Map(away.log.filter((e) => e.what === 'stage' && !finished.has(e.node)).map((e) => [e.node, e])).values()];
}

export class AwayView {
  /** @param {HTMLElement} box @param {{ send: (events: any[]) => Promise<void>, onNode: (id: string) => void }} options */
  constructor(box, { send, onNode }) {
    this.post = send;
    this.onNode = onNode;
    /** @type {Digest | null} */
    this.digest = null;
    this.shown = '';
    this.body = el('div');
    box.append(this.body);
  }

  /** @param {Digest} d */
  setDigest(d) {
    this.digest = d;
    // Drawing again only for a change in here keeps half-made settings and the focus.
    const now = JSON.stringify([d.setup.away, d.setup.usage, d.turns.you.size, d.turns.agent.size]);
    if (now === this.shown) return;
    this.shown = now;
    this.render(d);
  }

  /** @param {Digest} d */
  render(d) {
    const { away, usage } = d.setup;
    const { settings } = away;
    /** @param {Record<string, string>} attrs */
    const input = (attrs) => /** @type {HTMLInputElement} */ (el('input', attrs));
    /** @param {[string, string][]} options @param {string} value */
    const select = (options, value) => {
      const s = /** @type {HTMLSelectElement} */ (el('select', {}, ...options.map(([v, t]) => el('option', { value: v }, t))));
      s.value = value;
      return s;
    };
    const mode = select([['careful', 'Careful'], ['keep-going', 'Keep going']], settings.mode);
    const parallel = select([['1', 'one after the other'], ['2', 'up to 2 at once'], ['3', 'up to 3 at once']], String(settings.parallel));
    const nodes = input({ type: 'number', min: '1', placeholder: 'no limit', value: settings.max_nodes ? String(settings.max_nodes) : '' });
    const until = input({ type: 'datetime-local' });
    const pause = input({ type: 'number', min: '50', max: '100', value: String(settings.pause_at) });
    const warm = select([['auto', 'only when losing it would be expensive'], ['on', 'always'], ['off', 'never']], settings.keep_warm);
    const chosen = () => ({
      mode: mode.value, parallel: Number(parallel.value), max_nodes: nodes.value ? Number(nodes.value) : null,
      until: until.value ? new Date(until.value).toISOString() : null, pause_at: Number(pause.value), keep_warm: warm.value,
    });
    const error = el('span', { class: 'error', role: 'alert' });
    const go = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: 'main', id: 'away-switch' }, away.on ? "I'm back: stop after this step" : "Work while I'm away"));
    go.addEventListener('click', async () => {
      go.disabled = true;
      error.textContent = '';
      // Asked here, where the user just clicked, or the browser refuses without asking.
      if (!away.on && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
      try {
        await this.post([away.on ? { type: 'away-stop', payload: {} } : { type: 'away-start', payload: chosen() }]);
      } catch (err) {
        error.textContent = err instanceof Error ? err.message : String(err);
        go.disabled = false;
      }
    });
    const line = awayLine(away);
    const five = usage.fresh && usage.five_hour ? `${Math.round(usage.five_hour.used)}% of the 5-hour limit is used; it resets at ${clock(usage.five_hour.resets)}.` : '';
    const week = usage.fresh && usage.seven_day ? ` ${Math.round(usage.seven_day.used)}% of the weekly limit.` : '';
    /** @param {string} label @param {HTMLElement} field @param {string} [hint] */
    const row = (label, field, hint) => {
      const id = `away-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
      field.id = id;
      return [el('label', { for: id }, label), field, ...(hint ? [el('p', { class: 'hint' }, hint)] : [])];
    };
    this.body.replaceChildren(
      el('h3', {}, "Work while I'm away"),
      el('p', {}, `The agent goes on with everything that doesn't need you: ${d.turns.agent.size} now, plus what becomes possible after that. ${d.turns.you.size} wait for you.`),
      ...(line && away.on ? [el('p', { class: 'turn-line', 'data-turn': 'agent' }, line)] : []),
      el('div', { class: 'actions' }, go, error),
      el('p', { class: 'muted' }, 'It works on branches in a separate copy, runs tests, and may open a pull request. It never merges, never touches the main branch, never deploys or publishes, and never answers a question that is yours.'),
      ...this.summary(d, away),
      ...(away.on ? [] : [
        el('h3', {}, 'How far it goes'),
        el('div', { class: 'fields' },
          ...row('Mode', mode, 'Careful stops when every path needs you. Keep going also goes past an open review when redoing the work would be cheap, and says so. It never goes past a question or a decision.'),
          ...row('Order', parallel, 'Several at once finish sooner and use your limit faster.'),
          ...row('At most this many nodes', nodes), ...row('Until', until),
          ...row('Pause at % of the 5-hour limit', pause, 'It saves its place, waits for the reset and goes on. 100 leaves the waiting to Claude Code.'),
          ...row('Keep the cache warm while paused', warm, 'One tiny message an hour, so going on does not cost reading everything again.'))]),
      el('p', { class: 'muted' }, five ? `${five}${week}` : 'How much of your limit is used is not known here. Claude Code reports it only through its status line in the terminal; without it, the agent works until Claude Code itself waits for the reset.'));
  }

  /** @param {Digest} d @param {Away} away @returns {HTMLElement[]} */
  summary(d, away) {
    if (!away.log.length && !(away.ended && !away.on)) return [];
    /** @param {string} id @param {string} text */
    const node = (id, text) => {
      if (!d.nodes.has(id)) return text;
      const b = el('button', { type: 'button', class: 'link' }, text);
      b.addEventListener('click', () => this.onNode(id));
      return b;
    };
    /** @param {string} title @param {HTMLElement[]} items */
    const part = (title, items) => (items.length ? [el('h4', {}, `${title} (${items.length})`), el('ul', {}, ...items)] : []);
    const of = (/** @type {string} */ what) => away.log.filter((e) => e.what === what).map((e) => el('li', {}, node(e.node, e.title), e.note ? `: ${e.note}` : ''));
    return [
      el('h3', {}, away.on ? 'So far' : 'While you were away'),
      ...(away.on ? [] : [el('p', {}, `It stopped${away.ended ? ` at ${clock(away.ended)}` : ''} because ${away.reason}.`)]),
      ...part('Finished', of('finished')), ...part('Moved on', movedOn(away).map((e) => el('li', {}, node(e.node, e.title), e.note ? `: ${e.note}` : ''))), ...part('Went back a step', of('failed')), ...part('Left for you on purpose', of('skipped')),
      ...(away.on ? [] : part('Waiting for you now', [...d.turns.you].map((id) => el('li', {}, node(id, String(d.nodes.get(id)?.data.title ?? id)))))),
    ];
  }
}
