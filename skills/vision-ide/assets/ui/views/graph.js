// @ts-check
/**
 * The system map and the work graph (design §10): one level at a time, drilled into with
 * the breadcrumb as the way back, or opened in place.
 *
 * state → makeModel → liftView (shared/) → ELK in a Web Worker → SVG (graph/draw.js).
 */
import { lineage, makeModel } from '../../shared/graph.js';
import { liftView } from '../../shared/lift.js';
import { displayStatus } from '../../shared/rollup.js';
import { el } from '../dom.js';
import { Drawing, headerWidth } from '../graph/draw.js';
import { readLayout, toElk } from '../graph/elk-graph.js';

/** @typedef {import('../../shared/graph.js').Model} Model */
/** @typedef {import('../../shared/graph.js').Edge} Edge */
/** @typedef {import('../../shared/lift.js').View} View */
/** @typedef {import('../graph/draw.js').NodeInfo} NodeInfo */
/** @typedef {'system' | 'work'} Graph */
/** @typedef {{ nodes: any[], records: any[] }} State */

const NAMES = { system: 'System map', work: 'Work graph' };
/** Work flows left to right; the system map is read from the top (design §10). */
const DIRECTIONS = /** @type {const} */ ({ system: 'DOWN', work: 'RIGHT' });

/** @type {Record<string, string>} edge kinds as words between two titles */
const WORDS = { 'depends-on': 'depends on', 'reads-writes': 'reads and writes', emits: 'emits to', 'deploys-to': 'deploys to' };
const words = (/** @type {string} */ kind) => WORDS[kind] ?? kind;

/** @param {string} id @returns {any} */
const byId = (id) => document.getElementById(id);

export class GraphView {
  /** @param {{ onSelect: (id: string) => void }} options */
  constructor({ onSelect }) {
    // elk-api.js is a plain script and sets the global. The worker takes about 0.1 s to
    // start, so it starts now, with an empty layout, rather than at the first drawing.
    const ELK = /** @type {any} */ (globalThis).ELK;
    this.elk = new ELK({ workerUrl: '/vendor/elkjs/elk-worker.min.js' });
    this.elk.layout({ id: 'warm-up', children: [], edges: [] }).catch(() => {});
    /** @type {Model | null} */
    this.model = null;
    /** @type {Map<string, number>} open questions by node */
    this.questions = new Map();
    /** @type {Graph} */
    this.graph = 'system';
    /** @type {string | null} */
    this.root = null;
    this.visible = false;
    /** @type {Set<string>} nodes opened in place, in either graph */
    this.expanded = new Set();
    /** @type {string | null} */
    this.selected = null;
    this.request = 0;
    this.drawing = new Drawing(byId('graph-canvas'), {
      onSelect,
      onToggle: (id) => {
        if (!this.expanded.delete(id)) this.expanded.add(id);
        this.render({ reveal: id });
      },
      onDrill: (id) => {
        this.focusCrumb = true;
        location.hash = `${this.graph}/${id}`;
      },
      onStub: (id) => this.goTo(id),
      onEdge: (route) => this.showEdges(route.line.edges, 'implied' in route.line ? route.line.implied : []),
    });
  }

  /** @param {State} state */
  setState(state) {
    this.model = makeModel(state.nodes, state.records);
    this.questions = new Map();
    for (const r of state.records) {
      if (r.kind === 'question' && r.data.status === 'open') this.questions.set(r.data.node, (this.questions.get(r.data.node) ?? 0) + 1);
    }
    this.render();
  }

  /** @param {Graph} graph @param {string | null} root */
  show(graph, root) {
    this.graph = graph;
    this.root = root;
    this.visible = true;
    this.render();
  }

  /** @param {string | null} id */
  select(id) {
    this.selected = id;
    this.drawing.select(id);
  }

  /** Open the level a node is on, and show it there. @param {string} id */
  goTo(id) {
    const parent = this.model?.nodes.get(id)?.parent;
    this.target = id;
    const hash = parent ? `#${this.graph}/${parent}` : `#${this.graph}`;
    if (location.hash === hash) this.render();
    else location.hash = hash;
  }

  /** @param {string} id @returns {string} */
  title(id) {
    return String(this.model?.nodes.get(id)?.data.title ?? id);
  }

  /** @param {Model} model @param {string} id @returns {NodeInfo} */
  info(model, id) {
    const parts = model.nodes.get(id)?.children.length ?? 0;
    const status = displayStatus(model, id);
    const questions = this.questions.get(id) ?? 0;
    const meta = [status, ...(parts ? [`${parts} part${parts > 1 ? 's' : ''}`] : []), ...(questions ? [`${questions} question${questions > 1 ? 's' : ''}`] : [])].join(' · ');
    return { title: this.title(id), status, meta, parts, expanded: parts > 0 && this.expanded.has(id) };
  }

  /** @param {{ reveal?: string }} [options] */
  async render({ reveal } = {}) {
    const { model, graph } = this;
    if (!model || !this.visible) return;
    const mine = ++this.request;
    const at = this.root === null ? undefined : model.nodes.get(this.root);
    const root = at?.graph === graph ? at.id : null; // a deleted or mistyped node: the whole graph
    byId('graph-title').textContent = NAMES[graph];
    this.crumbs(model, root);
    this.around(null, null);
    this.showEdges([], []);

    const view = liftView(model, { graph, root, expanded: this.expanded });
    if (!view.nodes.length) {
      this.drawing.clear();
      this.message(root === null ? 'Nothing here yet. Tell the agent what you want to build.' : `${this.title(root)} has no parts yet.`);
      this.moveFocus();
      return;
    }
    /** @type {Map<string, NodeInfo>} */
    const infos = new Map();
    const info = (/** @type {string} */ id) => infos.get(id) ?? infos.set(id, this.info(model, id)).get(id) ?? this.info(model, id);
    const visible = new Set(view.nodes.map((n) => n.id));
    const widthOf = (/** @type {string} */ id) => (visible.has(id) ? headerWidth(info(id)) : headerWidth({ title: `→ ${this.title(id)}` }));
    let laid;
    try {
      laid = await this.elk.layout(toElk(view, { direction: DIRECTIONS[graph], widthOf }));
    } catch (err) {
      if (mine !== this.request) return;
      console.error(err);
      this.drawing.clear();
      this.message("This level couldn't be drawn. The Outline shows everything as text.");
      return;
    }
    if (mine !== this.request) return; // a newer drawing is on its way
    this.message('');
    this.around(root, view);
    this.drawing.draw(readLayout(laid, view), { info, selected: this.selected, edgeTitle: (r) => this.sentences(r.line.edges).join('\n') });
    if (this.target && visible.has(this.target)) {
      this.drawing.reveal(this.target);
      this.drawing.focus(this.target);
      this.target = undefined;
      this.focusCrumb = false;
    } else if (reveal) this.drawing.reveal(reveal);
    this.moveFocus();
  }

  /** After drilling in, the button that was pressed is gone: go on from the breadcrumb. */
  moveFocus() {
    if (!this.focusCrumb) return;
    this.focusCrumb = false;
    byId('crumbs').querySelector('[aria-current]')?.focus();
  }

  /** @param {Model} model @param {string | null} root */
  crumbs(model, root) {
    const path = root === null ? [] : lineage(model, root).reverse();
    const steps = [{ href: `#${this.graph}`, text: NAMES[this.graph] }, ...path.map((id) => ({ href: `#${this.graph}/${id}`, text: this.title(id) }))];
    byId('crumbs').replaceChildren(...steps.map((s, i) => el('li', {}, i === steps.length - 1
      ? el('span', { 'aria-current': 'location', tabindex: '-1' }, s.text)
      : el('a', { href: s.href }, s.text))));
  }

  /** The root's own edges: they hold for the whole view, so they are named above it. @param {string | null} root @param {View | null} view */
  around(root, view) {
    const stubs = root === null ? [] : view?.stubs.filter((s) => s.node === root) ?? [];
    byId('graph-around').hidden = stubs.length === 0;
    byId('graph-around').replaceChildren(...stubs.flatMap((s, i) => {
      const link = el('a', { href: `#${this.graph}` }, this.title(s.other));
      link.addEventListener('click', (ev) => {
        ev.preventDefault();
        this.goTo(s.other);
      });
      const kinds = s.kinds.map(words).join(', ');
      const ours = s.edges[0].from === root; // the edge is stored on the root: "depends on X"
      return [i ? '; ' : `All of ${this.title(root ?? '')}: `, ...(ours ? [`${kinds} `, link] : [link, ` ${kinds} it`])];
    }));
  }

  /** @param {Edge[]} edges @returns {string[]} */
  sentences(edges) {
    return edges.map((e) => `${this.title(e.from)} ${words(e.kind)} ${this.title(e.to)}`);
  }

  /** The stored edges a line stands for. @param {Edge[]} edges @param {Edge[]} implied */
  showEdges(edges, implied) {
    const box = byId('graph-edges');
    box.hidden = edges.length === 0;
    const list = (/** @type {Edge[]} */ es) => el('ul', {}, ...this.sentences(es).map((s) => el('li', {}, s)));
    box.replaceChildren(...(edges.length ? [el('strong', {}, 'This line stands for:'), list(edges)] : []), ...(implied.length ? ['It also covers:', list(implied)] : []));
  }

  /** @param {string} text */
  message(text) {
    byId('graph-message').textContent = text;
    byId('graph-message').hidden = !text;
  }
}
