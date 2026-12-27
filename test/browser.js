// @ts-check
// Drive a headless Chrome over the DevTools protocol with no dependencies: Node's own
// WebSocket and fetch. Chrome runs with a throwaway profile and no background services,
// and its whole process group is killed when the test ends. Tests skip themselves when no
// Chrome or Chromium is installed (or point VISION_IDE_CHROME at one).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from './server-helpers.js';

const NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
const MAC = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** @returns {string | null} the path of a Chrome or Chromium binary */
export function findChrome() {
  if (process.env.VISION_IDE_CHROME) return process.env.VISION_IDE_CHROME;
  for (const name of NAMES) {
    const r = spawnSync('which', [name], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return existsSync(MAC) ? MAC : null;
}

/**
 * @typedef {object} Browser
 * @property {(url: string) => Promise<void>} open
 * @property {(expression: string) => Promise<any>} evaluate  the value of a JS expression in the page
 * @property {(expression: string, timeoutMs?: number) => Promise<any>} until  wait until the expression is truthy
 * @property {string[]} problems  exceptions, console errors and CSP reports from the page
 * @property {(method: string, params?: Record<string, unknown>) => Promise<any>} send  a raw DevTools call
 */

/**
 * @param {import('node:test').TestContext} t
 * @param {string} chromePath
 * @returns {Promise<Browser>}
 */
export async function launchChrome(t, chromePath) {
  const profile = mkdtempSync(join(tmpdir(), 'vision-ide-chrome-'));
  const child = spawn(chromePath, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps',
    '--disable-extensions', '--disable-domain-reliability', '--metrics-recording-only',
    '--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication',
    'about:blank',
  ], { detached: true, stdio: 'ignore' });
  /** @type {WebSocket | undefined} */
  let ws;
  t.after(() => {
    ws?.close();
    try {
      if (child.pid) process.kill(-child.pid, 'SIGKILL');
    } catch {
      // already gone
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const port = await waitFor(() => {
    try {
      return readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0] || null;
    } catch {
      return null;
    }
  }, 10_000, 'Chrome to start');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = targets.find((/** @type {any} */ x) => x.type === 'page');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  ws = socket;
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });

  let nextId = 0;
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
  const waiting = new Map();
  /** @type {string[]} */
  const problems = [];
  socket.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    const call = msg.id !== undefined ? waiting.get(msg.id) : undefined;
    if (call) {
      waiting.delete(msg.id);
      if (msg.error) call.reject(new Error(msg.error.message));
      else call.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      problems.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      problems.push(`${msg.params.entry.source}: ${msg.params.entry.text}`);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      problems.push(msg.params.args.map((/** @type {any} */ a) => a.value ?? a.description).join(' '));
    }
  };
  /** @param {string} method @param {Record<string, unknown>} [params] @returns {Promise<any>} */
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await Promise.all([send('Runtime.enable'), send('Page.enable'), send('Log.enable')]);

  /** @param {string} expression */
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  return {
    problems,
    send,
    evaluate,
    open: async (url) => {
      await send('Page.navigate', { url });
    },
    until: (expression, timeoutMs = 3000) => waitFor(async () => {
      try {
        return await evaluate(expression);
      } catch {
        return false; // the page is still loading
      }
    }, timeoutMs, expression),
  };
}
