// @ts-check
/**
 * The node panel (VISION §6.1; design §10): everything the files say about the selected
 * node, with a button for each node it mentions. For work it leads with the node's own
 * workflow (design §16.4): where it stands, whose turn it is, why it went back, and the
 * review manual with its two answers (§16.6).
 */
import { obstacles } from '../../shared/frontier.js';
import { groupOf, hasFlow, turnOf } from '../../shared/flow.js';
import { isLeaf } from '../../shared/graph.js';
import { linkedNodes } from '../../shared/links.js';
import { blockers, displayStatus, isFinished } from '../../shared/rollup.js';
import { titleOf, words } from '../digest.js';
import { el } from '../dom.js';
import { renderMarkdown } from '../markdown.js';
import { flow } from './workflows.js';

/** @typedef {import('../digest.js').Digest} Digest */
/** @typedef {import('../digest.js').StateRecord} StateRecord */

/** @param {unknown} v @returns {any[]} */
const list = (v) => (Array.isArray(v) ? v : []);

/** A titled part, or nothing when there is nothing in it. @param {string} title @param {(Node | string)[]} items */
const section = (title, items) => (items.length ? [el('section', {}, el('h4', {}, title), el('ul', {}, ...items.map((i) => (i instanceof HTMLLIElement ? i : el('li', {}, i)))))] : []);

/** @param {string} body */
const markdown = (body) => (body.trim() ? [el('div', { class: 'md' }, renderMarkdown(body))] : []);

export class PanelView {
  /** @param {HTMLElement} box @param {{ onOpen: (id: string) => void, onAnswer: (question: string) => void, onClose: () => void, send: (events: any[]) => Promise<void> }} options */
  constructor(box, { onOpen, onAnswer, onClose, send }) {
    this.post = send;
    /** What is typed about a review, by node: a change of the files must not lose it. @type {Map<string, string>} */
    this.drafts = new Map();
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
    const typing = same && document.activeElement instanceof HTMLTextAreaElement && this.box.contains(document.activeElement) ? document.activeElement.selectionStart : null;
    const opened = new Set(same ? [...this.box.querySelectorAll('details[open]')].map((x) => x.getAttribute('data-id')) : []);
    this.shown = n.id;

    const close = el('button', { type: 'button', class: 'link', 'aria-label': 'Close the panel' }, '✕');
    close.addEventListener('click', this.onClose);
    const { data } = n;
    const facts = [displayStatus(d.model, n.id), n.graph === 'work' ? d.setup.nodeTypes[data.type]?.title ?? data.type : null, data.level, data.owner && `owner: ${data.owner}`, data.stop && 'stop point while you are away'].filter(Boolean).map(String);
    if (d.criticalPath.includes(n.id)) facts.push('on the critical path');
    this.box.replaceChildren(
      el('header', {}, el('h3', {}, String(data.title ?? n.id)), el('code', {}, n.id), close),
      el('p', { class: 'facts' }, facts.join(' · ')),
      ...(data.summary ? [el('p', {}, String(data.summary))] : []),
      ...this.unconfirmed(d, n.id),
      ...this.workflow(d, n.id),
      ...section('Waiting for', this.waiting(d, n.id)),
      ...section('Done when', list(data.done_when).map((w) => (typeof w === 'string' ? w : el('code', {}, String(w?.cmd ?? ''))))),
      ...markdown(n.body ?? ''),
      ...section('Connections', this.connections(d, n.id)),
      ...section(n.graph === 'work' ? 'Touches' : 'Work on this', linkedNodes(d.model, n.id).map((x) => this.link(d, x))),
      ...section('Parts', n.children.map((c) => el('span', {}, this.link(d, c), ` ${displayStatus(d.model, c)}`))),
      ...this.records(d, n.id),
      ...section('Concerns', this.concerns(d, n.id)),
      ...section('Documents it follows', list(data.docs).map((c) => el('code', {}, String(c)))),
      ...section('Code', list(data.code).map((c) => el('code', {}, String(c)))),
    );
    for (const x of this.box.querySelectorAll('details')) if (opened.has(x.getAttribute('data-id'))) x.open = true;
    this.box.classList.toggle('reviewing', this.box.querySelector('.review') !== null);
    if (typing !== null) {
      const area = this.box.querySelector('textarea');
      area?.focus();
      area?.setSelectionRange(typing, typing);
    }
    this.box.scrollTop = top;
  }

  /** A button that sends events, says what happened and shows a refusal. @param {string} text @param {() => any[] | null} events @param {string} [done] @param {string} [className] */
  action(text, events, done = 'Done', className = 'plain') {
    const b = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: className }, text));
    b.addEventListener('click', async () => {
      const list = events();
      if (!list) return;
      b.disabled = true;
      const error = this.box.querySelector('.panel-error');
      if (error) error.textContent = '';
      try {
        await this.post(list);
        b.textContent = done;
      } catch (err) {
        b.disabled = false;
        const now = this.box.querySelector('.panel-error');
        if (now) now.textContent = err instanceof Error ? err.message : String(err);
      }
    });
    return b;
  }

  /** @param {Digest} d @param {string} id @returns {HTMLElement[]} */
  unconfirmed(d, id) {
    /** @param {string} n @returns {number} */
    const inside = (n) => (d.nodes.get(n)?.children ?? []).reduce((sum, c) => sum + (d.nodes.get(c)?.data.inferred === true ? 1 : 0) + inside(c), 0);
    const mine = d.nodes.get(id)?.data.inferred === true;
    const others = inside(id);
    if (!mine && !others) return [];
    return [el('p', { class: 'notice' }, mine ? 'The agent worked this out from the code. Is it right?' : `${others} of its parts are not confirmed yet.`),
      el('div', { class: 'actions' },
        ...(mine ? [this.action('Yes, this is right', () => [{ type: 'node-confirm', node: id, payload: {} }])] : []),
        ...(others ? [this.action(`Confirm ${mine ? 'it and ' : ''}${others === 1 ? 'the part' : `all ${others} parts`} inside`, () => [{ type: 'node-confirm', node: id, payload: { deep: true } }])] : []))];
  }

  /** The node's workflow, and what the user can do about it. @param {Digest} d @param {string} id @returns {HTMLElement[]} */
  workflow(d, id) {
    const n = d.nodes.get(id);
    if (n?.graph !== 'work') return [];
    const error = el('p', { class: 'error panel-error', role: 'alert' });
    const grill = this.action('Grill me on this', () => [{ type: 'grill', node: id, payload: {} }], 'Asked: the questions come to the Inbox');
    const group = groupOf(d.model, id);
    const branch = group === null ? [] : [el('p', { class: 'muted' }, 'Branch ', el('code', {}, String(d.nodes.get(group)?.data.branch)), ...(group === id ? [] : [' of ', this.link(d, group)]),
      ...(/^https:\/\//.test(String(d.nodes.get(group)?.data.pr)) ? [' · ', el('a', { href: String(d.nodes.get(group)?.data.pr), target: '_blank', rel: 'noopener noreferrer' }, 'pull request')] : []))];
    if (isFinished(d.model, id)) return [...(hasFlow(d.model, id) ? [flow(turnOf(d.model, id).stages, 99)] : []), ...branch];
    if (!hasFlow(d.model, id)) return [...branch, el('div', { class: 'actions' }, grill), error];
    const t = turnOf(d.model, id);
    const stage = t.stages[t.at];
    const names = new Map(t.stages.map((s) => [s.id, s.title]));
    const chapter = d.setup.chapters.find((c) => c.id === t.why);
    const stop = n.data.stop === true;
    const edit = el('a', { href: `#workflows/${id}` }, 'Change its workflow');
    return [
      el('p', { class: 'turn-line', 'data-turn': t.who }, `${t.label}${stage ? `: ${stage.title}` : ''}${chapter ? ` (${chapter.title})` : ''}`),
      flow(t.stages, t.at),
      ...(stage && t.who !== 'shape' ? [el('details', { 'data-id': 'stage' }, el('summary', {}, `What happens in ${stage.title}`), el('p', {}, stage.do))] : []),
      ...section('Went back', list(n.data.loops).map((l) => `${names.get(l.from) ?? l.from} → ${names.get(l.to) ?? l.to}: ${l.why}`)),
      ...branch,
      ...this.review(d, id, t),
      el('div', { class: 'actions' }, ...(n.data.type === 'human-review' ? [] : [grill]),
        this.action(stop ? 'No longer a stop point' : 'Make it a stop point', () => [{ type: 'node-stop', node: id, payload: { stop: !stop } }]), edit),
      error,
    ];
  }

  /** The manual for a human review, with its two answers. @param {Digest} d @param {string} id @param {import('../../shared/flow.js').Turn} t @returns {HTMLElement[]} */
  review(d, id, t) {
    const manual = d.setup.reviews[id];
    if (d.nodes.get(id)?.data.type !== 'human-review' || manual === undefined) return [];
    const open = t.who === 'you' && t.stages[t.at]?.who === 'human';
    const why = /** @type {HTMLTextAreaElement} */ (el('textarea', { rows: '3', 'aria-label': 'What is wrong', placeholder: 'What is wrong? One line is enough; the agent asks if it needs more.' }));
    why.value = this.drafts.get(id) ?? '';
    why.addEventListener('input', () => this.drafts.set(id, why.value));
    return [el('div', { class: 'review' }, el('div', { class: 'md' }, renderMarkdown(manual)),
      ...(open ? [why, el('div', { class: 'actions' },
        this.action('Approve', () => [{ type: 'review-approve', node: id, payload: {} }], 'Approved', 'main'),
        this.action('Something is wrong', () => {
          if (why.value.trim()) return [{ type: 'review-reject', node: id, payload: { why: why.value.trim() } }];
          why.focus();
          return null;
        }, 'Sent to the agent')), el('p', { class: 'muted' }, 'Approving finishes the review. Merging into the main branch stays yours: the manual says how.')] : []))];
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
