// @ts-check
/**
 * The page (design §10): agent status, chat, the system map and the work graph
 * (views/graph.js), a text outline of both (views/outline.js), the panel of the selected
 * node (views/panel.js), the Inbox (views/inbox.js), the concern lens, and the offline and
 * "needs you in the terminal" banners. It is also where the user approves the commands
 * concerns want to run (T2.4; G21): the only place they can be approved.
 *
 * The address says which view is open: `#system`, `#work`, `#outline`, `#inbox`, with
 * `#work/<id>` for a view drilled into a node and `#inbox/<id>` for one question, so the
 * browser's back button works.
 *
 * Everything from the files or the agent is inserted as text (textContent, or the
 * DOM-building markdown renderer), never as HTML.
 */
import { linkedNodes } from '../shared/links.js';
import { digest } from './digest.js';
import { el } from './dom.js';
import { renderMarkdown } from './markdown.js';
import { GraphView } from './views/graph.js';
import { InboxView } from './views/inbox.js';
import { OutlineView } from './views/outline.js';
import { PanelView } from './views/panel.js';

/** @typedef {{ seq?: number, ts: string, from: 'user' | 'agent', node?: string, text: string }} ChatEntry */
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
/** chat entries already shown */
const seen = new Set();
let stateRequest = 0;
/** @type {GraphView} */
let graphView;
/** @type {OutlineView} */
let outlineView;
/** @type {PanelView} */
let panelView;
/** @type {InboxView} */
let inboxView;

// ---- the server connection ---------------------------------------------------------

function connect() {
  const stream = new EventSource('/api/stream');
  stream.addEventListener('hello', (ev) => {
    const hello = JSON.parse(/** @type {MessageEvent} */ (ev).data);
    byId('banner-connection').hidden = true;
    showAgent(hello.agent);
    loadState();
    loadChat();
  });
  stream.addEventListener('state', () => loadState());
  stream.addEventListener('agent', (ev) => showAgent(JSON.parse(/** @type {MessageEvent} */ (ev).data)));
  stream.addEventListener('chat', (ev) => {
    for (const entry of JSON.parse(/** @type {MessageEvent} */ (ev).data)) addMessage(entry);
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
 * @returns {Promise<void>}
 */
async function postEvents(events) {
  let res;
  try {
    res = await fetch('/api/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(events) });
  } catch {
    throw new Error("Couldn't reach the server; nothing was sent.");
  }
  if (res.ok) return;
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
  const state = await getJson('/api/state');
  if (mine !== stateRequest) return; // a newer request is on its way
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
  const open = inboxView.cards.size;
  document.querySelector('.tabs a[data-view=inbox]')?.replaceChildren('Inbox', ...(open ? [el('span', { class: 'badge' }, String(open))] : []));
  showSelection();
}

async function loadChat() {
  const { entries } = await getJson('/api/chat');
  byId('messages').replaceChildren();
  seen.clear();
  for (const entry of entries) addMessage(entry);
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

/** @returns {'system' | 'work' | 'outline' | 'inbox'} */
function openView() {
  const view = location.hash.slice(1).split('/')[0];
  return view === 'work' || view === 'outline' || view === 'inbox' ? view : 'system';
}

function route() {
  const node = location.hash.split('/')[1];
  const open = openView();
  for (const tab of document.querySelectorAll('.tabs a')) {
    if (tab.getAttribute('data-view') === open) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  byId('outline').hidden = open !== 'outline';
  byId('inbox').hidden = open !== 'inbox';
  const graph = open === 'system' || open === 'work';
  byId('graph').hidden = !graph;
  graphView.visible = graph;
  if (graph) graphView.show(open, node || null);
  if (open === 'inbox' && node) inboxView.reveal(node);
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

// ---- chat --------------------------------------------------------------------------

/** @param {ChatEntry} entry */
function addMessage(entry) {
  const key = entry.from === 'user' && entry.seq !== undefined ? `user#${entry.seq}` : `${entry.from}|${entry.ts}|${entry.text}`;
  if (seen.has(key)) return;
  seen.add(key);
  const list = byId('messages');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const time = new Date(entry.ts);
  const meta = el('div', { class: 'meta' },
    el('span', {}, entry.from === 'agent' ? 'Agent' : 'You'),
    ...(entry.node ? [el('span', {}, `@${entry.node}`)] : []),
    el('time', { datetime: entry.ts }, Number.isNaN(time.getTime()) ? '' : time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
  const body = entry.from === 'agent' ? el('div', { class: 'md' }, renderMarkdown(String(entry.text))) : el('p', { class: 'plain' }, String(entry.text));
  list.append(el('li', { class: `msg msg-${entry.from}` }, meta, body));
  if (atBottom) list.scrollTop = list.scrollHeight;
}

/** @param {SubmitEvent} ev */
async function onSend(ev) {
  ev.preventDefault();
  const input = byId('input');
  const text = input.value.trim();
  if (!text) return;
  const button = byId('send');
  const error = byId('send-error');
  button.disabled = true;
  error.textContent = '';
  const node = selected;
  try {
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{ type: 'chat', ...(node ? { node } : {}), payload: { text } }]),
    });
    const reply = await res.text();
    /** @type {any} */
    let body = null;
    try {
      body = JSON.parse(reply);
    } catch {
      // a plain-text error
    }
    if (!res.ok) {
      error.textContent = body?.error ?? reply ?? `The server answered ${res.status}.`;
      return;
    }
    input.value = '';
    // The stream shows it too; this covers a send while the stream is reconnecting.
    addMessage({ seq: body.seqs[0], ts: new Date().toISOString(), from: 'user', ...(node ? { node } : {}), text });
  } catch {
    error.textContent = "Couldn't reach the server; your message was not sent.";
  } finally {
    button.disabled = false;
    input.focus();
  }
}

/** @param {KeyboardEvent} ev */
function onKey(ev) {
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    byId('composer').requestSubmit();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  byId('composer').addEventListener('submit', onSend);
  byId('input').addEventListener('keydown', onKey);
  graphView = new GraphView({ onSelect: toggleSelect });
  outlineView = new OutlineView(byId('outline'), { onSelect: toggleSelect });
  panelView = new PanelView(byId('panel'), { onOpen: openNode, onAnswer: openQuestion, onClose: () => select(null) });
  inboxView = new InboxView(byId('inbox'), { onNode: select, send: postEvents });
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
