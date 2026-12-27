// @ts-check
/**
 * The decisions log (VISION §6.1; design §10): what was accepted, declined or replaced,
 * newest first, with the reason and when it comes back. Read-only: changing a decision is
 * a conversation, so each one has a button that starts it.
 */
import { plural, titleOf } from '../digest.js';
import { el } from '../dom.js';
import { renderMarkdown } from '../markdown.js';

/** @typedef {import('../digest.js').Digest} Digest */
/** @typedef {import('../digest.js').StateRecord} StateRecord */

/** @param {unknown} v @returns {string[]} */
const list = (v) => (Array.isArray(v) ? v.map(String) : []);
/** @param {Digest} d @param {StateRecord} r */
const due = (d, r) => d.decisions[r.id]?.due ?? [];

/** The filters, in menu order. @type {[string, string, (d: Digest, r: StateRecord) => boolean][]} */
const FILTERS = [
  ['current', 'In force', (_, r) => r.data.status !== 'superseded'],
  ['accepted', 'Accepted', (_, r) => r.data.status === 'accepted'],
  ['declined', 'Declined', (_, r) => r.data.status === 'declined'],
  ['due', 'To look at again', (d, r) => due(d, r).length > 0],
  ['superseded', 'Replaced', (_, r) => r.data.status === 'superseded'],
  ['all', 'All', () => true],
];

export class DecisionsView {
  /** @param {HTMLElement} box @param {{ onNode: (id: string) => void, onDecision: (id: string) => void, onDiscuss: (r: StateRecord) => void }} options */
  constructor(box, { onNode, onDecision, onDiscuss }) {
    this.onNode = onNode;
    this.onDecision = onDecision;
    this.onDiscuss = onDiscuss;
    /** @type {Digest | null} */
    this.digest = null;
    this.search = /** @type {HTMLInputElement} */ (el('input', { type: 'search', placeholder: 'Search the decisions', 'aria-label': 'Search the decisions' }));
    this.filter = /** @type {HTMLSelectElement} */ (el('select', { 'aria-label': 'Which decisions' }, ...FILTERS.map(([value, text]) => el('option', { value }, text))));
    this.count = el('span', { class: 'muted', role: 'status' });
    this.list = el('ol', { class: 'log' });
    box.append(el('div', { class: 'log-top' }, this.search, this.filter, this.count), this.list);
    this.search.addEventListener('input', () => this.render());
    this.filter.addEventListener('change', () => this.render());
  }

  /** @param {Digest} d */
  setDigest(d) {
    this.digest = d;
    this.render();
  }

  render() {
    const d = this.digest;
    if (!d) return;
    const all = [...d.records.values()].filter((r) => r.kind === 'decision')
      .sort((a, b) => String(b.data.created).localeCompare(String(a.data.created)) || b.id.localeCompare(a.id));
    const words = this.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const keep = FILTERS.find(([value]) => value === this.filter.value)?.[2] ?? (() => true);
    const shown = all.filter((r) => {
      if (!keep(d, r)) return false;
      const text = this.text(d, r);
      return words.every((w) => text.includes(w));
    });
    const opened = new Set([...this.list.querySelectorAll('details[open]')].map((x) => x.getAttribute('data-decision')));
    this.count.textContent = shown.length === all.length ? plural(all.length, 'decision') : `${shown.length} of ${plural(all.length, 'decision')}`;
    this.list.replaceChildren(...shown.map((r) => this.item(d, r, opened.has(r.id))));
    if (!all.length) this.list.replaceChildren(el('li', { class: 'muted' }, 'No decisions yet. Answers in the Inbox are kept here, with their reasons.'));
  }

  /** What the search looks through. @param {Digest} d @param {StateRecord} r */
  text(d, r) {
    const { data } = r;
    return [r.id, data.title, data.chosen, ...list(data.alternatives), r.body, ...list(data.concerns), ...list(data.nodes).flatMap((n) => [n, titleOf(d, n)]), d.records.get(data.source)?.data.prompt]
      .filter(Boolean).join('\n').toLowerCase();
  }

  /** @param {Digest} d @param {StateRecord} r @param {boolean} open */
  item(d, r, open) {
    const { data } = r;
    const again = due(d, r);
    const back = d.decisions[r.id]?.revisit;
    /** @param {string} label @param {(Node | string)[]} what */
    const fact = (label, ...what) => el('p', {}, el('span', { class: 'muted' }, `${label}: `), ...what);
    /** @param {string} text @param {() => void} go @param {Record<string, string>} [attrs] */
    const button = (text, go, attrs = {}) => {
      const b = el('button', { type: 'button', class: 'link', ...attrs }, text);
      b.addEventListener('click', go);
      return b;
    };
    const asked = d.records.get(data.source)?.data.prompt;
    const nodes = list(data.nodes).filter((n) => d.nodes.has(n));
    const research = list(data.research).map((x) => String(d.records.get(x)?.data.question ?? x));
    const next = d.records.get(data.superseded_by);
    const details = /** @type {HTMLDetailsElement} */ (el('details', { 'data-decision': r.id },
      el('summary', {}, el('strong', {}, String(data.title)), ' ',
        el('span', { class: 'verdict', 'data-status': String(data.status) }, data.status === 'superseded' ? 'replaced' : String(data.status)),
        ...(again.length ? [' ', el('span', { class: 'verdict', 'data-status': 'due' }, 'look at it again')] : []),
        el('time', { datetime: String(data.created) }, String(data.created).slice(0, 10))),
      ...(again.length ? [fact('Back because', again.join('; '))] : []),
      ...(asked ? [fact('Question', String(asked))] : []),
      ...(data.chosen ? [fact('Chosen', String(data.chosen))] : []),
      ...(list(data.alternatives).length ? [fact('Instead of', list(data.alternatives).join('; '))] : []),
      ...(r.body?.trim() ? [el('div', { class: 'md' }, renderMarkdown(r.body))] : []),
      ...(nodes.length ? [fact('About', ...nodes.map((n) => button(titleOf(d, n), () => this.onNode(n), { 'data-node': n })))] : []),
      ...(list(data.concerns).length ? [fact('Concerns', list(data.concerns).map((c) => c.replaceAll('-', ' ')).join(', '))] : []),
      ...(research.length ? [fact('Research', research.join('; '))] : []),
      ...(back && data.status !== 'superseded' && !again.length ? [fact('Comes back', back)] : []),
      ...(next ? [fact('Replaced by', button(String(next.data.title), () => this.onDecision(next.id)))] : []),
      ...(data.status === 'superseded' ? [] : [el('p', {}, button('Discuss or change it in the chat', () => this.onDiscuss(r), { 'data-discuss': r.id }))])));
    details.open = open;
    return el('li', {}, details);
  }

  /** Open one decision, whatever is filtered. @param {string} id */
  reveal(id) {
    if (!this.digest?.records.has(id)) return;
    /** @returns {HTMLDetailsElement | null} */
    const find = () => this.list.querySelector(`details[data-decision="${CSS.escape(id)}"]`);
    if (!find()) {
      this.search.value = '';
      this.filter.value = 'all';
      this.render();
    }
    const item = find();
    if (!item) return;
    item.open = true;
    item.scrollIntoView({ block: 'nearest' });
    item.querySelector('summary')?.focus({ preventScroll: true });
  }
}
