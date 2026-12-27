// @ts-check
/**
 * Both graphs as nested lists (design §10): the view for the keyboard and for levels too
 * large to draw. Every node is a button, and the arrow keys work too: up and down move,
 * right opens or goes in, left closes or goes out.
 */
import { hasFlow, turnOf } from '../../shared/flow.js';
import { displayStatus } from '../../shared/rollup.js';
import { plural } from '../digest.js';
import { el } from '../dom.js';

/** @typedef {import('../digest.js').Digest} Digest */

export class OutlineView {
  /** @param {HTMLElement} box holds `#outline-system` and `#outline-work` @param {{ onSelect: (id: string) => void }} options */
  constructor(box, { onSelect }) {
    this.box = box;
    /** @type {Digest | null} */
    this.digest = null;
    /** @type {Set<string>} */
    this.closed = new Set();
    /** @type {string | null} */
    this.selected = null;
    /** @type {Set<string>} */
    this.linked = new Set();
    /** @type {Set<string> | null} */
    this.lens = null;
    box.addEventListener('click', (ev) => {
      const target = /** @type {HTMLElement} */ (ev.target);
      const twist = target.closest('button.twist');
      const id = target.closest('li')?.dataset.id;
      if (!id) return;
      if (twist) this.toggle(id);
      else if (target.closest('button.node')) onSelect(id);
    });
    box.addEventListener('keydown', (ev) => this.onKey(ev));
  }

  /** @param {Digest} digest */
  setDigest(digest) {
    this.digest = digest;
    this.render();
  }

  render() {
    const d = this.digest;
    if (!d) return;
    // Drawing again would lose the keyboard's place.
    const active = /** @type {HTMLElement | null} */ (this.box.contains(document.activeElement) ? document.activeElement : null);
    const place = active && { id: active.closest('li')?.dataset.id ?? '', twist: active.classList.contains('twist') };
    const critical = new Set(d.criticalPath);
    /** @param {string[]} ids @returns {HTMLElement} */
    const list = (ids) => el('ul', {}, ...ids.flatMap((id) => {
      const n = d.nodes.get(id);
      if (!n) return [];
      const title = String(n.data.title ?? id);
      const status = displayStatus(d.model, id);
      const questions = d.questions.get(id);
      const open = !this.closed.has(id);
      const turn = hasFlow(d.model, id) ? turnOf(d.model, id) : null;
      return [el('li', { 'data-id': id },
        n.children.length
          ? el('button', { type: 'button', class: 'twist', 'aria-expanded': String(open), 'aria-label': `Parts of ${title}` }, open ? '▾' : '▸')
          : el('span', { class: 'twist' }),
        el('button', { type: 'button', class: 'node', 'data-id': id },
          el('span', { class: 'title' }, title),
          el('span', { class: 'status', 'data-status': status }, status),
          el('span', { class: 'id' }, id),
          ...(questions ? [el('span', { class: 'count' }, `${questions} open question${questions > 1 ? 's' : ''}`)] : []),
          ...(n.data.inferred === true ? [el('span', { class: 'mark-unconfirmed' }, 'unconfirmed')] : []),
          ...(turn && (turn.who === 'you' || turn.who === 'agent' || turn.who === 'running') ? [el('span', { class: turn.who === 'you' ? 'mark-you' : 'mark-agent' }, turn.label)] : []),
          ...(critical.has(id) ? [el('span', { class: 'mark-critical' }, 'critical path')] : []),
          ...(!open ? [el('span', { class: 'id' }, plural(n.children.length, 'part'))] : [])),
        ...(n.children.length && open ? [list(n.children)] : []))];
    }));
    for (const graph of /** @type {const} */ (['system', 'work'])) {
      const roots = d.model.roots[graph];
      this.box.querySelector(`#outline-${graph}`)?.replaceChildren(roots.length ? list(roots) : el('p', { class: 'muted' }, 'No nodes yet.'));
    }
    this.mark();
    if (place) this.button(place.id, place.twist ? 'twist' : 'node')?.focus();
  }

  /** @param {{ selected: string | null, linked: Set<string>, lens: Set<string> | null }} marks */
  setMarks({ selected, linked, lens }) {
    Object.assign(this, { selected, linked, lens });
    this.mark();
  }

  mark() {
    for (const b of /** @type {NodeListOf<HTMLElement>} */ (this.box.querySelectorAll('button.node'))) {
      const id = b.dataset.id ?? '';
      b.setAttribute('aria-pressed', String(id === this.selected));
      b.classList.toggle('linked', this.linked.has(id));
      b.classList.toggle('dim', this.lens !== null && !this.lens.has(id));
    }
  }

  /** Show a node that may lie in closed parts. @param {string} id */
  reveal(id) {
    let opened = false;
    for (let p = this.digest?.nodes.get(id)?.parent; p; p = this.digest?.nodes.get(p)?.parent) opened = this.closed.delete(p) || opened;
    if (opened) this.render();
    this.button(id)?.focus();
  }

  /** @param {string} id */
  toggle(id) {
    if (!this.closed.delete(id)) this.closed.add(id);
    this.render();
  }

  /** @param {string} id @param {string} [kind] @returns {HTMLElement | null} */
  button(id, kind = 'node') {
    return this.box.querySelector(`li[data-id="${CSS.escape(id)}"] > button.${kind}`);
  }

  /** @param {KeyboardEvent} ev */
  onKey(ev) {
    const li = /** @type {HTMLElement} */ (ev.target).closest('li');
    const id = li?.dataset.id;
    const n = id ? this.digest?.nodes.get(id) : undefined;
    if (!li || !id || !n || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const all = /** @type {HTMLElement[]} */ ([...this.box.querySelectorAll('button.node')]);
    const i = all.findIndex((b) => b.dataset.id === id);
    /** @type {HTMLElement | null | undefined} */
    let to;
    if (ev.key === 'ArrowDown') to = all[i + 1];
    else if (ev.key === 'ArrowUp') to = all[i - 1];
    else if (ev.key === 'ArrowRight') {
      if (this.closed.has(id)) this.toggle(id);
      else to = n.children.length ? all[i + 1] : null;
    } else if (ev.key === 'ArrowLeft') {
      if (n.children.length && !this.closed.has(id)) this.toggle(id);
      else to = n.parent ? this.button(n.parent) : null;
    } else return;
    ev.preventDefault();
    to?.focus();
  }
}
