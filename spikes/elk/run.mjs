// Throwaway spike code (S2.1): serve the bench page, drive headless Chrome over the
// DevTools protocol (no dependencies), save numbers and screenshots.
// usage: node spikes/elk/run.mjs [chrome-binary]
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const VENDOR = join(HERE, '../../skills/vision-ide/assets/vendor/elkjs');
const OUT = join(HERE, 'results');
const CHROME = process.argv[2] ?? 'google-chrome';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' };

const server = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  const file = path.startsWith('/vendor/') ? join(VENDOR, path.slice(8)) : join(HERE, path === '/' ? 'bench.html' : path.slice(1));
  if (!file.startsWith(HERE) && !file.startsWith(VENDOR) || !existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[/** @type {'.js'} */ (extname(file))] ?? 'application/octet-stream', 'cache-control': 'max-age=3600' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)));
const BASE = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/bench.html`;

/** A fresh Chrome with its own profile, and a tiny DevTools client. */
async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'elk-spike-'));
  const proc = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    proc.stderr.on('data', (d) => { buf += d; const m = /DevTools listening on (ws:\S+)/.exec(buf); if (m) resolve(m[1]); });
    proc.on('exit', () => reject(new Error(`chrome exited: ${buf}`)));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  /** @type {((m: any) => void)[]} */
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    else for (const l of listeners) l(m);
  });
  const send = (/** @type {string} */ method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const event = (/** @type {string} */ method, /** @type {string} */ sessionId) => new Promise((resolve) => {
    const l = (/** @type {any} */ m) => { if (m.method === method && m.sessionId === sessionId) { listeners.splice(listeners.indexOf(l), 1); resolve(m.params); } };
    listeners.push(l);
  });
  /** Open a page at a query, wait for window.__ready, return its value and the session. */
  const open = async (/** @type {string} */ query, viewport = { width: 1400, height: 900 }) => {
    const { targetId } = /** @type {any} */ (await send('Target.createTarget', { url: 'about:blank' }));
    const { sessionId } = /** @type {any} */ (await send('Target.attachToTarget', { targetId, flatten: true }));
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false }, sessionId);
    const loaded = event('Page.loadEventFired', sessionId);
    await send('Page.navigate', { url: `${BASE}?${query}` }, sessionId);
    await loaded;
    const r = /** @type {any} */ (await send('Runtime.evaluate', { expression: 'window.__ready', awaitPromise: true, returnByValue: true }, sessionId));
    return { value: r.result.value, sessionId, targetId };
  };
  const close = () => { ws.close(); proc.kill(); rmSync(profile, { recursive: true, force: true }); };
  return { send, open, close };
}

mkdirSync(OUT, { recursive: true });
const results = { chrome: '', when: new Date().toISOString() };

// Cold: a fresh browser and profile each time; the first page lays out the whole graph.
// The second page in the same browser is a reload: HTTP and code caches are warm, the worker is new.
results.cold = [];
for (let i = 0; i < 3; i++) {
  const c = await launch();
  if (!results.chrome) results.chrome = /** @type {any} */ (await c.send('Browser.getVersion')).product;
  const first = (await c.open('mode=cold&view=all')).value;
  const reload = (await c.open('mode=cold&view=all')).value;
  const reloadTop = (await c.open('mode=cold&view=top')).value;
  const boot = (await c.open('mode=boot')).value;
  results.cold.push({ firstAllMs: first.coldMs, reloadAllMs: reload.coldMs, reloadTopMs: reloadTop.coldMs, bootMs: boot.bootMs });
  c.close();
}

const c = await launch();
results.warm = (await c.open('mode=warm')).value;
results.stability = (await c.open('mode=stability')).value;
results.flat = (await c.open('mode=flat')).value;

// Screenshots.
const shots = [
  ['top', 'Top level: 6 areas, lifted edges (dashed red, ×count)'],
  ['expand2', 'Expand in place: area 3, then feature 3.2'],
  ['area', 'Drill into area 3: one level'],
  ['area-all', 'Area 3 fully expanded (all levels at once)'],
  ['allChains', 'Everything expanded, chains collapsed (crop)'],
  ['all', 'Everything expanded: 316 nodes'],
];
results.shots = {};
for (const [view, title] of shots) {
  const { value, sessionId } = await c.open(`mode=show&variant=modelOrder&view=${view}&title=${encodeURIComponent(title)}`);
  const big = value.width > 2400;
  const crop = view === 'allChains';
  const clip = crop ? { x: 0, y: 0, width: 2400, height: value.height, scale: 1 }
    : big ? { x: 0, y: 0, width: value.width, height: value.height, scale: 2400 / value.width }
    : { x: 0, y: 0, width: value.width, height: value.height, scale: 1 };
  const shot = /** @type {any} */ (await c.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true }, sessionId));
  writeFileSync(join(OUT, `${view}.png`), Buffer.from(shot.data, 'base64'));
  results.shots[view] = { width: value.width, height: value.height, png: `${view}.png`, scale: Math.round(clip.scale * 100) / 100 };
}
c.close();
server.close();
writeFileSync(join(OUT, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
process.exit(0);
