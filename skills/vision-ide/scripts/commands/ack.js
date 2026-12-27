// @ts-check
/**
 * `vision-ide ack <seq> [--dir path]`: events up to <seq> are handled (design §6.3).
 * Through the server, which then shows the agent as waiting; written directly to
 * runtime/agent.json when no server runs.
 */
import { parseArgs } from 'node:util';
import { findProject } from '../lib/project.js';
import { readAgent, writeAgent } from '../lib/server/agent.js';
import { readEvents } from '../lib/server/events.js';
import { apiRequest, liveServer } from '../lib/server/runtime.js';

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: { dir: { type: 'string' } }, allowPositionals: true, strict: true });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide ack: ${message}\n`);
    return 1;
  };
  const seq = Number(positionals[0]);
  if (positionals.length !== 1 || !Number.isInteger(seq) || seq < 0) return fail('give the seq of the last event you handled, e.g. vision-ide ack 44');
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');

  const info = await liveServer(project.visionDir);
  if (info) {
    const { status, json } = await apiRequest(info, 'POST', '/api/agent/ack', { body: { seq } });
    if (status !== 200) return fail(json?.error ?? `the server answered ${status}`);
    process.stdout.write(`acknowledged up to #${json.handled}\n`);
    return 0;
  }
  const agent = readAgent(project.visionDir);
  const last = readEvents(project.visionDir, 0).at(-1)?.seq ?? 0;
  if (seq > last) return fail(`seq must be from 0 to ${last} (the last event)`);
  writeAgent(project.visionDir, { ...agent, status: 'offline', listeners: 0, handled: Math.max(agent.handled, seq), declared: null, banner: null, updated: new Date().toISOString() });
  process.stdout.write(`acknowledged up to #${Math.max(agent.handled, seq)} (server not running)\n`);
  return 0;
}
