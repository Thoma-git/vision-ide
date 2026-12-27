// @ts-check
/**
 * The vision-ide HTTP server (design §6, §11; G18). One per checkout, on 127.0.0.1.
 *
 * Routes:
 *   GET  /?t=<token>   checks the token, sets an HttpOnly cookie, redirects to /
 *   GET  /             the page (assets/ui/index.html); /ui/*, /shared/*, /vendor/* assets
 *   GET  /api/health   {ok, pid, version}; clients use it to tell our server from a reused pid
 *   GET  /api/state    the whole model as JSON, with the commands awaiting approval
 *   GET  /api/lint     what has gone stale (`vision-ide lint --json`)
 *   GET  /api/stream   server-sent events: hello, state (files changed), events, chat,
 *                      agent; `?client=listen` marks the connection as the agent's listener
 *   POST /api/events   events from the page: answers and mechanical edits are applied first
 *                      (mechanical.js; all or nothing), then appended to runtime/events.jsonl;
 *                      `approve-command` only with the page's cookie, not a Bearer token
 *   GET  /api/agent    the agent's status (lib/server/agent.js)
 *   GET  /api/chat     the last 200 chat entries (user messages and `say` replies)
 *   POST /api/agent/ack     {seq}: events up to seq are handled
 *   POST /api/agent/say     {text, node?, status?}: a chat message from the agent
 *   POST /api/agent/changed {}: a CLI command changed something under runtime/
 *   POST /api/issues/check  compare the issue sources with the list; new ones wake the agent
 *   POST /api/agent/notify  {message}: a Notification hook fired ("needs you" banner)
 *
 * Every request must:
 *   - carry Host 127.0.0.1:<port> or localhost:<port> (blocks DNS rebinding) → else 403;
 *   - not come from another site or origin (Sec-Fetch-Site, and Origin on POST) → else 403;
 *   - carry the token, as the cookie or as `Authorization: Bearer` (CLI) → else 401.
 * POST bodies must be JSON (415) and at most 1 MB (413). Every response carries the CSP
 * from design §11 and no CORS headers, so other pages can't read anything.
 */
import { execFile } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, join, sep } from 'node:path';
import { pendingCommands } from '../approvals.js';
import { loadConcerns } from '../concerns.js';
import { buildIndex, REVIEWS_DIR } from '../index.js';
import { contentHash } from '../patch.js';
import { lenses, suggestionFacts } from '../ranking.js';
import { describeRevisit, isoDay, revisitContext, revisitDue } from '../revisit.js';
import { validateIndex } from '../validate.js';
import { SKILL_DIR, skillVersion } from '../version.js';
import { readAway, readUsage } from '../away.js';
import { readIssues } from '../issues.js';
import { chaptersOf, readExec, readRuntime } from '../model.js';
import { nodeTypes } from '../node-types.js';
import { hasContent } from '../survey.js';
import { AgentState } from './agent.js';
import { checkEvents, EventLog, readChat, readEvents } from './events.js';
import { applyEvents, SIGNALS_FILE } from './mechanical.js';
import { watchTree } from './watch.js';

export const MAX_BODY = 1024 * 1024;
export const MAX_SAY = 20_000;
const CSP = [
  "default-src 'self'", "script-src 'self'", "worker-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "connect-src 'self'", "frame-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
].join('; ');
const HEADERS = Object.freeze({
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
});
/** @type {Record<string, string>} */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
/** URL prefix → folder under assets/ */
const STATIC = Object.freeze({ '/ui/': 'ui', '/shared/': 'shared', '/vendor/': 'vendor' });
const HEARTBEAT_MS = 25_000;

/** @typedef {import('node:http').IncomingMessage} Req */
/** @typedef {import('node:http').ServerResponse} Res */

/**
 * @typedef {object} RunningServer
 * @property {number} port
 * @property {'watch' | 'poll'} watchMode
 * @property {() => Promise<void>} close
 */

/**
 * @param {{ visionDir: string, token: string, port?: number, assetsDir?: string, pollWatch?: boolean }} options
 * @returns {Promise<RunningServer>}
 */
export async function startServer({ visionDir, token, port = 0, assetsDir = join(SKILL_DIR, 'assets'), pollWatch = false }) {
  const log = new EventLog(visionDir);
  const agent = new AgentState(visionDir, 0);
  for (const e of readEvents(visionDir, agent.handled)) if (e.wake) agent.woke(e.seq);
  const version = skillVersion();
  /** @type {Set<Res>} */
  const clients = new Set();
  let stateVersion = 1;
  /** @type {string | null} */
  let stateCache = null;
  let stateDay = ''; // a trigger may fire at midnight
  /** @type {Promise<string> | null} a lint run under way */
  let linting = null;
  /** @type {Promise<any> | null} shared by everyone who asks meanwhile */
  let checking = null;
  let actualPort = 0;

  /** @param {string} event @param {unknown} data */
  const broadcast = (event, data) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(frame);
  };

  const agentChanged = () => broadcast('agent', agent.snapshot());
  /** Waking events the agent hasn't acknowledged: announced again to a new listener. */
  const unhandledWaking = () => readEvents(visionDir, agent.handled).filter((e) => e.wake).map(({ seq, type, node }) => ({ seq, type, node }));

  /** The files changed: drop the cached state and tell the pages to fetch it again. */
  const stateChanged = () => {
    stateVersion++;
    stateCache = null;
    broadcast('state', { version: stateVersion });
  };
  // A mechanical edit calls stateChanged at once, so the page that sent it can fetch the new
  // state right away; the watcher catches every other change (the agent's patches, hand
  // edits, git). signals.jsonl is not part of the state.
  const watcher = watchTree(visionDir, stateChanged, {
    ignore: (rel) => rel === 'runtime' || rel.startsWith('runtime/') || rel === SIGNALS_FILE,
    poll: pollWatch,
  });
  const heartbeat = setInterval(() => {
    for (const res of clients) res.write(': ping\n\n');
  }, HEARTBEAT_MS);

  const cookieName = () => `vi_${actualPort}`;

  /** @param {unknown} candidate */
  const isToken = (candidate) => {
    if (typeof candidate !== 'string') return false;
    const a = Buffer.from(candidate);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  /** The page: it carries the cookie set by the token link. @param {Req} req */
  const fromPage = (req) => (req.headers.cookie ?? '').split(';').some((part) => {
    const [name, ...value] = part.trim().split('=');
    return name === cookieName() && isToken(value.join('='));
  });

  /** @param {Req} req */
  const authorized = (req) => {
    const auth = req.headers.authorization;
    return (auth?.startsWith('Bearer ') && isToken(auth.slice(7))) || fromPage(req);
  };

  /** @param {Req} req @param {Res} res */
  const handle = async (req, res) => {
    const host = req.headers.host;
    const local = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`];
    if (!host || !local.includes(host)) return text(res, 403, 'Forbidden: wrong Host header.');
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return text(res, 403, 'Forbidden: request from another site.');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin !== undefined && !local.some((h) => origin === `http://${h}`)) return text(res, 403, 'Forbidden: request from another origin.');
    }

    const url = new URL(req.url ?? '/', `http://${host}`);
    if (url.pathname === '/' && url.searchParams.has('t')) {
      if (!isToken(url.searchParams.get('t'))) return text(res, 401, 'This link has an old or wrong token. Run `vision-ide serve` again and open the URL it prints.');
      res.writeHead(302, { ...HEADERS, location: '/', 'set-cookie': `${cookieName()}=${token}; HttpOnly; SameSite=Strict; Path=/` });
      return res.end();
    }
    if (!authorized(req)) return text(res, 401, 'Open the URL that `vision-ide serve` printed: it carries the access token.');

    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/health') return json(res, 200, { ok: true, pid: process.pid, version });
    if (route === 'GET /api/state') {
      const today = isoDay(new Date());
      if (stateDay !== today) stateCache = null;
      stateDay = today;
      stateCache ??= JSON.stringify(buildState(visionDir, stateVersion));
      res.writeHead(200, { ...HEADERS, 'content-type': MIME['.json'] });
      return res.end(stateCache);
    }
    if (route === 'GET /api/lint') {
      linting ??= runLint(dirname(visionDir)).finally(() => {
        linting = null;
      });
      const result = await linting;
      res.writeHead(200, { ...HEADERS, 'content-type': MIME['.json'] });
      return res.end(result);
    }
    if (route === 'GET /api/stream') {
      const listener = url.searchParams.get('client') === 'listen';
      res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive' });
      clients.add(res);
      if (listener) {
        agent.listener(1);
        agentChanged();
      }
      res.write(`event: hello\ndata: ${JSON.stringify({ version: stateVersion, seq: log.seq, agent: agent.snapshot(), pending: unhandledWaking() })}\n\n`);
      req.on('close', () => {
        clients.delete(res);
        if (listener && !closing) {
          agent.listener(-1);
          agentChanged();
        }
      });
      return undefined;
    }
    if (route === 'GET /api/agent') return json(res, 200, agent.snapshot());
    if (route === 'GET /api/chat') return json(res, 200, { entries: readChat(visionDir) });
    if (req.method === 'POST' && ['/api/events', '/api/agent/ack', '/api/agent/say', '/api/agent/notify', '/api/agent/changed', '/api/issues/check'].includes(url.pathname)) {
      const body = await readJson(req, res);
      if (body === undefined) return undefined;
      if (url.pathname === '/api/events') {
        const checked = checkEvents(body.value);
        if ('error' in checked) return json(res, 400, { ok: false, error: checked.error });
        // Only the page approves commands; CLI clients (Bearer) can't (G21, design §11).
        const applied = await applyEvents(visionDir, checked.events, { page: fromPage(req) });
        if (!applied.ok) return json(res, applied.status, { ok: false, error: applied.error, errors: applied.errors });
        if (applied.changed) stateChanged();
        const stored = log.append(checked.events, applied.effects);
        broadcast('events', {
          seq: log.seq,
          events: stored.map(({ seq, type, wake, node, result, summary }) => ({ seq, type, wake, node, ...(result ? { result } : {}), ...(summary ? { summary } : {}) })),
        });
        const chat = stored.filter((e) => e.type === 'chat');
        if (chat.length) broadcast('chat', chat.map((e) => ({ seq: e.seq, ts: e.ts, from: 'user', node: e.node, text: e.payload?.text })));
        const waking = stored.filter((e) => e.wake);
        if (waking.length) {
          agent.woke(waking[waking.length - 1].seq);
          agentChanged();
        }
        return json(res, 200, { ok: true, seqs: stored.map((e) => e.seq), results: applied.effects.map((e) => e.result ?? null) });
      }
      const v = /** @type {Record<string, unknown>} */ (body.value ?? {});
      if (url.pathname === '/api/agent/changed') {
        stateChanged();
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/issues/check') {
        checking ??= runCli(['issues', 'check', '--json', '--dir', dirname(visionDir)]).then((out) => JSON.parse(out)).finally(() => {
          checking = null;
        });
        const result = await checking;
        stateChanged();
        if (result.added && !result.told) {
          result.told = true;
          const [stored] = log.append([{ type: 'issues-found', payload: { count: result.added } }], [{ summary: `${result.added} new issue${result.added === 1 ? '' : 's'}: weave them into the work graph` }]);
          broadcast('events', { seq: log.seq, events: [{ seq: stored.seq, type: stored.type, wake: true }] });
          agent.woke(stored.seq);
          agentChanged();
        }
        return json(res, 200, { ok: true, ...result });
      }
      if (url.pathname === '/api/agent/ack') {
        if (!Number.isInteger(v.seq) || Number(v.seq) < 0 || Number(v.seq) > log.seq) {
          return json(res, 400, { ok: false, error: `seq must be a whole number from 0 to ${log.seq} (the last event)` });
        }
        agent.ack(Number(v.seq));
        agentChanged();
        return json(res, 200, { ok: true, ...agent.snapshot() });
      }
      if (url.pathname === '/api/agent/say') {
        if (typeof v.text !== 'string' || !v.text.trim()) return json(res, 400, { ok: false, error: 'say needs text' });
        if (v.text.length > MAX_SAY) return json(res, 400, { ok: false, error: `the text is longer than ${MAX_SAY} characters; put details in a node body or a file` });
        if (v.node !== undefined && typeof v.node !== 'string') return json(res, 400, { ok: false, error: '"node" must be a node id' });
        if (v.status !== undefined && v.status !== 'working' && v.status !== 'waiting') return json(res, 400, { ok: false, error: 'status is working or waiting' });
        const entry = { ts: new Date().toISOString(), from: 'agent', ...(v.node ? { node: v.node } : {}), text: v.text };
        log.appendChat(entry);
        broadcast('chat', [entry]);
        agent.said(v.status === 'working' || v.status === 'waiting' ? v.status : undefined);
        agentChanged();
        return json(res, 200, { ok: true, status: agent.status });
      }
      if (typeof v.message !== 'string' || !v.message.trim()) return json(res, 400, { ok: false, error: 'notify needs a message' });
      agent.notify(v.message.slice(0, 500));
      agentChanged();
      return json(res, 200, { ok: true, status: agent.status });
    }
    if (req.method === 'GET' && url.pathname === '/') return serveFile(res, join(assetsDir, 'ui', 'index.html'));
    for (const [prefix, folder] of Object.entries(STATIC)) {
      if (req.method === 'GET' && url.pathname.startsWith(prefix)) return serveStatic(res, join(assetsDir, folder), url.pathname.slice(prefix.length));
    }
    return text(res, 404, 'Not found.');
  };

  /**
   * A JSON request body, or undefined after an error reply (415, 413 or 400).
   * @param {Req} req @param {Res} res
   * @returns {Promise<{ value: unknown } | undefined>}
   */
  const readJson = async (req, res) => {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
      text(res, 415, 'Send JSON (Content-Type: application/json).');
      return undefined;
    }
    const body = await readBody(req);
    if (body === null) {
      text(res, 413, `Too large: the limit is ${MAX_BODY} bytes.`);
      return undefined;
    }
    try {
      return { value: JSON.parse(body) };
    } catch {
      json(res, 400, { ok: false, error: 'the body is not valid JSON' });
      return undefined;
    }
  };

  let closing = false;
  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      process.stderr.write(`vision-ide server: ${err instanceof Error ? err.stack : String(err)}\n`);
      if (!res.headersSent) text(res, 500, 'Internal error; see runtime/server.log.');
      else res.end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(undefined));
  });
  const address = server.address();
  actualPort = typeof address === 'object' && address ? address.port : 0;

  return {
    port: actualPort,
    watchMode: watcher.mode,
    close: () => new Promise((resolve) => {
      closing = true;
      agent.listeners = 0;
      agent.save();
      watcher.close();
      clearInterval(heartbeat);
      for (const res of clients) res.end();
      clients.clear();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

/**
 * `vision-ide lint --json` in a process of its own: it asks git several things about each
 * finished node, and the server must keep answering meanwhile.
 * @param {string} root @returns {Promise<string>}
 */
const runLint = (root) => runCli(['lint', '--json', '--dir', root]);

/** @param {string[]} args @returns {Promise<string>} what the command printed */
function runCli(args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(SKILL_DIR, 'scripts', 'vision-ide.mjs'), ...args], { timeout: 60_000, maxBuffer: 16 * MAX_BODY }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

/** The review manual of a node, or null. @param {string} visionDir @param {string} id @returns {string | null} */
function readReview(visionDir, id) {
  try {
    return readFileSync(join(visionDir, REVIEWS_DIR, `${id}.md`), 'utf8');
  } catch {
    return null;
  }
}

/**
 * The whole model for the page.
 * @param {string} visionDir @param {number} version
 */
export function buildState(visionDir, version) {
  const index = buildIndex(visionDir);
  const concerns = [...loadConcerns(index).active.values()];
  const revisit = revisitContext(index, new Date());
  const carried = lenses(concerns, index, revisit);
  return {
    version,
    project: basename(dirname(visionDir)),
    profile: index.profile && { data: index.profile.data, body: index.profile.body },
    roots: index.roots,
    // `hash` is what the page sends back as payload.expect with an edit (design §6.2)
    nodes: [...index.nodes.values()].map(({ id, graph, dir, file, parent, children, depth, data, body }) => ({ id, graph, dir, parent, children, depth, data, body, hash: contentHash(index.tree.readBytes(file)) })),
    records: [...index.records.values()].map(({ id, kind, file, data, body }) => ({ id, kind, file, data, body, hash: contentHash(index.tree.readBytes(file)) })),
    archived: [...index.archived.keys()],
    // node workflows, setup, issues, reviews and away mode (design §16)
    nodeTypes: nodeTypes(index),
    chapters: chaptersOf(index),
    running: readExec(visionDir),
    progress: readRuntime(visionDir, 'runtime/progress.json', null),
    // an existing project without a plan gets the scan, not the start form (H1)
    existing: index.nodes.size || index.profile ? null : hasContent(dirname(visionDir)),
    issues: readIssues(visionDir).filter((i) => i.status === 'new'),
    reviews: Object.fromEntries([...index.nodes.values()].filter((n) => n.data.type === 'human-review')
      .flatMap((n) => { const text = readReview(visionDir, n.id); return text === null ? [] : [[n.id, text]]; })),
    away: readAway(visionDir),
    usage: readUsage(visionDir),
    workflows: index.workflows.map(({ file, data }) => ({ file, data })),
    // commands concerns want to run that the user hasn't approved yet (G21; design §11)
    pendingCommands: pendingCommands(index),
    // the nodes that carry each concern (design §8.3); concerns on no node are left out
    lenses: concerns.filter((c) => carried[c.id]).map((c) => ({ id: c.id, title: String(c.data.title ?? c.id), group: String(c.data.group ?? 'other'), nodes: carried[c.id] })),
    // by concern id, for the open suggestion questions: the Inbox shows these with them
    suggestions: suggestionFacts(concerns, index, revisit),
    // by decision id: when it comes back, in words, and why it is due now (empty: it isn't)
    decisions: Object.fromEntries([...index.records.values()].filter((r) => r.kind === 'decision')
      .map((r) => [r.id, { revisit: describeRevisit(r.data.revisit), due: revisitDue(r.data, revisit) }])),
    validation: validateIndex(index),
  };
}

/**
 * The request body, or null when it is larger than MAX_BODY. A too-large body is read to
 * the end (and dropped) so the client gets the 413 cleanly; a huge declared one is cut off.
 * @param {Req} req
 * @returns {Promise<string | null>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > 16 * MAX_BODY) {
      req.destroy();
      resolve(null);
      return;
    }
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on('end', () => resolve(size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** @param {Res} res @param {string} base @param {string} rel */
function serveStatic(res, base, rel) {
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return text(res, 400, 'Bad path.');
  }
  const parts = decoded.split('/');
  if (parts.some((p) => p === '' || p === '..' || p.startsWith('.') || p.includes('\\'))) return text(res, 404, 'Not found.');
  const file = join(base, ...parts);
  if (!file.startsWith(base + sep)) return text(res, 404, 'Not found.');
  return serveFile(res, file);
}

/** @param {Res} res @param {string} file */
async function serveFile(res, file) {
  try {
    const content = await readFile(file);
    res.writeHead(200, { ...HEADERS, 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(content);
  } catch {
    text(res, 404, 'Not found.');
  }
}

/** @param {Res} res @param {number} status @param {string} message */
function text(res, status, message) {
  res.writeHead(status, { ...HEADERS, 'content-type': 'text/plain; charset=utf-8' });
  res.end(`${message}\n`);
}

/** @param {Res} res @param {number} status @param {unknown} data */
function json(res, status, data) {
  res.writeHead(status, { ...HEADERS, 'content-type': MIME['.json'] });
  res.end(JSON.stringify(data));
}
