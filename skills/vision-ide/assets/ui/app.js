// @ts-check
/**
 * The page (design §10): agent status, chat, the system map and the work graph
 * (views/graph.js), a text outline of both, and the offline and "needs you in the
 * terminal" banners. It is also where the user approves the commands concerns want to run
 * (T2.4; G21): the only place they can be approved.
 *
 * The address says which view is open: `#system`, `#work`, `#outline`, and `#work/<id>` for
 * a view drilled into a node, so the browser's back button works.
 *
 * Everything from the files or the agent is inserted as text (textContent, or the
 * DOM-building markdown renderer), never as HTML.
 */
import { el } from './dom.js';
import { renderMarkdown } from './markdown.js';
import { GraphView } from './views/graph.js';

/** @typedef {{ seq?: number, ts: string, from: 'user' | 'agent', node?: string, text: string }} ChatEntry */
/** @typedef {{ status: string, handled: number, listeners: number, banner: { message: string, at: string } | null }} Agent */
/** @typedef {{ id: string, graph: string, parent: string | null, children: string[], data: Record<string, any> }} StateNode */
/** @typedef {{ cmd: string, hash: string, concern: string, file: string, timeout: number }} PendingCommand */
/**
 * @typedef {{ project: string, roots: Record<string, string[]>, nodes: StateNode[],
 *   records: { id: string, kind: string, data: Record<string, any> }[], pendingCommands: PendingCommand[],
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
/** @type {Map<string, StateNode>} */
let nodes = new Map();
/** @type {string | null} the node the next message is about */
let selected = null;
/** chat entries already shown */
const seen = new Set();
let stateRequest = 0;
/** @type {GraphView} */
let graphView;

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
  nodes = new Map(state.nodes.map((/** @type {StateNode} */ n) => [n.id, n]));
  if (selected && !nodes.has(selected)) select(null);
  byId('project').textContent = state.project;
  document.title = `${state.project} · vision-ide`;
  renderOutline();
  renderApprovals();
  graphView.setState(state);
  showContext();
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

function renderOutline() {
  if (!model) return;
  /** @type {Map<string, number>} */
  const open = new Map();
  for (const r of model.records) {
    if (r.kind === 'question' && r.data.status === 'open' && typeof r.data.node === 'string') open.set(r.data.node, (open.get(r.data.node) ?? 0) + 1);
  }
  /** @param {string[]} ids @returns {HTMLElement} */
  const list = (ids) => el('ul', {}, ...ids.flatMap((id) => {
    const n = nodes.get(id);
    if (!n) return [];
    const questions = open.get(id);
    const button = el('button', { type: 'button', class: 'node', 'data-id': id, 'aria-pressed': String(selected === id) },
      el('span', { class: 'title' }, String(n.data.title ?? id)),
      el('span', { class: 'status', 'data-status': String(n.data.status) }, String(n.data.status)),
      el('span', { class: 'id' }, id),
      ...(questions ? [el('span', { class: 'count' }, `${questions} open question${questions > 1 ? 's' : ''}`)] : []));
    return [el('li', {}, button, ...(n.children.length ? [list(n.children)] : []))];
  }));
  for (const graph of ['system', 'work']) {
    const roots = model.roots[graph] ?? [];
    byId(`outline-${graph}`).replaceChildren(roots.length ? list(roots) : el('p', { class: 'muted' }, 'No nodes yet.'));
  }
  const v = model.validation;
  byId('validation').textContent = v.ok
    ? `${v.stats.system} system and ${v.stats.work} work nodes; the files are valid.`
    : `${v.errors.length} problem${v.errors.length === 1 ? '' : 's'} in the files: run vision-ide validate.`;
}

/** @param {Event} ev */
function onOutlineClick(ev) {
  const button = /** @type {HTMLElement} */ (ev.target).closest('button.node');
  if (!(button instanceof HTMLElement)) return;
  const id = button.dataset.id ?? null;
  select(selected === id ? null : id);
}

/** The node the next message is about, in every view. @param {string | null} id */
function select(id) {
  selected = id;
  for (const b of document.querySelectorAll('button.node')) b.setAttribute('aria-pressed', String(b.getAttribute('data-id') === selected));
  graphView.select(selected);
  showContext();
}

// ---- which view is open ---------------------------------------------------------------

function route() {
  const [view, node] = location.hash.slice(1).split('/');
  const open = view === 'work' || view === 'outline' ? view : 'system';
  for (const tab of document.querySelectorAll('.tabs a')) {
    if (tab.getAttribute('data-view') === open) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  byId('outline').hidden = open !== 'outline';
  byId('graph').hidden = open === 'outline';
  if (open !== 'outline') graphView.show(open, node || null);
}

function showContext() {
  const n = selected ? nodes.get(selected) : undefined;
  byId('context').hidden = !n;
  byId('context-node').textContent = n ? `${n.data.title} (${n.id})` : '';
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
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{ type: 'approve-command', payload: { hash: button.dataset.hash } }]),
    });
    if (!res.ok) {
      const reply = await res.text();
      let message = reply;
      try {
        message = JSON.parse(reply).error ?? reply;
      } catch {
        // a plain-text error
      }
      if (error) error.textContent = message;
      button.disabled = false;
      return;
    }
    await loadState();
  } catch {
    if (error) error.textContent = "Couldn't reach the server; nothing was approved.";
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
  graphView = new GraphView({ onSelect: (id) => select(selected === id ? null : id) });
  window.addEventListener('hashchange', route);
  route();
  document.querySelector('.outline')?.addEventListener('click', onOutlineClick);
  byId('approvals-list').addEventListener('click', onApprove);
  byId('context-clear').addEventListener('click', () => select(null));
  connect();
});
