// @ts-check
/**
 * The Inbox (VISION §6.1; design §10): every open question as a card, answered by choosing
 * an option or in your own words, and sent as one batch, all or nothing. Suggestions from
 * the concern engine are cards with accept and decline, the risk of skipping and what
 * brings a "no" back (G28).
 *
 * A card stays the same element while its question doesn't change, so a change of other
 * files never loses a half-written answer.
 */
import { concernOf, inboxOrder } from '../../shared/inbox.js';
import { plural, titleOf } from '../digest.js';
import { el } from '../dom.js';
import { renderMarkdown } from '../markdown.js';

/** @typedef {import('../digest.js').Digest} Digest */
/** @typedef {import('../digest.js').StateRecord} StateRecord */
/** @typedef {{ type: string, node?: string, batch?: string, payload: Record<string, unknown> }} Event */
/** `event`: what to send, null when unanswered, or why it can't be sent yet. @typedef {{ element: HTMLElement, key: string, event: () => Event | null | { problem: string }, recommend: () => void, title: string }} Card */

const IMPORTANCE = /** @type {Record<string, string>} */ ({ skim: 'Skim', check: 'Check', 'decide-carefully': 'Decide carefully', 'your-call': 'Your call' });
/** Rating axes; `up`: higher is better. */
const AXES = /** @type {const} */ ([['ux', 'UX', true], ['correctness', 'Correctness', true], ['risk', 'Risk', false], ['cost', 'Cost', false]]);
const OWN = '\u0000own';

/** @param {unknown} v @returns {any[]} */
const list = (v) => (Array.isArray(v) ? v : []);

/** @param {Record<string, any> | undefined} ratings @returns {HTMLElement[]} */
function chips(ratings) {
  if (!ratings) return [];
  const shown = AXES.filter(([axis]) => Number.isFinite(ratings[axis]));
  if (!shown.length) return [];
  return [el('span', { class: 'chips' }, ...shown.map(([axis, name, up]) => {
    const n = Number(ratings[axis]);
    const good = up ? n >= 4 : n <= 2;
    const poor = up ? n <= 2 : n >= 4;
    return el('span', { class: `chip${good ? ' good' : poor ? ' poor' : ''}`, title: `${name}: ${n} of 5; ${up ? 'higher' : 'lower'} is better` }, `${name} ${n}/5`);
  }))];
}

export class InboxView {
  /**
   * @param {HTMLElement} box
   * @param {{ onNode: (id: string) => void, send: (events: Event[]) => Promise<void> }} options  `send` throws an Error with a message for the user
   */
  constructor(box, { onNode, send }) {
    this.onNode = onNode;
    this.post = send;
    /** @type {Digest | null} */
    this.digest = null;
    /** @type {Map<string, Card>} */
    this.cards = new Map();
    /** @type {Set<string>} answered here, until the files say so too: never sent twice */
    this.sent = new Set();
    this.sending = false;
    this.list = el('div', { class: 'cards' });
    this.status = el('p', { class: 'inbox-status', role: 'status' });
    this.error = el('span', { class: 'error', role: 'alert' });
    this.recommend = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: 'plain' }, 'Take the recommendations for the rest'));
    this.button = /** @type {HTMLButtonElement} */ (el('button', { type: 'submit' }));
    this.bar = el('div', { class: 'inbox-bar' }, this.error, this.recommend, this.button);
    this.form = el('form', { novalidate: '' }, this.list, this.bar);
    box.append(this.status, this.form);
    this.form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      this.send();
    });
    this.form.addEventListener('input', () => this.count());
    this.recommend.addEventListener('click', () => {
      for (const c of this.cards.values()) if (c.event() === null) c.recommend();
      this.count();
    });
  }

  /** @param {Digest} d */
  setDigest(d) {
    this.digest = d;
    for (const id of this.sent) if (d.records.get(id)?.data.status !== 'open') this.sent.delete(id);
    const order = inboxOrder([...d.records.values()].filter((r) => !this.sent.has(r.id)));
    /** @type {Map<string, Card>} */
    const cards = new Map();
    /** @param {string} title @param {StateRecord[]} questions @returns {HTMLElement[]} */
    const group = (title, questions) => (questions.length ? [el('h3', {}, `${title} (${questions.length})`), ...questions.map((q) => {
      const card = this.card(d, q);
      cards.set(q.id, card);
      return card.element;
    })] : []);
    const wanted = [
      ...group('Blocking', order.blocking), ...group('Not blocking', order.open), ...group('Waiting for another answer', order.later),
    ];
    this.cards = cards;
    // Put them in order without touching a card that is in place: moving it loses the focus.
    for (const x of [...this.list.children]) if (!wanted.includes(/** @type {HTMLElement} */ (x))) x.remove();
    let next = this.list.firstElementChild;
    for (const x of wanted) {
      if (x === next) next = next.nextElementSibling;
      else this.list.insertBefore(x, next);
    }
    if (!cards.size) this.list.replaceChildren(el('p', { class: 'muted' }, 'No open questions.'));
    this.bar.hidden = cards.size === 0;
    this.count();
  }

  /** The card for a question, kept while what it shows is the same. @param {Digest} d @param {StateRecord} q @returns {Card} */
  card(d, q) {
    const concern = concernOf(q);
    const facts = concern === null ? undefined : d.suggestions[concern];
    const node = typeof q.data.node === 'string' && d.nodes.has(q.data.node) ? q.data.node : null;
    const deps = list(q.data.deps).map((x) => d.records.get(x)).filter((r) => r?.data.status === 'open').map((r) => String(r?.data.prompt));
    const key = JSON.stringify([q.data, facts, node && titleOf(d, node), deps]);
    const known = this.cards.get(q.id);
    return known?.key === key ? known : this.build(q, key, { concern, facts, node: node ? { id: node, title: titleOf(d, node) } : null, deps });
  }

  /**
   * @param {StateRecord} q @param {string} key
   * @param {{ concern: string | null, facts: import('../digest.js').SuggestionFacts | undefined, node: { id: string, title: string } | null, deps: string[] }} about
   * @returns {Card}
   */
  build(q, key, { concern, facts, node, deps }) {
    const { data } = q;
    const name = `answer-${q.id}`;
    const given = list(data.options);
    const options = concern === null ? given : ['accept', 'decline'].map((k) => given.find((o) => o?.key === k) ?? { key: k, label: k === 'accept' ? 'Accept' : 'Decline' });
    /** @type {HTMLInputElement[]} */
    const radios = [];
    /** @param {string} value @param {(Node | string)[]} children */
    const choice = (value, ...children) => {
      const input = /** @type {HTMLInputElement} */ (el('input', { type: 'radio', name, value }));
      radios.push(input);
      return el('label', { class: 'option' }, input, el('span', {}, ...children));
    };
    const picked = () => radios.find((r) => r.checked)?.value;

    const note = /** @type {HTMLTextAreaElement} */ (el('textarea', { rows: '2', 'aria-label': 'Your answer or a note' }));
    // A decline says when it comes back; the user can change that or say never (G28).
    const when = /** @type {HTMLSelectElement} */ (el('select', { 'aria-label': 'When to bring it up again' },
      el('option', { value: 'default' }, facts?.ifDeclined || 'only if you ask'), el('option', { value: 'date' }, 'on a date'),
      ...(facts?.ifDeclined ? [el('option', { value: 'never' }, 'never')] : [])));
    const date = /** @type {HTMLInputElement} */ (el('input', { type: 'date', 'aria-label': 'Date' }));
    const back = el('p', { class: 'back' }, 'Comes back ', when, ' ', date);
    const own = given.length || concern !== null
      ? [choice(OWN, concern === null ? 'None of these: in my own words' : 'Something else: tell the agent')] : [];
    const update = () => {
      const p = picked();
      const words = p === OWN || !radios.length;
      note.placeholder = words ? 'In your own words' : p === 'decline' && concern !== null ? 'Why not? (optional; quoted when it comes back)' : 'Add a note (optional)';
      note.hidden = radios.length > 0 && p === undefined;
      back.hidden = !(concern !== null && p === 'decline');
      date.hidden = when.value !== 'date';
    };

    const warnings = [
      ...(facts ? [`Severity here: ${facts.severity}.${facts.oneWay ? ' Hard to change later.' : ''} ${facts.skip_risk}`] : []),
      ...(facts?.back ? [`You ${facts.back.status} this before (“${facts.back.reason}”). It is back because ${facts.back.why.join('; ')}.`] : []),
      ...(deps.length ? [`Depends on: ${deps.join('; ')}`] : []),
    ];
    const about = node ? el('button', { type: 'button', class: 'link' }, node.title) : null;
    about?.addEventListener('click', () => this.onNode(/** @type {{ id: string }} */ (node).id));
    const legend = String(data.prompt);
    const element = el('fieldset', { class: 'card', 'data-question': q.id, tabindex: '-1' },
      el('legend', {}, legend),
      el('p', { class: 'about' },
        ...(IMPORTANCE[data.importance] ? [el('span', { class: 'importance', 'data-importance': data.importance }, IMPORTANCE[data.importance])] : []),
        ...(concern !== null ? [el('span', { class: 'importance' }, 'Suggestion')] : []),
        ...(about ? ['about ', about] : ['about the whole project'])),
      ...warnings.map((w) => el('p', { class: 'why' }, w)),
      ...options.map((o) => choice(String(o?.key),
        el('strong', {}, String(o?.label ?? o?.key)), ...(o?.key === data.recommended ? [el('span', { class: 'recommended' }, 'Recommended')] : []),
        ...(o?.detail ? [el('span', { class: 'detail' }, String(o.detail))] : []), ...chips(o?.ratings))),
      ...own,
      ...(data.reason ? [el('p', { class: 'why' }, `${data.recommended ? 'Why the recommendation: ' : ''}${data.reason}`)] : []),
      back, note,
      ...(facts?.sources.length ? [el('details', {}, el('summary', {}, plural(facts.sources.length, 'source')), renderMarkdown(facts.sources.map((s) => `- ${s}`).join('\n')))] : []));
    element.addEventListener('input', update);
    update();

    return {
      element, key, title: legend,
      recommend: () => {
        const r = radios.find((x) => x.value === data.recommended);
        if (r) r.checked = true;
        update();
      },
      event: () => {
        const p = picked();
        const text = note.value.trim();
        if (p === undefined && (radios.length || !text)) return null;
        if ((p === OWN || p === undefined) && !text) return { problem: 'write your answer' };
        const noted = text ? { note: text } : {};
        // Free text isn't a verdict on a concern: the agent reads it, and the question stays open.
        if (concern !== null && p === OWN) return { type: 'chat', ...(node ? { node: node.id } : {}), payload: { text: `About the suggestion “${legend}” (${q.id}): ${text}` } };
        if (concern !== null && p === 'accept') return { type: 'accept-suggestion', payload: { question: q.id, ...noted } };
        if (concern !== null) {
          if (when.value === 'date' && !date.value) return { problem: 'choose the date it comes back' };
          const revisit = when.value === 'never' ? { revisit: null } : when.value === 'date' ? { revisit: { date: date.value } } : {};
          return { type: 'decline-suggestion', payload: { question: q.id, ...noted, ...revisit } };
        }
        return { type: 'answer', payload: { question: q.id, ...(p !== undefined && p !== OWN ? { option: p } : {}), ...noted } };
      },
    };
  }

  /** The answers given so far, on the button. */
  count() {
    const events = [...this.cards.values()].map((c) => c.event());
    const given = events.filter((e) => e !== null).length;
    this.button.textContent = given ? `Send ${plural(given, 'answer')}` : 'Send';
    this.button.disabled = given === 0 || this.sending;
    this.recommend.hidden = given === this.cards.size || ![...this.cards.keys()].some((id) => this.digest?.records.get(id)?.data.recommended);
  }

  async send() {
    if (this.sending) return;
    const batch = `inbox-${Date.now().toString(36)}`;
    /** @type {Event[]} */
    const events = [];
    /** @type {string[]} */
    const answered = [];
    for (const [id, c] of this.cards) {
      const e = c.event();
      if (e === null) continue;
      if ('problem' in e) {
        this.error.textContent = `“${c.title}”: ${e.problem}.`;
        c.element.focus();
        return;
      }
      if (e.type === 'chat') c.element.dataset.told = 'true'; // its question stays open
      else answered.push(id);
      events.push({ ...e, batch });
    }
    if (!events.length) return;
    this.sending = true;
    this.error.textContent = '';
    this.count();
    try {
      await this.post(events);
      const wakes = events.some((e) => e.type === 'answer' || e.type === 'chat');
      const accepted = events.some((e) => e.type === 'accept-suggestion');
      this.status.replaceChildren(`Sent ${plural(events.length, 'answer')} to the agent.${wakes ? '' : ' It reads them the next time you write to it.'}`);
      if (accepted && !wakes) this.offerToTell();
      for (const id of answered) this.sent.add(id);
      for (const [id, c] of this.cards) if (c.element.dataset.told) this.cards.delete(id); // start over with an empty card
      if (this.digest) this.setDigest(this.digest);
      this.status.tabIndex = -1;
      this.status.focus();
    } catch (err) {
      for (const c of this.cards.values()) delete c.element.dataset.told;
      this.error.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      this.sending = false;
      this.count();
    }
  }

  /** Verdicts don't wake the agent (G24), but the user may want what they accepted done now. */
  offerToTell() {
    const tell = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: 'plain' }, 'Tell it now'));
    tell.addEventListener('click', async () => {
      tell.disabled = true;
      try {
        await this.post([{ type: 'chat', payload: { text: 'I answered your suggestions in the Inbox. Please act on what I accepted.' } }]);
        this.status.textContent = 'Told the agent.';
      } catch (err) {
        tell.disabled = false;
        this.error.textContent = err instanceof Error ? err.message : String(err);
      }
    });
    this.status.append(' ', tell);
  }

  /** @param {string} id */
  reveal(id) {
    const card = this.cards.get(id)?.element;
    card?.scrollIntoView({ block: 'nearest' });
    card?.focus({ preventScroll: true });
  }
}
