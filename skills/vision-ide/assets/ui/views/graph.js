// @ts-check
/**
 * The system map and the work graph (design §10): one level at a time, drilled into with
 * the breadcrumb as the way back, or opened in place.
 *
 * The work graph also folds strictly sequential steps into one block, and marks what can
 * start now and the critical path (G4).
 *
 * state → makeModel → liftView, foldChains (shared/) → ELK in a Web Worker → SVG (graph/draw.js).
 */
import { foldChains } from '../../shared/chains.js';
import { criticalEdges } from '../../shared/frontier.js';
import { lineage } from '../../shared/graph.js';
import { liftView } from '../../shared/lift.js';
import { holdsAny } from '../../shared/links.js';
import { displayStatus, isFinished, statusCounts } from '../../shared/rollup.js';
import { plural, titleOf, words } from '../digest.js';
import { el } from '../dom.js';
import { Drawing, headerWidth } from '../graph/draw.js';
import { readLayout, toElk } from '../graph/elk-graph.js';

/** @typedef {import('../../shared/graph.js').Model} Model */
/** @typedef {import('../../shared/graph.js').Edge} Edge */
/** @typedef {import('../../shared/lift.js').View} View */
/** @typedef {import('../graph/draw.js').NodeInfo} NodeInfo */
/** @typedef {'system' | 'work'} Graph */
/** @typedef {import('../digest.js').Digest} Digest */

const NAMES = { system: 'System map', work: 'Work graph' };
/** Work flows left to right; the system map is read from the top (design §10). */
const DIRECTIONS = /** @type {const} */ ({ system: 'DOWN', work: 'RIGHT' });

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
    /** @type {Digest | null} */
    this.digest = null;
    /** @type {Model | null} */
    this.model = null;
    /** @type {View | null} what was last drawn, or is being laid out */
    this.view = null;
    /** @type {Graph} */
    this.graph = 'system';
    /** @type {string | null} */
    this.root = null;
    this.visible = false;
    /** @type {Set<string>} nodes opened in place, in either graph */
    this.expanded = new Set();
    /** @type {Set<string>} chains (`chain:<first step>`) shown step by step */
    this.openChains = new Set();
    /** @type {Set<string>} work leaves that can start now */
    this.ready = new Set();
    /** @type {Set<string>} */
    this.critical = new Set();
    /** @type {Set<Edge>} */
    this.criticalEdges = new Set();
    /** @type {string | null} */
    this.selected = null;
    /** @type {Set<string>} the selected node's nodes in the other graph */
    this.linked = new Set();
    /** @type {Set<string> | null} the nodes of the chosen lens */
    this.lens = null;
    for (const name of ['ready', 'critical']) {
      const button = byId(`toggle-${name}`);
      button.addEventListener('click', () => {
        const on = button.getAttribute('aria-pressed') !== 'true';
        button.setAttribute('aria-pressed', String(on));
        byId('graph-canvas').classList.toggle(`show-${name}`, on);
      });
    }
    this.request = 0;
    this.drawing = new Drawing(byId('graph-canvas'), {
      onSelect: (id) => {
        if (!id.startsWith('chain:')) {
          onSelect(id);
          return;
        }
        this.openChains.add(id);
        this.target = id.slice('chain:'.length);
        this.render();
      },
      onFold: (first) => {
        this.target = `chain:${first}`;
        this.openChains.delete(this.target);
        this.render();
      },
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

  /** @param {Digest} digest */
  setDigest(digest) {
    this.digest = digest;
    this.model = digest.model;
    this.ready = digest.ready;
    this.critical = new Set(digest.criticalPath);
    this.criticalEdges = criticalEdges(digest.model, digest.criticalPath);
    byId('toggle-ready').textContent = `Can start now (${this.ready.size})`;
    byId('toggle-critical').textContent = `Critical path (${this.critical.size})`;
    this.render();
  }

  /** @param {Graph} graph @param {string | null} root */
  show(graph, root) {
    this.graph = graph;
    this.root = root;
    this.visible = true;
    this.render();
  }

  /** @param {{ selected: string | null, linked: Set<string>, lens: Set<string> | null }} marks */
  setMarks({ selected, linked, lens }) {
    Object.assign(this, { selected, linked, lens });
    this.mark();
  }

  /** Show the selection, its links and the lens on what is drawn; nothing moves. */
  mark() {
    const { model, view } = this;
    this.drawing.select(this.shownAs(this.selected));
    byId('graph-canvas').classList.toggle('lens-on', this.lens !== null);
    if (!model || !view) return;
    const shown = new Map(view.nodes.map((n) => [n.id, n]));
    /** A closed node or a folded chain stands for all it holds. @param {Set<string>} set */
    const holds = (set) => (/** @type {string} */ id) => {
      const n = shown.get(id);
      return n?.chain ? n.chain.some((s) => set.has(s)) : n?.expanded ? set.has(id) : holdsAny(model, set, id);
    };
    this.drawing.mark('linked', holds(this.linked));
    this.drawing.mark('in-lens', holds(this.lens ?? new Set()));
  }

  /** The block that holds a step, when its chain is folded. @param {string | null} id @returns {string | null} */
  shownAs(id) {
    return this.view?.nodes.find((n) => id !== null && n.chain?.includes(id))?.id ?? id;
  }

  /** Open the level a node is on, and show it there. @param {string} id */
  goTo(id) {
    const node = this.model?.nodes.get(id);
    if (!node) return;
    this.target = id;
    if (this.visible && node.graph === this.graph && this.view?.nodes.some((n) => n.id === id || n.chain?.includes(id))) {
      this.render(); // it is on screen: stay on this level
      return;
    }
    const hash = `#${node.graph}${node.parent ? `/${node.parent}` : ''}`;
    if (location.hash === hash) this.render();
    else location.hash = hash;
  }

  /** @param {string} id @returns {string} */
  title(id) {
    return this.digest ? titleOf(this.digest, id) : id;
  }

  /** @param {Model} model @param {string} id @returns {NodeInfo} */
  info(model, id) {
    const parts = model.nodes.get(id)?.children.length ?? 0;
    const status = displayStatus(model, id);
    const expanded = parts > 0 && this.expanded.has(id);
    const can = this.under(this.ready, id);
    const meta = [status, ...(parts ? [plural(parts, 'part')] : []), ...(parts && can ? [`${can} can start`] : []), ...this.asked([id])].join(' · ');
    const fold = this.view?.unfolded?.get(`chain:${id}`)?.length;
    return {
      title: this.title(id), status, meta, parts, expanded, ...(parts ? { counts: statusCounts(model, id) } : {}), ...(fold ? { fold } : {}),
      // An open node shows its marked parts themselves.
      ready: !expanded && can > 0, critical: !expanded && this.under(this.critical, id) > 0,
    };
  }

  /** A folded chain: its ends, and where it stands. @param {Model} model @param {string[]} steps @returns {NodeInfo} */
  chainInfo(model, steps) {
    const now = steps.find((s) => !isFinished(model, s));
    const finished = steps.filter((s) => isFinished(model, s)).length;
    const status = now === undefined ? 'done' : displayStatus(model, now);
    const meta = [plural(steps.length, 'step'), ...(finished ? [`${finished} finished`] : []), ...(now ? [status] : []), ...this.asked(steps)].join(' · ');
    return {
      title: `${this.title(steps[0])} … ${this.title(steps[steps.length - 1])}`, status, meta, parts: 0, expanded: false, chain: true,
      ready: steps.some((s) => this.ready.has(s)), critical: steps.some((s) => this.critical.has(s)),
    };
  }

  /** How many of these leaves are the node or lie under it. @param {Set<string>} leaves @param {string} id */
  under(leaves, id) {
    const { model } = this;
    return model ? [...leaves].filter((l) => lineage(model, l).includes(id)).length : 0;
  }

  /** @param {string[]} ids @returns {string[]} */
  asked(ids) {
    const n = ids.reduce((sum, id) => sum + (this.digest?.questions.get(id) ?? 0), 0);
    return n ? [plural(n, 'question')] : [];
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

    byId('graph-toggles').hidden = graph !== 'work';

    const lifted = liftView(model, { graph, root, expanded: this.expanded });
    // A step someone asked to see opens its chain.
    if (this.target) for (const n of foldChains(lifted).nodes) if (n.chain?.includes(this.target)) this.openChains.add(n.id);
    const view = graph === 'work' ? foldChains(lifted, { open: this.openChains }) : lifted;
    this.view = view;
    if (!view.nodes.length) {
      this.drawing.clear();
      this.message(root === null ? 'Nothing here yet. Tell the agent what you want to build.' : `${this.title(root)} has no parts yet.`);
      this.moveFocus();
      return;
    }
    /** @type {Map<string, NodeInfo>} */
    const infos = new Map();
    const visible = new Map(view.nodes.map((n) => [n.id, n]));
    const info = (/** @type {string} */ id) => {
      const chain = visible.get(id)?.chain;
      const known = infos.get(id) ?? (chain ? this.chainInfo(model, chain) : this.info(model, id));
      infos.set(id, known);
      return known;
    };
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
    this.drawing.draw(readLayout(laid, view), {
      info, selected: this.shownAs(this.selected),
      edgeTitle: (r) => this.sentences(r.line.edges).join('\n'),
      isCritical: ({ line }) => [...line.edges, ...('implied' in line ? line.implied : [])].some((e) => this.criticalEdges.has(e)),
    });
    this.mark();
    if (this.target && visible.has(this.target)) {
      this.drawing.reveal(this.target);
      this.drawing.focus(this.target);
      this.focusCrumb = false;
    } else if (reveal) this.drawing.reveal(reveal);
    this.target = undefined;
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
