// @ts-check
/**
 * The vision-ide HTTP server (design §6, §11; G18). One per checkout, on 127.0.0.1.
 *
 * Routes:
 *   GET  /?t=<token>   checks the token, sets an HttpOnly cookie, redirects to /
 *   GET  /             the page (assets/ui/index.html); /ui/*, /shared/*, /vendor/* assets
 *   GET  /api/health   {ok, pid, version}; clients use it to tell our server from a reused pid
 *   GET  /api/state    the whole model as JSON
 *   GET  /api/stream   server-sent events: hello, state (files changed), events, chat
 *   POST /api/events   events from the page, appended to runtime/events.jsonl
 *
 * Every request must:
 *   - carry Host 127.0.0.1:<port> or localhost:<port> (blocks DNS rebinding) → else 403;
 *   - not come from another site or origin (Sec-Fetch-Site, and Origin on POST) → else 403;
 *   - carry the token, as the cookie or as `Authorization: Bearer` (CLI) → else 401.
 * POST bodies must be JSON (415) and at most 1 MB (413). Every response carries the CSP
 * from design §11 and no CORS headers, so other pages can't read anything.
 */
import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, join, sep } from 'node:path';
import { buildIndex } from '../index.js';
import { validateIndex } from '../validate.js';
import { SKILL_DIR, skillVersion } from '../version.js';
import { checkEvents, EventLog } from './events.js';
import { watchTree } from './watch.js';

export const MAX_BODY = 1024 * 1024;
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
  const version = skillVersion();
  /** @type {Set<Res>} */
  const clients = new Set();
  let stateVersion = 1;
  /** @type {string | null} */
  let stateCache = null;
  let actualPort = 0;

  /** @param {string} event @param {unknown} data */
  const broadcast = (event, data) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(frame);
  };

  const watcher = watchTree(visionDir, () => {
    stateVersion++;
    stateCache = null;
    broadcast('state', { version: stateVersion });
  }, { ignore: (rel) => rel === 'runtime' || rel.startsWith('runtime/'), poll: pollWatch });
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

  /** @param {Req} req */
  const authorized = (req) => {
    const auth = req.headers.authorization;
    if (auth?.startsWith('Bearer ') && isToken(auth.slice(7))) return true;
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const [name, ...value] = part.trim().split('=');
      if (name === cookieName() && isToken(value.join('='))) return true;
    }
    return false;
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
      stateCache ??= JSON.stringify(buildState(visionDir, stateVersion));
      res.writeHead(200, { ...HEADERS, 'content-type': MIME['.json'] });
      return res.end(stateCache);
    }
    if (route === 'GET /api/stream') {
      res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ version: stateVersion, seq: log.seq })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return undefined;
    }
    if (route === 'POST /api/events') {
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return text(res, 415, 'Send JSON (Content-Type: application/json).');
      const body = await readBody(req);
      if (body === null) return text(res, 413, `Too large: the limit is ${MAX_BODY} bytes.`);
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        return json(res, 400, { ok: false, error: 'the body is not valid JSON' });
      }
      const checked = checkEvents(parsed);
      if ('error' in checked) return json(res, 400, { ok: false, error: checked.error });
      const stored = log.append(checked.events);
      broadcast('events', { seq: log.seq, count: stored.length });
      const chat = stored.filter((e) => e.type === 'chat');
      if (chat.length) broadcast('chat', chat.map((e) => ({ seq: e.seq, ts: e.ts, from: 'user', node: e.node, text: e.payload?.text })));
      return json(res, 200, { ok: true, seqs: stored.map((e) => e.seq) });
    }
    if (req.method === 'GET' && url.pathname === '/') return serveFile(res, join(assetsDir, 'ui', 'index.html'));
    for (const [prefix, folder] of Object.entries(STATIC)) {
      if (req.method === 'GET' && url.pathname.startsWith(prefix)) return serveStatic(res, join(assetsDir, folder), url.pathname.slice(prefix.length));
    }
    return text(res, 404, 'Not found.');
  };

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
 * The whole model for the page.
 * @param {string} visionDir @param {number} version
 */
export function buildState(visionDir, version) {
  const index = buildIndex(visionDir);
  return {
    version,
    project: basename(dirname(visionDir)),
    profile: index.profile && { data: index.profile.data, body: index.profile.body },
    roots: index.roots,
    nodes: [...index.nodes.values()].map(({ id, graph, dir, parent, children, depth, data, body }) => ({ id, graph, dir, parent, children, depth, data, body })),
    records: [...index.records.values()].map(({ id, kind, file, data, body }) => ({ id, kind, file, data, body })),
    archived: [...index.archived.keys()],
    workflows: index.workflows.map(({ file, data }) => ({ file, data })),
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
