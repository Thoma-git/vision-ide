// @ts-check
/**
 * `vision-ide status [--json] [--dir path]`: is this checkout's server running, where,
 * and what the agent is doing (design §6.4): offline, waiting, working or needs-you.
 */
import { parseArgs } from 'node:util';
import { findProject } from '../lib/project.js';
import { readAgent } from '../lib/server/agent.js';
import { readEvents } from '../lib/server/events.js';
import { apiRequest, liveServer } from '../lib/server/runtime.js';

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values } = parseArgs({ args: argv, options: { json: { type: 'boolean', default: false }, dir: { type: 'string' } }, strict: true });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide status: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const info = await liveServer(project.visionDir);
  const agent = info ? (await apiRequest(info, 'GET', '/api/agent')).json ?? readAgent(project.visionDir) : { ...readAgent(project.visionDir), status: 'offline', listeners: 0 };
  const unacknowledged = readEvents(project.visionDir, agent.handled).length;

  if (values.json) {
    const server = info ? { running: true, url: info.url, pid: info.pid, port: info.port, started: info.started, version: info.version } : { running: false };
    process.stdout.write(`${JSON.stringify({ server, agent: { ...agent, unacknowledged } })}\n`);
    return 0;
  }
  const lines = [info ? `server: running at ${info.url} (pid ${info.pid}, since ${info.started})` : 'server: not running (start it with vision-ide serve)'];
  const details = [
    agent.listeners ? 'listening' : 'no listener',
    `handled up to #${agent.handled}`,
    ...(unacknowledged ? [`${unacknowledged} not yet acknowledged`] : []),
    ...(agent.banner ? [`banner: ${JSON.stringify(agent.banner.message)}`] : []),
  ];
  lines.push(`agent: ${agent.status} (${details.join('; ')})`);
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}
