// @ts-check
/**
 * The node panel (VISION §6.1; design §10): everything the files say about the selected
 * node, with a button for each node it mentions. Read-only: changes go through the chat.
 */
import { obstacles } from '../../shared/frontier.js';
import { isLeaf } from '../../shared/graph.js';
import { linkedNodes } from '../../shared/links.js';
import { blockers, displayStatus, isFinished } from '../../shared/rollup.js';
import { titleOf, words } from '../digest.js';
import { el } from '../dom.js';
import { renderMarkdown } from '../markdown.js';

/** @typedef {import('../digest.js').Digest} Digest */
/** @typedef {import('../digest.js').StateRecord} StateRecord */

/** @param {unknown} v @returns {any[]} */
const list = (v) => (Array.isArray(v) ? v : []);

/** A titled part, or nothing when there is nothing in it. @param {string} title @param {(Node | string)[]} items */
const section = (title, items) => (items.length ? [el('section', {}, el('h4', {}, title), el('ul', {}, ...items.map((i) => (i instanceof HTMLLIElement ? i : el('li', {}, i)))))] : []);

/** @param {string} body */
const markdown = (body) => (body.trim() ? [el('div', { class: 'md' }, renderMarkdown(body))] : []);

export class PanelView {
  /** @param {HTMLElement} box @param {{ onOpen: (id: string) => void, onAnswer: (question: string) => void, onClose: () => void }} options */
  constructor(box, { onOpen, onAnswer, onClose }) {
    this.box = box;
    this.onOpen = onOpen;
    this.onAnswer = onAnswer;
    this.onClose = onClose;
    /** @type {string | null} */
    this.shown = null;
  }

  /** @param {Digest | null} d @param {string | null} id */
  show(d, id) {
    const n = id === null ? undefined : d?.nodes.get(id);
    this.box.hidden = !n;
    if (!d || !n) {
      this.shown = null;
      this.box.replaceChildren();
      return;
    }
    // The same node after a change of the files: keep the place and what was opened.
    const same = this.shown === n.id;
    const top = same ? this.box.scrollTop : 0;
    const opened = new Set(same ? [...this.box.querySelectorAll('details[open]')].map((x) => x.getAttribute('data-id')) : []);
    this.shown = n.id;

    const close = el('button', { type: 'button', class: 'link', 'aria-label': 'Close the panel' }, '✕');
    close.addEventListener('click', this.onClose);
    const { data } = n;
    const facts = [displayStatus(d.model, n.id), data.type, data.mode, data.level, data.owner && `owner: ${data.owner}`, data.inferred && 'inferred, not confirmed yet'].filter(Boolean).map(String);
    if (d.ready.has(n.id)) facts.push('can start now');
    if (d.criticalPath.includes(n.id)) facts.push('on the critical path');
    this.box.replaceChildren(
      el('header', {}, el('h3', {}, String(data.title ?? n.id)), el('code', {}, n.id), close),
      el('p', { class: 'facts' }, facts.join(' · ')),
      ...(data.summary ? [el('p', {}, String(data.summary))] : []),
      ...section('Waiting for', this.waiting(d, n.id)),
      ...section('Done when', list(data.done_when).map((w) => (typeof w === 'string' ? w : el('code', {}, String(w?.cmd ?? ''))))),
      ...markdown(n.body ?? ''),
      ...section('Connections', this.connections(d, n.id)),
      ...section(n.graph === 'work' ? 'Touches' : 'Work on this', linkedNodes(d.model, n.id).map((x) => this.link(d, x))),
      ...section('Parts', n.children.map((c) => el('span', {}, this.link(d, c), ` ${displayStatus(d.model, c)}`))),
      ...this.records(d, n.id),
      ...section('Concerns', this.concerns(d, n.id)),
      ...section('Code', list(data.code).map((c) => el('code', {}, String(c)))),
    );
    for (const x of this.box.querySelectorAll('details')) if (opened.has(x.getAttribute('data-id'))) x.open = true;
    this.box.scrollTop = top;
  }

  /** @param {Digest} d @param {string} id */
  link(d, id) {
    const b = el('button', { type: 'button', class: 'link', 'data-open': id }, titleOf(d, id));
    b.addEventListener('click', () => this.onOpen(id));
    return b;
  }

  /** @param {string} question */
  answer(question) {
    const b = el('button', { type: 'button', class: 'link', 'data-answer': question }, 'Answer in the Inbox');
    b.addEventListener('click', () => this.onAnswer(question));
    return b;
  }

  /** What keeps the node from starting. @param {Digest} d @param {string} id @returns {Node[]} */
  waiting(d, id) {
    if (d.nodes.get(id)?.graph !== 'work' || isFinished(d.model, id)) return [];
    const all = isLeaf(d.model, id) ? obstacles(d.model, id) : blockers(d.model, id);
    return all.flatMap((o) => {
      const through = 'on' in o && o.on !== id ? [' (through ', this.link(d, o.on), ')'] : [];
      switch (o.kind) {
        case 'dependency': return [el('span', {}, this.link(d, o.node), ' to be finished', ...through)];
        case 'question': return [el('span', {}, `an answer: ${String(d.records.get(o.question)?.data.prompt ?? o.question)}`, ...through)];
        case 'fog': return [el('span', {}, this.link(d, o.on), ' above it to be worked out')];
        case 'missing': return [el('span', {}, o.field === 'touches' ? 'the system parts it touches' : 'a way to tell it is done')];
        case 'status': return [el('span', {}, `being worked out: it is ${o.status}, not ready`)];
        default: return [];
      }
    });
  }

  /** The node's own edges, then those that point at it. @param {Digest} d @param {string} id @returns {Node[]} */
  connections(d, id) {
    const own = d.model.edges.get(id) ?? [];
    const others = [...d.model.edges.values()].flat().filter((e) => e.to === id);
    return [
      ...own.map((e) => el('span', {}, `${words(e.kind)} `, this.link(d, e.to))),
      ...others.map((e) => el('span', {}, this.link(d, e.from), ` ${words(e.kind)} this`)),
    ];
  }

  /** Questions, decisions and research about the node. @param {Digest} d @param {string} id @returns {Node[]} */
  records(d, id) {
    const data = d.nodes.get(id)?.data ?? {};
    const all = [...d.records.values()];
    /** @param {StateRecord} r @param {string} title @param {string} fact @param {(Node | string)[]} more */
    const item = (r, title, fact, more) => {
      const line = [title, el('span', { class: 'muted' }, ` ${fact}`)];
      return el('li', { 'data-record': r.id }, ...(more.length ? [el('details', { 'data-id': r.id }, el('summary', {}, ...line), ...more)] : line));
    };
    const questions = all.filter((r) => r.kind === 'question' && r.data.node === id && r.data.status === 'open');
    const decisions = all.filter((r) => r.kind === 'decision' && (list(r.data.nodes).includes(id) || list(data.decisions).includes(r.id)));
    const cited = new Set(decisions.flatMap((r) => list(r.data.research)));
    const research = all.filter((r) => r.kind === 'research' && (list(r.data.nodes).includes(id) || cited.has(r.id)));
    const today = new Date().toISOString().slice(0, 10);
    return [
      ...section('Open questions', questions.map((r) => el('li', { 'data-record': r.id }, String(r.data.prompt), el('span', { class: 'muted' }, r.data.blocking ? ' blocks this. ' : ' '), this.answer(r.id)))),
      ...section('Decisions', decisions.map((r) => item(r, String(r.data.title), String(r.data.status), [
        ...(r.data.chosen ? [el('p', {}, `Chosen: ${String(r.data.chosen)}`)] : []), ...markdown(r.body ?? '')]))),
      ...section('Research', research.map((r) => item(r, String(r.data.question), String(r.data.recheck_after ?? '9999') < today ? `stale since ${r.data.recheck_after}` : '', [
        ...markdown(r.body ?? ''),
        ...list(r.data.sources).filter((s) => /^https?:\/\//.test(String(s?.url))).map((s) => el('p', {}, el('a', { href: String(s.url), target: '_blank', rel: 'noopener noreferrer' }, String(s.title ?? s.url))))]))),
    ];
  }

  /** A tag for a whole group is one line, not one for each of its concerns. @param {Digest} d @param {string} id @returns {string[]} */
  concerns(d, id) {
    const tags = list(d.nodes.get(id)?.data.tags);
    const groups = [...new Set(d.lenses.map((l) => l.group))].filter((g) => tags.includes(g));
    return [...groups.map((g) => `All of ${g.replaceAll('-', ' ')} (tagged)`), ...d.lenses.flatMap((l) => {
      const at = l.nodes.find((x) => x.node === id);
      if (!at) return [];
      const why = [...(tags.includes(l.id) ? ['tagged'] : []), ...at.decisions.map((x) => `${String(d.records.get(x)?.data.status ?? 'decided')}: ${String(d.records.get(x)?.data.title ?? x)}`)];
      return why.length ? [`${l.title} (${why.join('; ')})`] : [];
    })];
  }
}
