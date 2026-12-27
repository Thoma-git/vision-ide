// @ts-check
/**
 * Draw a layout as SVG (design §10). A node keeps its element from one layout to the next
 * and only its transform and size change, so CSS moves it to its new place. Lines have no
 * meaningful in-between, so they are drawn anew and fade in.
 *
 * Each node is a group with up to three buttons next to each other: the node itself
 * (select), expand or collapse, and drill in.
 */
import { svg } from '../dom.js';
import { WHO } from '../icons.js';
import { HEADER, STUB_HEIGHT } from './elk-graph.js';

/** @typedef {import('./elk-graph.js').Layout} Layout */
/** @typedef {import('./elk-graph.js').Route} Route */
/** @typedef {import('./elk-graph.js').Point} Point */

/**
 * What a node shows. `counts`: how many parts have each status, for the bar; `fold`: the
 * steps of the open chain it starts; `chain`: it is a folded chain.
 * @typedef {{ title: string, status: string, meta: string, parts: number, expanded: boolean, counts?: Record<string, number>,
 *   fold?: number, chain?: boolean, critical?: boolean, unconfirmed?: boolean, turn?: Turn }} NodeInfo
 */

/**
 * Whose turn it is (VISION §19 H9): a leaf's stages and what happens next, or how many
 * parts wait for whom. `tone` colours the node.
 * @typedef {object} Turn
 * @property {'you' | 'agent' | 'running' | 'waiting' | 'shape' | 'finished'} tone
 * @property {string} label
 * @property {{ who: 'human' | 'agent', title: string }[]} stages
 * @property {number} at
 */

/**
 * @typedef {object} Handlers
 * @property {(id: string) => void} onSelect
 * @property {(id: string) => void} onToggle   expand or collapse in place
 * @property {(id: string) => void} onDrill
 * @property {(id: string) => void} onFold     fold the open chain that starts here
 * @property {(other: string) => void} onStub  the end outside the view was chosen
 * @property {(route: Route) => void} onEdge
 */

const FONT = '600 13px system-ui, -apple-system, "Segoe UI", sans-serif';
const TEXT_X = 14;
const TOOL = 24;
/** The bar shows these in this order, most settled first. */
const BAR = ['done', 'review', 'in-progress', 'ready', 'blocked', 'specified', 'sketched', 'fog', 'dropped', 'out-of-scope'];
const MIN_WIDTH = 120;
const MAX_WIDTH = 260;
/** Below this the text is hard to read; the canvas scrolls instead. */
const MIN_SCALE = 0.7;

const ICONS = { expand: 'M7 12h10M12 7v10', collapse: 'M7 12h10', drill: 'M9 7h8v8M17 7L7 17', fold: 'M5 8l4 4-4 4M19 8l-4 4 4 4' };

const context = document.createElement('canvas').getContext('2d');
/** @param {string} text */
function measure(text) {
  if (!context) return text.length * 7.5;
  context.font = FONT;
  return context.measureText(text).width;
}

/** @param {string} text @param {number} room */
function clip(text, room) {
  if (measure(text) <= room) return text;
  let end = text.length;
  while (end > 1 && measure(`${text.slice(0, end)}…`) > room) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

const STAGE = 20;
/** @param {string} label */
const turnWidth = (label) => measure(label) * 0.88;

/** The room a node's buttons take. @param {{ parts?: number, fold?: number }} info */
const toolsWidth = ({ parts, fold }) => (parts ? 2 * TOOL + 8 : fold ? TOOL + 8 : 0);

/** @param {{ title: string, meta?: string, parts?: number, fold?: number, turn?: Turn }} info */
export function headerWidth({ title, meta = '', parts, fold, turn }) {
  const text = Math.max(measure(title), measure(meta) * 0.88) + toolsWidth({ parts, fold });
  const last = turn ? turn.stages.length * STAGE + 8 + turnWidth(turn.label) : 0;
  return Math.ceil(Math.max(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, text + 2 * TEXT_X)), last + 2 * TEXT_X));
}

/** @param {number} x @param {number} y */
const at = (x, y) => `translate(${x}px, ${y}px)`;

/** A right-angled path with rounded corners. @param {Point[]} points */
function pathOf(points) {
  const [first, ...rest] = points;
  let d = `M${first.x},${first.y}`;
  rest.forEach((p, i) => {
    const before = points[i];
    const next = rest[i + 1];
    if (!next) {
      d += `L${p.x},${p.y}`;
      return;
    }
    /** @param {Point} to a point up to 6 px from the corner towards `to` */
    const near = (to) => {
      const length = Math.hypot(to.x - p.x, to.y - p.y) || 1;
      const r = Math.min(6, length / 2) / length;
      return `${p.x + (to.x - p.x) * r},${p.y + (to.y - p.y) * r}`;
    };
    d += `L${near(before)}Q${p.x},${p.y} ${near(next)}`;
  });
  return d;
}

/** A button in the drawing, for the mouse and the keyboard. @param {SVGElement} g @param {() => void} act */
function button(g, act) {
  g.setAttribute('role', 'button');
  g.setAttribute('tabindex', '0');
  g.addEventListener('click', act);
  g.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    ev.preventDefault();
    act();
  });
  return g;
}

/** @param {string} name */
const tool = (name) => svg('g', { class: `g-tool g-${name}` }, svg('rect', { width: String(TOOL), height: String(TOOL) }), svg('path', {}), svg('title'));

export class Drawing {
  /** @param {HTMLElement} canvas @param {Handlers} handlers */
  constructor(canvas, handlers) {
    this.canvas = canvas;
    this.handlers = handlers;
    this.nodeLayer = svg('g');
    this.edgeLayer = svg('g');
    this.borderLayer = svg('g');
    const arrow = svg('marker', { id: 'g-arrow', viewBox: '0 0 8 8', refX: '7', refY: '4', markerWidth: '8', markerHeight: '8', markerUnits: 'userSpaceOnUse', orient: 'auto' }, svg('path', { d: 'M0,0L8,4L0,8z' }));
    this.svg = svg('svg', { role: 'group', 'aria-labelledby': 'graph-title' }, svg('defs', {}, arrow), this.nodeLayer, this.edgeLayer, this.borderLayer);
    canvas.append(this.svg);
    /** @type {Map<string, SVGElement>} */
    this.elements = new Map();
    /** @type {Layout | null} */
    this.layout = null;
    new ResizeObserver(() => this.fit()).observe(canvas);
  }

  /**
   * @param {Layout} layout
   * @param {{ info: (id: string) => NodeInfo, edgeTitle: (route: Route) => string, isCritical: (route: Route) => boolean, selected: string | null }} options
   */
  draw(layout, { info, edgeTitle, isCritical, selected }) {
    this.layout = layout;
    for (const [id, g] of this.elements) {
      if (layout.nodes.has(id)) continue;
      g.remove();
      this.elements.delete(id);
    }
    // Parents come before their children, so children are painted on top. Elements already in
    // the right order aren't touched: moving one would cancel its animation and its focus.
    let next = this.nodeLayer.firstChild;
    for (const [id, box] of layout.nodes) {
      const g = this.elements.get(id) ?? this.create(id);
      if (g === next) next = next.nextSibling;
      else this.nodeLayer.insertBefore(g, next);
      this.update(g, box, info(id));
    }
    this.edgeLayer.replaceChildren(...layout.routes.map((r) => this.edge(r, edgeTitle(r), isCritical(r))));
    this.borderLayer.replaceChildren(...layout.border.map((b) => {
      const { title } = info(b.other);
      const text = b.direction === 'in' ? `${title} →` : `→ ${title}`;
      const g = svg('g', { class: 'g-border fresh', 'data-other': b.other, 'data-direction': b.direction, 'aria-label': `Outside this view: ${title}. Go there` },
        svg('rect', { width: String(b.width), height: String(b.height) }),
        svg('text', { x: String(b.width / 2), y: String(STUB_HEIGHT / 2 + 4), 'text-anchor': 'middle' }, clip(text, b.width - 12)),
        svg('title', {}, `Outside this view: ${title}`));
      g.style.transform = at(b.x, b.y);
      return button(g, () => this.handlers.onStub(b.other));
    }));
    this.select(selected);
    this.svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    this.fit();
  }

  clear() {
    this.draw({ width: 0, height: 0, nodes: new Map(), border: [], routes: [] }, { info: () => ({ title: '', status: '', meta: '', parts: 0, expanded: false }), edgeTitle: () => '', isCritical: () => false, selected: null });
  }

  /** @param {string} id */
  create(id) {
    const g = svg('g', { class: 'g-node fresh', 'data-id': id },
      svg('rect', { class: 'box' }),
      svg('rect', { class: 'bar', x: '5', y: '10', width: '3', height: String(HEADER - 20), rx: '1.5' }),
      button(svg('g', { class: 'g-main' }, svg('rect', { class: 'hit' }), svg('text', { class: 'name', x: String(TEXT_X), y: '21' }), svg('text', { class: 'meta', x: String(TEXT_X), y: '37' }), svg('title')), () => this.handlers.onSelect(id)));
    // Once it has faded in, so moving it later doesn't fade it again.
    g.addEventListener('animationend', () => g.classList.remove('fresh'), { once: true });
    this.elements.set(id, g);
    return g;
  }

  /** @param {SVGElement} g @param {import('./elk-graph.js').Box} box @param {NodeInfo} info */
  update(g, box, info) {
    const id = String(g.dataset.id);
    const find = (/** @type {string} */ selector) => /** @type {SVGElement | null} */ (g.querySelector(`:scope > ${selector}`));
    g.style.transform = at(box.x, box.y);
    g.dataset.status = info.status;
    g.classList.toggle('open', info.expanded);
    g.classList.toggle('chain', info.chain === true);
    g.classList.toggle('unconfirmed', info.unconfirmed === true);
    if (info.turn) g.dataset.turn = info.turn.tone;
    else delete g.dataset.turn;
    g.classList.toggle('critical', info.critical === true);
    for (const rect of /** @type {NodeListOf<SVGElement>} */ (g.querySelectorAll('.box, .hit'))) {
      rect.style.width = `${box.width}px`;
      rect.style.height = `${box.height}px`;
    }
    const main = /** @type {SVGElement} */ (find('.g-main'));
    const room = box.width - 2 * TEXT_X - toolsWidth(info);
    main.setAttribute('aria-label', `${info.chain ? 'Show the steps: ' : ''}${info.title}, ${info.meta}${info.turn ? `, ${info.turn.label}` : ''}${info.critical ? ', on the critical path' : ''}`);
    /** @type {Element} */ (main.querySelector('.name')).textContent = clip(info.title, room);
    /** @type {Element} */ (main.querySelector('.meta')).textContent = clip(info.meta, room / 0.88);
    /** @type {Element} */ (main.querySelector('title')).textContent = [
      info.chain ? `${info.title}: click to show the steps` : `${info.title} (${id})`, info.meta,
      ...(info.critical ? ['On the critical path'] : []),
      ...(info.counts ? [`Parts: ${BAR.filter((s) => info.counts?.[s]).map((s) => `${info.counts?.[s]} ${s}`).join(', ')}`] : []),
    ].join('\n');
    find('.g-turn')?.remove();
    if (info.turn) main.before(this.turn(info.turn));
    find('.g-bar')?.remove();
    if (info.counts) main.before(this.bar(info.counts, headerWidth(info) - 2 * TEXT_X));

    const tools = info.parts ? [
      { name: 'toggle', act: () => this.handlers.onToggle(id), icon: info.expanded ? ICONS.collapse : ICONS.expand, label: `${info.expanded ? 'Collapse' : 'Expand'} ${info.title}`, x: box.width - 2 * TOOL - 6 },
      { name: 'drill', act: () => this.handlers.onDrill(id), icon: ICONS.drill, label: `Open ${info.title}`, x: box.width - TOOL - 6 },
    ] : info.fold ? [
      { name: 'fold', act: () => this.handlers.onFold(id), icon: ICONS.fold, label: `Fold these ${info.fold} steps into one block`, x: box.width - TOOL - 6 },
    ] : [];
    for (const name of ['toggle', 'drill', 'fold']) if (!tools.some((t) => t.name === name)) find(`.g-${name}`)?.remove();
    for (const t of tools) {
      let node = find(`.g-${t.name}`);
      if (!node) g.append(node = button(tool(t.name), t.act));
      node.style.transform = at(t.x, (HEADER - TOOL) / 2);
      node.setAttribute('aria-label', t.label);
      /** @type {Element} */ (node.querySelector('path')).setAttribute('d', t.icon);
      /** @type {Element} */ (node.querySelector('title')).textContent = t.label;
    }
    find('.g-toggle')?.setAttribute('aria-expanded', String(info.expanded));
  }

  /** The stages, the current one filled, and in words whose turn it is. @param {Turn} turn */
  turn({ stages, at: now, label }) {
    return svg('g', { class: 'g-turn' }, ...stages.map((s, i) => {
      const g = svg('g', { class: `g-stage ${s.who}${i < now ? ' past' : i === now ? ' now' : ''}` },
        svg('rect', { width: String(STAGE - 3), height: '17', rx: '4' }), svg('path', { d: WHO[s.who], 'fill-rule': 'evenodd', transform: 'translate(3 3) scale(.69)' }),
        svg('title', {}, `${s.title} (${s.who === 'human' ? 'you' : 'agent'})${i < now ? ': done' : i === now ? ': now' : ''}`));
      g.style.transform = at(TEXT_X + i * STAGE, HEADER - 2);
      return g;
    }), svg('text', { class: 'turn', x: String(TEXT_X + stages.length * STAGE + (stages.length ? 5 : 0)), y: String(HEADER + 11) }, label));
  }

  /** The parts' statuses as one stacked bar. @param {Record<string, number>} counts @param {number} width */
  bar(counts, width) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    let x = TEXT_X;
    return svg('g', { class: 'g-bar' }, ...BAR.filter((s) => counts[s]).map((s) => {
      const w = (width * counts[s]) / total;
      const part = svg('rect', { x: String(x), y: String(HEADER - 6), width: String(Math.max(1, w - 1)), height: '3', 'data-status': s, 'data-count': String(counts[s]) });
      x += w;
      return part;
    }));
  }

  /** @param {Route} route @param {string} title @param {boolean} critical */
  edge(route, title, critical) {
    const { line, stub, points, label } = route;
    const d = pathOf(points);
    const kind = line.kinds.every((k) => k === 'informs') ? ' soft' : !stub && 'derived' in line && line.derived ? ' derived' : '';
    /** @type {Record<string, string>} */
    const ends = 'source' in line ? { 'data-source': line.source, 'data-target': line.target } : { 'data-node': line.node, 'data-other': line.other };
    const g = svg('g', { class: `g-edge fresh${kind}${critical ? ' critical' : ''}`, ...ends },
      svg('path', { class: 'wide', d }), svg('path', { class: 'stroke', d, 'marker-end': 'url(#g-arrow)' }),
      ...(label ? [svg('text', { x: String(label.x + label.width / 2), y: String(label.y + 12), 'text-anchor': 'middle' }, label.text)] : []),
      svg('title', {}, critical ? `${title}\nOn the critical path` : title));
    g.addEventListener('click', () => {
      for (const e of this.edgeLayer.querySelectorAll('.picked')) e.classList.remove('picked');
      g.classList.add('picked');
      this.handlers.onEdge(route);
    });
    return g;
  }

  /** @param {string | null} id */
  select(id) {
    for (const [key, g] of this.elements) {
      g.classList.toggle('selected', key === id);
      g.querySelector('.g-main')?.setAttribute('aria-pressed', String(key === id));
    }
  }

  /** @param {string} name a class @param {(id: string) => boolean} test */
  mark(name, test) {
    for (const [id, g] of this.elements) g.classList.toggle(name, test(id));
  }

  /** Shrink a drawing that is a little too wide; a wider one scrolls. */
  fit() {
    if (!this.layout) return;
    const { width, height } = this.layout;
    const room = this.canvas.clientWidth - 8;
    if (room <= 0) return; // hidden
    const scale = width > room ? Math.max(MIN_SCALE, room / width) : 1;
    this.scale = scale;
    this.svg.setAttribute('width', String(width * scale));
    this.svg.setAttribute('height', String(height * scale));
  }

  /** Scroll to a node that lies outside the visible part, at its new place. @param {string} id */
  reveal(id) {
    const box = this.layout?.nodes.get(id);
    if (!box) return;
    const scale = this.scale ?? 1;
    const c = this.canvas;
    const [left, top] = [box.x * scale, box.y * scale];
    if (left < c.scrollLeft || left + Math.min(box.width * scale, c.clientWidth) > c.scrollLeft + c.clientWidth) c.scrollLeft = left - 20;
    if (top < c.scrollTop || top + Math.min(box.height * scale, c.clientHeight) > c.scrollTop + c.clientHeight) c.scrollTop = top - 20;
  }

  /** @param {string} id @param {string} [part] */
  focus(id, part = '.g-main') {
    /** @type {SVGElement | null | undefined} */ (this.elements.get(id)?.querySelector(part))?.focus({ preventScroll: true });
  }
}
