// @ts-check
/**
 * The chat (VISION §6.1; design §10): beside every view, or alone at full width (`#chat`).
 * The user's messages say when they are still waiting for the agent.
 */
import { START } from '../../shared/profile.js';
import { el } from '../dom.js';
import { renderMarkdown } from '../markdown.js';

/** @typedef {{ seq?: number, ts: string, from: 'user' | 'agent', node?: string, text: string }} ChatEntry */
/** @typedef {{ type: string, node?: string, batch?: string, payload: Record<string, unknown> }} Event */

/** @param {string} id @returns {any} */
const byId = (id) => document.getElementById(id);

export class ChatView {
  /**
   * @param {{ onNode: (id: string) => void, title: (id: string) => string | null, about: () => string | null, onStart: () => void, send: (events: Event[]) => Promise<{ seqs: number[] }> }} options
   *   `title`: a node's title, null when there is no such node; `about`: the node the next message is about; `onStart`: the start form's message is in the chat; `send` throws an Error with a message for the user
   */
  constructor({ onNode, title, about, onStart, send }) {
    this.onNode = onNode;
    this.title = title;
    this.about = about;
    this.onStart = onStart;
    this.post = send;
    this.list = byId('messages');
    this.input = byId('input');
    /** entries already shown */
    this.seen = new Set();
    this.day = '';
    this.agent = { handled: Infinity, listeners: 1 };
    byId('composer').addEventListener('submit', (/** @type {SubmitEvent} */ ev) => {
      ev.preventDefault();
      this.send();
    });
    this.input.addEventListener('keydown', (/** @type {KeyboardEvent} */ ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        byId('composer').requestSubmit();
      }
    });
  }

  /** The history, in place of what is shown. @param {ChatEntry[]} entries */
  setEntries(entries) {
    this.list.replaceChildren();
    this.seen.clear();
    this.day = '';
    for (const entry of entries) this.add(entry);
  }

  /** @param {ChatEntry} entry */
  add(entry) {
    const key = entry.from === 'user' && entry.seq !== undefined ? `user#${entry.seq}` : `${entry.from}|${entry.ts}|${entry.text}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const atBottom = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    const time = new Date(entry.ts);
    const known = !Number.isNaN(time.getTime());
    const day = known ? time.toDateString() : this.day;
    if (day !== this.day) {
      this.day = day;
      const today = day === new Date().toDateString();
      this.list.append(el('li', { class: 'day' }, today ? 'Today' : time.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })));
    }
    const { node } = entry;
    const meta = el('div', { class: 'meta' }, el('span', {}, entry.from === 'agent' ? 'Agent' : 'You'));
    if (node) {
      const about = el('button', { type: 'button', class: 'link', 'data-node': node });
      about.addEventListener('click', () => this.onNode(node));
      meta.append(about);
    }
    meta.append(el('time', { datetime: entry.ts }, known ? time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''));
    const body = entry.from === 'agent' ? el('div', { class: 'md' }, renderMarkdown(String(entry.text))) : el('p', { class: 'plain' }, String(entry.text));
    this.list.append(el('li', { class: `msg msg-${entry.from}`, ...(entry.from === 'user' && entry.seq !== undefined ? { 'data-seq': String(entry.seq) } : {}) }, meta, body));
    if (entry.from === 'user' && String(entry.text).startsWith(START)) this.onStart();
    this.nameNodes();
    this.markWaiting();
    if (atBottom) this.list.scrollTop = this.list.scrollHeight;
  }

  /** The titles of the nodes that messages are about: they load later, and change. */
  nameNodes() {
    for (const b of this.list.querySelectorAll('button[data-node]')) {
      const title = this.title(b.dataset.node);
      const text = title ?? `@${b.dataset.node}`;
      if (b.textContent !== text) b.textContent = text;
      b.disabled = title === null;
    }
  }

  /** @param {{ handled: number, listeners: number }} agent */
  setAgent(agent) {
    this.agent = agent;
    this.markWaiting();
  }

  /** Mark the messages the agent hasn't finished with (it acknowledges a batch when done). */
  markWaiting() {
    const { handled, listeners } = this.agent;
    for (const m of this.list.querySelectorAll('.msg-user[data-seq]')) {
      const waits = Number(m.dataset.seq) > handled;
      const mark = m.querySelector('.waits');
      const text = listeners > 0 ? 'with the agent' : 'waiting for the agent';
      if (!waits) mark?.remove();
      else if (!mark) m.querySelector('.meta').append(el('span', { class: 'waits' }, text));
      else if (mark.textContent !== text) mark.textContent = text;
    }
  }

  /** Start a message for the user to finish; what they had written stays. @param {string} text */
  draft(text) {
    this.input.value = this.input.value.trim() ? `${this.input.value.trimEnd()}\n\n${text}` : text;
    this.input.focus();
    this.input.setSelectionRange(this.input.value.length, this.input.value.length);
  }

  async send() {
    const text = this.input.value.trim();
    if (!text) return;
    const button = byId('send');
    if (button.disabled) return;
    const error = byId('send-error');
    button.disabled = true;
    error.textContent = '';
    const node = this.about();
    const about = node ? { node } : {};
    try {
      const { seqs } = await this.post([{ type: 'chat', ...about, payload: { text } }]);
      this.input.value = '';
      // The stream shows it too; this covers a send while the stream is reconnecting.
      this.add({ seq: seqs[0], ts: new Date().toISOString(), from: 'user', ...about, text });
    } catch (err) {
      error.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      button.disabled = false;
      this.input.focus();
    }
  }
}
