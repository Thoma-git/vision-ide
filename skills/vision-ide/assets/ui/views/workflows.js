// @ts-check
/**
 * The Workflows tab (VISION §19 H10; design §16.4): each node type with its stages as
 * cards, and an editor for a type's workflow or for one node's own. A change is shown
 * before and after, and saved only then. It counts for stages that haven't started.
 */
import { stagesOf } from '../../shared/flow.js';
import { titleOf } from '../digest.js';
import { el } from '../dom.js';
import { whoIcon } from '../icons.js';

/** @typedef {import('../digest.js').Digest} Digest */
/** @typedef {import('../digest.js').NodeType} NodeType */
/** @typedef {import('../../shared/flow.js').Stage} Stage */
/** What is being edited: a type, or a node with stages of its own. @typedef {{ kind: 'type' | 'node', id: string, title: string, summary: string, fresh: boolean, before: Stage[], stages: Stage[], checking: boolean, error: string }} Draft */

/** @param {Stage[]} stages @param {number} [at] the current one @returns {HTMLElement} */
export const flow = (stages, at = -1) => el('ol', { class: 'flow' }, ...stages.map((s, i) => el('li', {
  ...(i < at ? { class: 'past' } : i === at ? { class: 'now', 'aria-current': 'step' } : {}), title: s.do,
}, whoIcon(s.who), s.title)));

/** @param {string} text */
const slug = (text) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'stage';

export class WorkflowsView {
  /** @param {HTMLElement} box @param {{ send: (events: any[]) => Promise<void>, discuss: (text: string) => void }} options */
  constructor(box, { send, discuss }) {
    this.post = send;
    this.discuss = discuss;
    /** @type {Digest | null} */
    this.digest = null;
    /** @type {Draft | null} */
    this.draft = null;
    this.body = el('div');
    box.append(this.body);
  }

  /** @param {Digest} d */
  setDigest(d) {
    this.digest = d;
    if (!this.draft) this.render(); // an edit under way stays as it is
  }

  /** Edit one node's own workflow. @param {string} id */
  editNode(id) {
    const d = this.digest;
    if (!d?.nodes.has(id) || (this.draft?.kind === 'node' && this.draft.id === id)) return;
    const stages = stagesOf(d.model, id);
    this.edit({ kind: 'node', id, title: titleOf(d, id), summary: '', fresh: false, before: stages });
  }

  /** @param {Omit<Draft, 'stages' | 'checking' | 'error'>} what */
  edit(what) {
    this.draft = { ...what, stages: what.before.map((s) => ({ ...s })), checking: false, error: '' };
    this.render();
    this.body.querySelector('h3')?.focus();
  }

  close() {
    this.draft = null;
    if (location.hash.startsWith('#workflows/')) location.hash = 'workflows';
    this.render();
  }

  render() {
    if (this.draft) this.body.replaceChildren(...(this.draft.checking ? this.check(this.draft) : this.editor(this.draft)));
    else if (this.digest) this.body.replaceChildren(...this.list(this.digest));
  }

  /** @param {string} text @param {() => void} act @param {string} [className] */
  button(text, act, className = 'plain') {
    const b = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: className }, text));
    b.addEventListener('click', act);
    return b;
  }

  /** @param {Digest} d @returns {HTMLElement[]} */
  list(d) {
    return [
      el('p', { class: 'muted' }, 'Every piece of work follows the steps of its type. ', whoIcon('human'), ' is you, ', whoIcon('agent'), ' is the agent. Change a workflow here, or tell the agent in your own words what should be different.'),
      ...Object.values(d.setup.nodeTypes).map((t) => el('section', { class: 'type', 'data-type': t.id },
        el('h3', {}, t.title, ...(t.source === 'project' ? [el('span', { class: 'tag' }, t.replaces ? 'changed in this project' : 'your own')] : [])),
        el('p', { class: 'muted' }, t.summary), flow(t.stages),
        el('div', { class: 'actions' },
          this.button('Edit', () => this.edit({ kind: 'type', id: t.id, title: t.title, summary: t.summary, fresh: false, before: t.stages })),
          this.button('Tell the agent what to change', () => this.discuss(`About the workflow “${t.title}”: `)),
          ...(t.source === 'project' && t.replaces ? [this.button('Back to the original', () => this.reset(t.id))] : [])))),
      this.button('New type of work', () => this.edit({ kind: 'type', id: '', title: '', summary: '', fresh: true, before: [] })),
      el('p', { class: 'error', role: 'alert' }),
    ];
  }

  /** @param {string} id */
  async reset(id) {
    try {
      await this.post([{ type: 'node-type-reset', payload: { id } }]);
    } catch (err) {
      const box = this.body.querySelector('.error');
      if (box) box.textContent = err instanceof Error ? err.message : String(err);
    }
  }

  /** @param {Draft} draft @returns {HTMLElement[]} */
  editor(draft) {
    /** @param {string} label @param {string} value @param {(v: string) => void} set */
    const text = (label, value, set) => {
      const input = /** @type {HTMLInputElement} */ (el('input', { type: 'text', value }));
      input.addEventListener('input', () => set(input.value));
      return el('label', {}, `${label} `, input);
    };
    const change = (/** @type {() => void} */ act) => () => {
      act();
      this.render();
    };
    const { stages } = draft;
    const cards = stages.map((s, i) => {
      const who = /** @type {HTMLSelectElement} */ (el('select', {}, el('option', { value: 'agent' }, 'the agent'), el('option', { value: 'human' }, 'you')));
      who.value = s.who;
      who.addEventListener('change', () => { s.who = who.value === 'human' ? 'human' : 'agent'; });
      const instructions = /** @type {HTMLTextAreaElement} */ (el('textarea', { rows: '3', 'aria-label': `What happens in ${s.title || `step ${i + 1}`}`, placeholder: 'What happens in this step' }));
      instructions.value = s.do;
      instructions.addEventListener('input', () => { s.do = instructions.value; });
      const back = /** @type {HTMLSelectElement} */ (el('select', {}, el('option', { value: '' }, i ? `back to ${stages[i - 1].title || 'the step before'}` : 'start again'),
        ...stages.slice(0, i + 1).map((b) => el('option', { value: b.id }, `back to ${b.title}`))));
      back.value = stages.slice(0, i + 1).some((b) => b.id === s.on_fail) ? s.on_fail ?? '' : '';
      back.addEventListener('change', () => {
        if (back.value) s.on_fail = back.value;
        else delete s.on_fail;
      });
      const early = /** @type {HTMLInputElement} */ (el('input', { type: 'checkbox', ...(s.early ? { checked: '' } : {}) }));
      early.addEventListener('change', () => {
        if (early.checked) s.early = true;
        else delete s.early;
      });
      const move = (/** @type {number} */ to) => change(() => stages.splice(to, 0, ...stages.splice(i, 1)));
      const small = (/** @type {string} */ sign, /** @type {string} */ label, /** @type {() => void} */ act, /** @type {boolean} */ off) => {
        const b = this.button(sign, act);
        b.setAttribute('aria-label', `${label} ${s.title}`);
        b.title = label;
        b.disabled = off;
        return b;
      };
      return el('div', { class: 'stage-edit', 'data-stage': s.id },
        el('div', { class: 'line' }, text('Step', s.title, (v) => { s.title = v; }), el('label', {}, 'done by ', who),
          el('span', { class: 'move' }, small('↑', 'Move up', move(i - 1), i === 0), small('↓', 'Move down', move(i + 1), i === stages.length - 1), small('✕', 'Remove', change(() => stages.splice(i, 1)), stages.length === 1))),
        instructions,
        el('div', { class: 'line' }, el('label', {}, 'If it fails: ', back), el('label', {}, early, ' may start before the work it depends on is done')));
    });
    return [
      el('h3', { tabindex: '-1' }, draft.fresh ? 'New type of work' : draft.kind === 'node' ? `The workflow of “${draft.title}” only` : `The workflow “${draft.title}”`),
      ...(draft.kind === 'type' ? [el('div', { class: 'stage-edit' }, el('div', { class: 'line' }, text('Name', draft.title, (v) => { draft.title = v; }), text('What it is for', draft.summary, (v) => { draft.summary = v; })))] : []),
      ...cards,
      el('div', { class: 'actions' },
        this.button('Add a step', change(() => stages.push({ id: '', title: '', who: 'agent', do: '' })))),
      el('p', { class: 'error', role: 'alert' }, draft.error),
      el('div', { class: 'actions' }, this.button('Look at the change', () => this.toCheck(draft), 'main'), this.button('Cancel', () => this.close()),
        ...(draft.kind === 'node' && Array.isArray(this.digest?.nodes.get(draft.id)?.data.stages) ? [this.button("Use the type's workflow again", () => this.save(draft, null))] : [])),
    ];
  }

  /** @param {Draft} draft */
  toCheck(draft) {
    const bad = draft.kind === 'type' && (!draft.title.trim() || !draft.summary.trim()) ? 'Give it a name, and say what it is for.'
      : draft.stages.some((s) => !s.title.trim() || !s.do.trim()) ? 'Every step needs a name, and a line about what happens in it.'
        : draft.stages.some((s) => s.title.trim().length > 24) ? 'Keep the names of the steps under 25 characters.' : '';
    draft.error = bad;
    if (!bad) {
      // A new step gets its id from its name; the others keep theirs, so nodes keep their place.
      for (const s of draft.stages) {
        s.title = s.title.trim();
        if (s.id) continue;
        const stem = slug(s.title);
        s.id = stem;
        for (let n = 2; draft.stages.some((x) => x !== s && x.id === s.id); n++) s.id = `${stem}-${n}`;
      }
      draft.stages.forEach((s, i) => {
        if (s.on_fail && !draft.stages.slice(0, i + 1).some((b) => b.id === s.on_fail)) delete s.on_fail;
      });
      draft.checking = true;
    }
    this.render();
  }

  /** Before and after, then save. @param {Draft} draft @returns {HTMLElement[]} */
  check(draft) {
    const edited = draft.stages.filter((s) => {
      const old = draft.before.find((b) => b.id === s.id);
      return old && old.title === s.title && (old.do !== s.do || (old.on_fail ?? '') !== (s.on_fail ?? '') || Boolean(old.early) !== Boolean(s.early));
    });
    return [
      el('h3', { tabindex: '-1' }, `Change “${draft.title}”?`),
      el('div', { class: 'compare' }, ...(draft.before.length ? [el('span', { class: 'muted' }, 'Before'), flow(draft.before)] : []), el('span', { class: 'muted' }, 'After'), flow(draft.stages)),
      ...(edited.length ? [el('p', {}, `Also changed inside: ${edited.map((s) => s.title).join(', ')}.`)] : []),
      el('p', { class: 'muted' }, draft.kind === 'node' ? 'Only this node changes. Steps that are done stay done.' : 'It counts for all work of this type, for the steps that have not started yet.'),
      el('p', { class: 'error', role: 'alert' }, draft.error),
      el('div', { class: 'actions' }, this.button('Save', () => this.save(draft, draft.stages), 'main'), this.button('Go on editing', () => {
        draft.checking = false;
        this.render();
      }), this.button('Cancel', () => this.close())),
    ];
  }

  /** @param {Draft} draft @param {Stage[] | null} stages */
  async save(draft, stages) {
    const taken = Object.keys(this.digest?.setup.nodeTypes ?? {});
    let id = draft.id || slug(draft.title);
    if (draft.fresh && taken.includes(id)) id = `${id.slice(0, 36)}-own`;
    try {
      await this.post([draft.kind === 'node' ? { type: 'node-stages', node: draft.id, payload: { stages } }
        : { type: 'node-type-save', payload: { type: { id, title: draft.title.trim(), summary: draft.summary.trim(), stages } } }]);
      this.close();
    } catch (err) {
      draft.error = err instanceof Error ? err.message : String(err);
      this.render();
    }
  }
}
