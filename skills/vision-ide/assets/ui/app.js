// @ts-check
/**
 * The page (design §10): the agent's status, the views (views/*.js), the concern lens,
 * and the banners. It is also where the user approves the commands concerns want to run
 * (T2.4; G21): the only place they can be approved.
 *
 * The address says which view is open (VIEWS), with `#work/<id>` for a view drilled into a
 * node, `#inbox/<id>` for one question, `#workflows/<id>` for one node's workflow and `#decisions/<id>` for one decision, so the
 * browser's back button works.
 *
 * Everything from the files or the agent is inserted as text (textContent, or the
 * DOM-building markdown renderer), never as HTML.
 */
import { linkedNodes } from '../shared/links.js';
import { digest, titleOf } from './digest.js';
import { el } from './dom.js';
import { ChatView } from './views/chat.js';
import { AwayView, awayLine } from './views/away.js';
import { DecisionsView } from './views/decisions.js';
import { GraphView } from './views/graph.js';
import { InboxView } from './views/inbox.js';
import { OutlineView } from './views/outline.js';
import { PanelView } from './views/panel.js';
import { ProjectView } from './views/project.js';
import { StaleView } from './views/stale.js';
import { WorkflowsView } from './views/workflows.js';
import { PHASES } from '../shared/phases.js';

/** @typedef {{ status: string, handled: number, listeners: number, banner: { message: string, at: string } | null }} Agent */
/** @typedef {{ cmd: string, hash: string, concern: string, file: string, timeout: number }} PendingCommand */
/**
 * @typedef {import('./digest.js').State & { project: string, pendingCommands: PendingCommand[],
 *   validation: { ok: boolean, errors: unknown[], warnings: unknown[], stats: Record<string, number> } }} State
 */

const STATUS_TEXT = /** @type {Record<string, string>} */ ({
  offline: 'Agent offline',
  waiting: 'Agent waiting for you',
  working: 'Agent working…',
  'needs-you': 'Needs you in the terminal',
});

const VIEWS = ['project', 'system', 'work', 'outline', 'inbox', 'workflows', 'decisions', 'away', 'chat'];

/** @param {string} id @returns {any} */
const byId = (id) => document.getElementById(id);

/** @type {State | null} */
let model = null;
/** @type {import('./digest.js').Digest | null} what the views show */
let current = null;
/** `concern:<id>`, `group:<name>`, or '' for no lens */
let lens = '';
/** @type {string | null} the node the next message is about */
let selected = null;
let stateRequest = 0;
/** @type {GraphView} */
let graphView;
/** @type {OutlineView} */
let outlineView;
/** @type {PanelView} */
let panelView;
/** @type {InboxView} */
let inboxView;
/** @type {DecisionsView} */
let decisionsView;
/** @type {ChatView} */
let chatView;
/** @type {ProjectView} */
let projectView;
/** @type {WorkflowsView} */
let workflowsView;
/** @type {AwayView} */
let awayView;
/** the view for an address that names none: a project without a profile starts at the form */
let landing = 'system';
/** @type {StaleView} */
let staleView;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let staleTimer;

// ---- the server connection ---------------------------------------------------------

function connect() {
  const stream = new EventSource('/api/stream');
  stream.addEventListener('hello', (ev) => {
    const hello = JSON.parse(/** @type {MessageEvent} */ (ev).data);
    byId('banner-connection').hidden = true;
    showAgent(hello.agent);
    loadState().then(loadStale);
    loadChat();
  });
  stream.addEventListener('state', () => {
    loadState();
    clearTimeout(staleTimer);
    staleTimer = setTimeout(loadStale, 2000); // once a run of changes is over
  });
  stream.addEventListener('agent', (ev) => showAgent(JSON.parse(/** @type {MessageEvent} */ (ev).data)));
  stream.addEventListener('chat', (ev) => {
    for (const entry of JSON.parse(/** @type {MessageEvent} */ (ev).data)) chatView.add(entry);
  });
  stream.addEventListener('error', () => {
    byId('banner-connection').hidden = false;
    // EventSource retries by itself after a dropped connection; after a refusal (the
    // server restarted with a new token) it gives up, so start over in a while.
    if (stream.readyState === EventSource.CLOSED) setTimeout(connect, 5000);
  });
}

/**
 * Send events; on a refusal nothing was changed.
 * @param {{ type: string, node?: string, batch?: string, payload: Record<string, unknown> }[]} events
 * @returns {Promise<{ seqs: number[] }>}
 */
async function postEvents(events) {
  let res;
  try {
    res = await fetch('/api/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(events) });
  } catch {
    throw new Error("Couldn't reach the server; nothing was sent.");
  }
  if (res.ok) return res.json();
  const reply = await res.text();
  let message = reply;
  try {
    message = JSON.parse(reply).error ?? reply;
  } catch {
    // a plain-text error
  }
  throw new Error(message || `The server answered ${res.status}.`);
}

/** @param {string} path */
async function getJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function loadState() {
  const mine = ++stateRequest;
  const wasAway = current?.setup.away.on;
  const state = await getJson('/api/state');
  if (mine !== stateRequest) return; // a newer request is on its way
  if (!model && !state.profile) landing = 'project'; // once: a view never changes under the user
  model = state;
  current = digest(state);
  if (selected && !current.nodes.has(selected)) selected = null;
  byId('project').textContent = state.project;
  document.title = `${state.project} · vision-ide`;
  renderValidation();
  renderApprovals();
  renderLenses();
  graphView.setDigest(current);
  outlineView.setDigest(current);
  inboxView.setDigest(current);
  decisionsView.setDigest(current);
  workflowsView.setDigest(current);
  awayView.setDigest(current);
  renderProgress();
  renderAway(wasAway === true);
  projectView.setDigest(current);
  chatView.nameNodes();
  const open = inboxView.cards.size + (inboxView.waiting ?? 0);
  document.querySelector('.tabs a[data-view=inbox]')?.replaceChildren('Inbox', ...(open ? [el('span', { class: 'badge' }, String(open))] : []));
  showSelection();
  if (!location.hash || location.hash.startsWith('#workflows/')) route();
}

async function loadChat() {
  const { entries } = await getJson('/api/chat');
  chatView.setEntries(entries);
}

/** What `lint` finds. It is advice: when it can't be had, the page does without. */
async function loadStale() {
  try {
    const { findings } = await getJson('/api/lint');
    if (current) staleView.set(findings, current);
  } catch {
    // the lost-connection banner says it, or server.log
  }
}

// ---- agent status and banners ------------------------------------------------------

/** @param {Agent} agent */
function showAgent(agent) {
  const pill = byId('agent-status');
  pill.dataset.status = agent.status;
  pill.textContent = STATUS_TEXT[agent.status] ?? agent.status;
  byId('banner-offline').hidden = agent.listeners > 0;
  byId('banner-terminal').hidden = !agent.banner;
  byId('banner-terminal-message').textContent = agent.banner?.message ?? '';
  chatView.setAgent(agent);
}

/** The scan, in every view. */
function renderProgress() {
  const p = current?.setup.progress;
  const box = byId('banner-progress');
  box.hidden = !p;
  if (!p) return;
  const at = PHASES.findIndex((x) => x.id === p.phase);
  const part = p.of ? Math.min(1, (p.at ?? 0) / p.of) : 0.5;
  box.replaceChildren(el('strong', {}, 'Reading your project'),
    el('progress', { max: '1', value: String((at + part) / PHASES.length), 'aria-label': 'Progress of the scan' }),
    el('span', {}, `${PHASES[at]?.title ?? p.phase}${p.step ? `: ${p.step}` : ''}`));
}

/** @param {boolean} was it was on until this change */
function renderAway(was) {
  const away = current?.setup.away;
  if (!away) return;
  const line = awayLine(away);
  const seen = sessionStorage.getItem('vision-ide:away-seen') === away.ended;
  const box = byId('banner-away');
  box.hidden = !line || (!away.on && seen);
  const hide = el('button', { type: 'button', class: 'link' }, 'Hide');
  hide.addEventListener('click', () => {
    sessionStorage.setItem('vision-ide:away-seen', away.ended ?? '');
    box.hidden = true;
  });
  box.replaceChildren(line, ' ', el('a', { href: '#away' }, away.on ? 'Look or stop' : 'What it did'), ...(away.on ? [] : [' ', hide]));
  if (was && !away.on && away.reason !== 'you are back' && 'Notification' in window && Notification.permission === 'granted') {
    new Notification('vision-ide needs you', { body: line || `The agent stopped because ${away.reason}.` });
  }
}

// ---- outline -----------------------------------------------------------------------

function renderValidation() {
  if (!model) return;
  const v = model.validation;
  byId('validation').textContent = v.ok
    ? `${v.stats.system} system and ${v.stats.work} work nodes; the files are valid.`
    : `${v.errors.length} problem${v.errors.length === 1 ? '' : 's'} in the files: run vision-ide validate.`;
}

// ---- selection and lens: the same in every view ------------------------------------------

/** The node the panel shows and the next message is about. @param {string | null} id */
function select(id) {
  selected = id;
  showSelection();
}

/** @param {string} id */
const toggleSelect = (id) => select(selected === id ? null : id);

/** Select a node and show it in the view that is open. @param {string} id */
function openNode(id) {
  select(id);
  if (openView() === 'outline') outlineView.reveal(id);
  else graphView.goTo(id);
}

/** Open the Inbox at a question. @param {string} id */
function openQuestion(id) {
  if (location.hash === `#inbox/${id}`) inboxView.reveal(id);
  else location.hash = `inbox/${id}`;
}

/** Open the log at a decision. @param {string} id */
function openDecision(id) {
  if (location.hash === `#decisions/${id}`) decisionsView.reveal(id);
  else location.hash = `decisions/${id}`;
}

function showSelection() {
  const linked = new Set(current && selected ? linkedNodes(current.model, selected) : []);
  const marks = { selected, linked, lens: lensNodes() };
  graphView.setMarks(marks);
  outlineView.setMarks(marks);
  panelView.show(current, selected);
  const n = selected ? current?.nodes.get(selected) : undefined;
  byId('context').hidden = !n;
  byId('context-node').textContent = n ? `${n.data.title} (${n.id})` : '';
  // The linked nodes are in the other graph: say so on its tab.
  for (const graph of ['system', 'work']) {
    const tab = document.querySelector(`.tabs a[data-view=${graph}]`);
    tab?.querySelector('.badge')?.remove();
    if (n && n.graph !== graph && linked.size) tab?.append(el('span', { class: 'badge' }, `${linked.size} linked`));
  }
}

/** The nodes that carry the chosen concern, or any of its group; null without a lens. */
function lensNodes() {
  if (!current || !lens) return null;
  const [kind, name] = lens.split(':');
  return new Set(current.lenses.filter((l) => (kind === 'group' ? l.group : l.id) === name).flatMap((l) => l.nodes.map((n) => n.node)));
}

function renderLenses() {
  if (!current) return;
  /** @type {Map<string, import('./digest.js').Lens[]>} */
  const groups = new Map();
  for (const l of current.lenses) groups.set(l.group, [...(groups.get(l.group) ?? []), l]);
  const option = (/** @type {string} */ value, /** @type {string} */ text) => el('option', { value }, text);
  const count = (/** @type {import('./digest.js').Lens[]} */ ls) => new Set(ls.flatMap((l) => l.nodes.map((n) => n.node))).size;
  const select = byId('lens');
  select.replaceChildren(
    option('', groups.size ? 'None' : 'None yet: no node carries a concern'),
    ...[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([group, ls]) => el('optgroup', { label: group.replaceAll('-', ' ') },
      option(`group:${group}`, `All of ${group.replaceAll('-', ' ')} (${count(ls)})`),
      ...ls.map((l) => option(`concern:${l.id}`, `${l.title} (${l.nodes.length})`)))));
  select.disabled = groups.size === 0;
  select.value = lens;
  if (select.value !== lens) lens = select.value = ''; // no node carries it any more
}

// ---- which view is open ---------------------------------------------------------------

/** @returns {string} */
function openView() {
  const view = location.hash.slice(1).split('/')[0];
  return VIEWS.includes(view) ? view : landing;
}

function route() {
  const node = location.hash.split('/')[1];
  const open = openView();
  for (const tab of document.querySelectorAll('.tabs a')) {
    if (tab.getAttribute('data-view') === open) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  for (const view of ['outline', 'inbox', 'workflows', 'decisions', 'away']) byId(view).hidden = open !== view;
  byId('about').hidden = open !== 'project'; // `project` is the id of its name
  byId('main').classList.toggle('chat-only', open === 'chat'); // it is beside every other view
  const graph = open === 'system' || open === 'work';
  byId('graph').hidden = !graph;
  graphView.visible = graph;
  if (graph) graphView.show(open, node || null);
  if (open === 'workflows' && node) workflowsView.editNode(node);
  if (open === 'inbox' && node) inboxView.reveal(node);
  if (open === 'decisions' && node) decisionsView.reveal(node);
}

// ---- commands awaiting approval (G21) -------------------------------------------------

function renderApprovals() {
  const pending = model?.pendingCommands ?? [];
  byId('approvals').hidden = pending.length === 0;
  byId('approvals-list').replaceChildren(...pending.map((c) => el('li', { 'data-hash': c.hash },
    el('code', { class: 'cmd' }, c.cmd),
    el('span', { class: 'from' }, `from ${c.file} (concern ${c.concern}); stopped after ${c.timeout} s`),
    el('button', { type: 'button', 'data-hash': c.hash }, 'Approve'),
    el('span', { class: 'error', role: 'alert' }))));
}

/** @param {Event} ev */
async function onApprove(ev) {
  const button = /** @type {HTMLElement} */ (ev.target).closest('button[data-hash]');
  if (!(button instanceof HTMLButtonElement)) return;
  const error = button.parentElement?.querySelector('.error');
  button.disabled = true;
  if (error) error.textContent = '';
  try {
    await postEvents([{ type: 'approve-command', payload: { hash: button.dataset.hash } }]);
    await loadState();
  } catch (err) {
    if (error) error.textContent = err instanceof Error ? err.message : String(err);
    button.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  projectView = new ProjectView(byId('about'), {
    start: async (text) => void await postEvents([{ type: 'chat', payload: { text } }]),
    onChange: () => chatView.draft('About the project profile: '),
    send: async (events) => void await postEvents(events),
  });
  chatView = new ChatView({
    onNode: select, title: (id) => (current?.nodes.has(id) ? titleOf(current, id) : null), about: () => selected,
    onStart: () => projectView.setStarted(), send: postEvents,
  });
  graphView = new GraphView({ onSelect: toggleSelect });
  outlineView = new OutlineView(byId('outline'), { onSelect: toggleSelect });
  panelView = new PanelView(byId('panel'), { onOpen: openNode, onAnswer: openQuestion, onClose: () => select(null), send: async (events) => void await postEvents(events) });
  inboxView = new InboxView(byId('inbox'), {
    onNode: select, send: async (events) => void await postEvents(events),
    checkIssues: async () => {
      const res = await fetch('/api/issues/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!res.ok) throw new Error("Couldn't check for issues; see runtime/server.log.");
      return res.json();
    },
  });
  workflowsView = new WorkflowsView(byId('workflows'), { send: async (events) => void await postEvents(events), discuss: (text) => chatView.draft(text) });
  awayView = new AwayView(byId('away'), { send: async (events) => void await postEvents(events), onNode: select });
  const theme = byId('theme');
  theme.value = document.documentElement.dataset.theme ?? '';
  theme.addEventListener('change', () => {
    if (theme.value) document.documentElement.dataset.theme = theme.value;
    else delete document.documentElement.dataset.theme;
    document.cookie = `vi_theme=${theme.value}; path=/; SameSite=Strict; max-age=${theme.value ? 31536000 : 0}`;
  });
  decisionsView = new DecisionsView(byId('decisions'), {
    onNode: select, onDecision: openDecision,
    onDiscuss: (r) => chatView.draft(`About the decision “${r.data.title}” (${r.id}): `),
  });
  staleView = new StaleView(byId('banner-stale'), {
    onNode: openNode, onDecision: openDecision, onQuestion: openQuestion,
    tell: async (text) => void await postEvents([{ type: 'chat', payload: { text } }]),
  });
  byId('lens').addEventListener('change', () => {
    lens = byId('lens').value;
    showSelection();
  });
  window.addEventListener('hashchange', route);
  route();
  byId('approvals-list').addEventListener('click', onApprove);
  byId('context-clear').addEventListener('click', () => select(null));
  connect();
});
