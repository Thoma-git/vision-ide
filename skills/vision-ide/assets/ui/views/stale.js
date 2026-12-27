// @ts-check
/**
 * The banner for what may be out of date (`vision-ide lint`; design §5.5, §10): one line
 * that opens into the list, in words for the user, and a button that hands it to the
 * agent. Hidden, it stays away until something new turns up.
 */
import { plural, titleOf } from '../digest.js';
import { el } from '../dom.js';

/** @typedef {import('../digest.js').Digest} Digest */
/** @typedef {{ rule: string, file: string, id: string, message: string }} Finding */

const HIDDEN = 'vision-ide:stale-hidden';
/** @param {Finding} f */
const keyOf = (f) => `${f.rule}:${f.id}`;

/** @returns {string[]} */
function readHidden() {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export class StaleView {
  /**
   * @param {HTMLElement} box
   * @param {{ onNode: (id: string) => void, onDecision: (id: string) => void, onQuestion: (id: string) => void, tell: (text: string) => Promise<void> }} options
   */
  constructor(box, options) {
    this.box = box;
    this.options = options;
    /** @type {Finding[]} */
    this.findings = [];
    this.hidden = new Set(readHidden());
    this.title = el('summary', {});
    this.list = el('ul', {});
    this.error = el('span', { class: 'error', role: 'alert' });
    this.tell = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: 'plain' }, 'Ask the agent to go through them'));
    const hide = el('button', { type: 'button', class: 'plain' }, 'Hide');
    box.append(el('details', {}, this.title, this.list, el('p', {}, this.tell, ' ', hide, ' ', this.error)));
    hide.addEventListener('click', () => this.hide());
    this.tell.addEventListener('click', async () => {
      this.tell.disabled = true;
      this.error.textContent = '';
      try {
        await options.tell('Please go through what `lint` lists as out of date: fix what you can, and ask me about the rest.');
        this.hide();
      } catch (err) {
        this.error.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        this.tell.disabled = false;
      }
    });
  }

  /** @param {Finding[]} findings @param {Digest} d */
  set(findings, d) {
    this.findings = findings;
    this.title.textContent = `${plural(findings.length, 'thing')} may be out of date`;
    this.list.replaceChildren(...findings.map((f) => this.item(f, d)));
    this.box.hidden = findings.every((f) => this.hidden.has(keyOf(f)));
  }

  hide() {
    this.hidden = new Set(this.findings.map(keyOf));
    this.box.hidden = true;
    try {
      localStorage.setItem(HIDDEN, JSON.stringify([...this.hidden]));
    } catch {
      // no storage: hidden until the page is loaded again
    }
  }

  /** @param {Finding} f @param {Digest} d */
  item(f, d) {
    const data = d.records.get(f.id)?.data ?? {};
    /** @param {string} text @param {(id: string) => void} go */
    const link = (text, go) => {
      const b = el('button', { type: 'button', class: 'link' }, text);
      b.addEventListener('click', () => go(f.id));
      return b;
    };
    /** @returns {(Node | string)[]} */
    const say = () => {
      switch (f.rule) {
        case 'research-expired': return [`Research to check again: ${data.question ?? f.id}`];
        case 'question-stale': return ['Open for more than two weeks: ', link(String(data.prompt ?? f.id), this.options.onQuestion)];
        case 'decision-orphaned': return ['A decision about dropped work only: ', link(String(data.title ?? f.id), this.options.onDecision)];
        case 'decision-revisit-due': return ['A decision to look at again: ', link(String(data.title ?? f.id), this.options.onDecision)];
        case 'code-drift': return ['Its code changed since it was last updated: ', link(titleOf(d, f.id), this.options.onNode)];
        default: return [`${f.id}: ${f.message}`];
      }
    };
    return el('li', {}, ...say());
  }
}
