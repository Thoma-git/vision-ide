// @ts-check
/**
 * The Project view (T1.7; design §10). Without a profile it is the start form: what the
 * user wants to build and the four choices that calibrate the rest, sent as one chat
 * message. With one, it shows the vision, the profile and where the plan stands.
 */
import { isLeaf } from '../../shared/graph.js';
import { CHOICES, startMessage } from '../../shared/profile.js';
import { displayStatus } from '../../shared/rollup.js';
import { plural } from '../digest.js';
import { el } from '../dom.js';
import { renderMarkdown } from '../markdown.js';

/** @typedef {import('../digest.js').Digest} Digest */

/** @param {unknown} v @returns {string} */
const text = (v) => (Array.isArray(v) ? v.map(String).join(', ') : String(v));

export class ProjectView {
  /** @param {HTMLElement} box @param {{ start: (text: string) => Promise<void>, onChange: () => void }} options  `start` throws an Error with a message for the user */
  constructor(box, { start, onChange }) {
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
    box.append(this.form, this.sent, this.about);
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
    this.form.hidden = !d || profile !== null || this.started;
    this.sent.hidden = !d || profile !== null || !this.started;
    this.about.hidden = profile === null;
    if (!d || !profile) return;
    const { data, body } = profile;
    /** @type {[string, string][]} */
    const facts = [
      ...CHOICES.map((c) => /** @type {[string, string]} */ ([c.label, c.options.find(([v]) => v === data[c.field])?.[1] ?? ''])),
      ...[['team_size', 'People'], ['parallel_agents', 'Agents at once'], ['platforms', 'Platforms'], ['stack', 'Stack'], ['taste', 'Taste'], ['constraints', 'Constraints']]
        .map(([field, label]) => /** @type {[string, string]} */ ([label, data[field] === undefined || data[field] === null ? '' : text(data[field])])),
    ];
    const change = el('button', { type: 'button', class: 'plain' }, 'Change it in the chat');
    change.addEventListener('click', this.onChange);
    this.about.replaceChildren(
      ...(body.trim() ? [el('div', { class: 'md' }, renderMarkdown(body))] : [el('p', { class: 'muted' }, 'No vision written down yet.')]),
      el('h3', {}, 'Profile'),
      el('dl', {}, ...facts.filter(([, value]) => value).flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, value)])),
      el('p', {}, change),
      el('h3', {}, 'Where it stands'), el('ul', {}, ...this.standing(d)));
  }

  /** @param {Digest} d @returns {HTMLElement[]} */
  standing(d) {
    /** @param {string} href @param {string} label @param {string} rest */
    const line = (href, label, rest) => el('li', {}, el('a', { href }, label), `: ${rest}`);
    const leaves = [...d.nodes.values()].filter((n) => n.graph === 'work' && isLeaf(d.model, n.id));
    const parts = [...d.nodes.values()].filter((n) => n.graph === 'system').length;
    const open = [...d.records.values()].filter((r) => r.kind === 'question' && r.data.status === 'open').length;
    const done = leaves.filter((n) => displayStatus(d.model, n.id) === 'done').length;
    return [
      line('#system', 'System map', parts ? plural(parts, 'part') : 'nothing yet; the agent sketches it next'),
      line('#work', 'Work graph', leaves.length ? `${plural(leaves.length, 'piece')} of work, ${done} done, ${d.ready.size} can start now` : 'nothing yet; the agent sketches it next'),
      ...(open ? [line('#inbox', 'Inbox', `${plural(open, 'question')} for you`)] : []),
    ];
  }
}
