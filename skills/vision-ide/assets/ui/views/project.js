// @ts-check
/**
 * The Project view (T1.7; design §10). Without a profile it is the start form: what the
 * user wants to build and the four choices that calibrate the rest, sent as one chat
 * message; for a project that has code already, the scan and how far it is (VISION §19 H1).
 * With a profile, it shows the vision, the setup chapters, the profile and where the plan
 * stands. What the agent worked out by itself is marked until the user confirms it.
 */
import { isLeaf } from '../../shared/graph.js';
import { CHOICES, startMessage } from '../../shared/profile.js';
import { PHASES } from '../../shared/phases.js';
import { displayStatus } from '../../shared/rollup.js';
import { plural } from '../digest.js';
import { el } from '../dom.js';
import { renderMarkdown } from '../markdown.js';

/** @typedef {import('../digest.js').Digest} Digest */

/** @param {unknown} v @returns {string} */
const text = (v) => (Array.isArray(v) ? v.map(String).join(', ') : String(v));

export class ProjectView {
  /** @param {HTMLElement} box @param {{ start: (text: string) => Promise<void>, onChange: () => void, send: (events: any[]) => Promise<void> }} options  `start` throws an Error with a message for the user */
  constructor(box, { start, onChange, send }) {
    this.sendEvents = send;
    this.onChange = onChange;
    this.post = start;
    this.started = false;
    /** @type {Digest | null} */
    this.digest = null;
    this.form = this.buildForm();
    const again = el('button', { type: 'button', class: 'link' }, 'Fill in the form again');
    again.addEventListener('click', () => {
      this.started = false;
      this.render();
    });
    this.sent = el('div', { role: 'status' }, el('h3', {}, 'Sent to the agent'),
      el('p', {}, 'It drafts the profile next, then a first system map and work graph. It asks in the chat when it needs you.'), el('p', {}, again));
    this.about = el('div', { class: 'project-about' });
    this.scan = el('div', { class: 'scan' });
    box.append(this.scan, this.form, this.sent, this.about);
    this.render();
  }

  buildForm() {
    const what = /** @type {HTMLTextAreaElement} */ (el('textarea', { rows: '4', required: '', 'aria-describedby': 'start-hint', id: 'start-what' }));
    const error = el('span', { class: 'error', role: 'alert' });
    const send = /** @type {HTMLButtonElement} */ (el('button', { type: 'submit' }, 'Start'));
    const form = /** @type {HTMLFormElement} */ (el('form', { class: 'start', novalidate: '' },
      el('h3', {}, 'What do you want to build?'),
      el('p', { class: 'muted', id: 'start-hint' }, 'A sentence or two: what it is, for whom, and why. If this folder has code already, say what comes next.'),
      el('label', { class: 'visually-hidden', for: 'start-what' }, 'What you want to build'), what,
      ...CHOICES.map((c) => el('fieldset', { class: 'pick' }, el('legend', {}, c.question),
        ...[['', 'Not sure'], ...c.options].map(([value, label]) => {
          const input = el('input', { type: 'radio', name: c.field, value, ...(value ? {} : { checked: '' }) });
          return el('label', {}, input, el('span', {}, label));
        }))),
      el('p', { class: 'muted' }, 'These decide how much the agent asks and which concerns it raises. You can change them later. Where you are not sure, it recommends.'),
      el('div', { class: 'row' }, error, send)));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (send.disabled) return;
      error.textContent = '';
      if (!what.value.trim()) {
        error.textContent = 'Say in a few words what you want to build.';
        what.focus();
        return;
      }
      const picked = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));
      send.disabled = true;
      try {
        await this.post(startMessage(what.value, picked));
        this.setStarted();
      } catch (err) {
        error.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        send.disabled = false;
      }
    });
    return form;
  }

  /** The form was sent, now or before the page was loaded. */
  setStarted() {
    this.started = true;
    this.render();
  }

  /** @param {Digest} d */
  setDigest(d) {
    this.digest = d;
    this.render();
  }

  render() {
    const d = this.digest;
    const profile = d?.profile ?? null;
    const adopting = d?.setup.existing === true || Boolean(d?.setup.progress);
    this.scan.hidden = !d || !adopting;
    if (d && adopting) this.scan.replaceChildren(...this.scanning(d));
    this.form.hidden = !d || profile !== null || this.started || adopting;
    this.sent.hidden = !d || profile !== null || !this.started || adopting;
    this.about.hidden = profile === null;
    if (!d || !profile) return;
    const { data, body } = profile;
    const guessed = new Set(Array.isArray(data.inferred) ? data.inferred : []);
    const tag = (/** @type {string} */ field) => (guessed.has(field) ? [el('span', { class: 'tag' }, 'unconfirmed')] : []);
    const error = el('span', { class: 'error', role: 'alert' });
    /** @param {any[]} events */
    const send = (events) => this.sendEvents(events).catch((err) => { error.textContent = err instanceof Error ? err.message : String(err); });
    const facts = [
      ...CHOICES.flatMap((c) => {
        const pick = /** @type {HTMLSelectElement} */ (el('select', { 'aria-label': c.label, 'data-field': c.field }, ...(data[c.field] ? [] : [el('option', { value: '' }, 'Not settled yet')]), ...c.options.map(([v, label]) => el('option', { value: v }, label))));
        pick.value = data[c.field] ?? '';
        pick.addEventListener('change', () => send([{ type: 'profile-set', payload: { field: c.field, value: pick.value } }]));
        return [el('dt', {}, c.label), el('dd', {}, pick, ...tag(c.field))];
      }),
      ...[['team_size', 'People'], ['parallel_agents', 'Agents at once'], ['platforms', 'Platforms'], ['stack', 'Stack'], ['taste', 'Taste'], ['constraints', 'Constraints']]
        .flatMap(([field, label]) => (data[field] === undefined || data[field] === null ? [] : [el('dt', {}, label), el('dd', {}, text(data[field]), ...tag(field))])),
    ];
    const confirm = el('button', { type: 'button', class: 'plain', id: 'profile-confirm' }, 'All of this is right');
    confirm.addEventListener('click', () => send([{ type: 'profile-confirm', payload: {} }]));
    const change = el('button', { type: 'button', class: 'plain' }, 'Change it in the chat');
    change.addEventListener('click', this.onChange);
    this.about.replaceChildren(
      ...(body.trim() ? [el('div', { class: 'md' }, renderMarkdown(body))] : [el('p', { class: 'muted' }, 'No vision written down yet.')]),
      ...this.setup(d),
      el('h3', {}, 'Profile'),
      ...(guessed.size ? [el('p', { class: 'notice' }, 'The agent worked out what is marked unconfirmed. Correct it here, or confirm it.')] : []),
      el('dl', {}, ...facts),
      el('div', { class: 'actions' }, ...(guessed.size ? [confirm] : []), change, error),
      el('h3', {}, 'Where it stands'), el('ul', {}, ...this.standing(d)));
  }

  /** The first look at an existing project, step by step. @param {Digest} d @returns {HTMLElement[]} */
  scanning(d) {
    const { progress } = d.setup;
    const now = progress ? PHASES.findIndex((p) => p.id === progress.phase) : -1;
    return [
      el('h3', {}, progress ? 'The agent is reading your project' : 'This project exists already'),
      el('p', {}, progress ? 'Parts of the System map and the Work graph appear as they are found. What it is not sure about is marked unconfirmed or becomes a question. You can look around meanwhile.'
        : 'So there is nothing to fill in here. The agent reads it first, draws what is there, and then asks what only you can know. It starts by itself as soon as it is listening.'),
      el('ol', { class: 'phases' }, ...PHASES.map((p, i) => el('li', { ...(i < now ? { class: 'past' } : i === now ? { class: 'now', 'aria-current': 'step' } : {}) }, p.title,
        ...(i === now && progress?.step ? [el('span', { class: 'step' }, `${progress.step}${progress.of ? ` (${progress.at ?? 0} of ${progress.of})` : ''}`)] : [])))),
    ];
  }

  /** The setup questions, chapter by chapter (VISION §19 H5). @param {Digest} d @returns {HTMLElement[]} */
  setup(d) {
    const chapters = [...d.setup.chapters].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const open = chapters.filter((c) => c.status === 'open');
    if (!open.length) return [];
    const asked = (/** @type {string} */ id) => [...d.records.values()].filter((r) => r.kind === 'question' && r.data.status === 'open' && r.data.chapter === id && r.data.deferred !== true).length;
    const next = open.find((c) => asked(c.id)) ?? open[0];
    /** @param {string} label @param {string} message @param {string} className */
    const tell = (label, message, className) => {
      const b = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: className }, label));
      b.addEventListener('click', async () => {
        b.disabled = true;
        await this.post(message).catch(() => { b.disabled = false; });
      });
      return b;
    };
    return [
      el('h3', {}, `Setup questions: ${chapters.length - open.length} of ${chapters.length} chapters settled`),
      el('p', { class: 'muted' }, 'Take them whenever you like; everything is kept. Work can start on the parts whose chapter is settled.'),
      el('ol', { class: 'phases chapters' }, ...chapters.map((c) => {
        const n = asked(c.id);
        return el('li', { class: c.status === 'open' ? c === next ? 'now' : '' : 'past' }, c.title,
          el('span', { class: 'step' }, c.status === 'covered' ? 'settled' : c.status === 'left-open' ? 'left open on purpose' : n ? `${plural(n, 'question')} for you in the Inbox` : 'not asked yet'));
      })),
      el('div', { class: 'actions' }, ...(open.some((c) => asked(c.id)) ? [el('a', { href: '#inbox' }, 'Answer in the Inbox')] : [tell('Go on with the questions', "Let's go on with the setup questions.", 'main')]),
        tell('Enough: leave the rest open', 'End the setup questions here and leave the remaining chapters open.', 'plain')),
    ];
  }

  /** @param {Digest} d @returns {HTMLElement[]} */
  standing(d) {
    /** @param {string} href @param {string} label @param {string} rest */
    const line = (href, label, rest) => el('li', {}, el('a', { href }, label), `: ${rest}`);
    const leaves = [...d.nodes.values()].filter((n) => n.graph === 'work' && isLeaf(d.model, n.id));
    const parts = [...d.nodes.values()].filter((n) => n.graph === 'system').length;
    const open = [...d.records.values()].filter((r) => r.kind === 'question' && r.data.status === 'open').length;
    const guesses = [...d.nodes.values()].filter((n) => n.data.inferred === true).length;
    const done = leaves.filter((n) => displayStatus(d.model, n.id) === 'done').length;
    return [
      line('#system', 'System map', parts ? plural(parts, 'part') : 'nothing yet; the agent sketches it next'),
      line('#work', 'Work graph', leaves.length ? `${plural(leaves.length, 'piece')} of work, ${done} done; ${d.turns.you.size} need you, the agent can do ${d.turns.agent.size} now` : 'nothing yet; the agent sketches it next'),
      ...(guesses ? [line('#system', 'Not confirmed yet', `${plural(guesses, 'node')} the agent worked out from the code; open one to confirm it, or a whole area at once`)] : []),
      ...(open ? [line('#inbox', 'Inbox', `${plural(open, 'question')} for you`)] : []),
    ];
  }
}
