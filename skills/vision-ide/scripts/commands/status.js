// @ts-check
/**
 * `vision-ide status [--json] [--dir path]`: is this checkout's server running, where,
 * and what the agent is doing (design §6.4): offline, waiting, working or needs-you. A
 * last line appears when vision-ide's commands will ask for permission here (no allow rule
 * in .claude/settings.local.json, design §11), so the agent can offer `init --settings`,
 * and another when the project has no profile yet (the init workflow sets it up).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { SETTINGS_FILE, settingsState } from '../lib/claude-settings.js';
import { PROFILE_FILE } from '../lib/index.js';
import { findProject } from '../lib/project.js';
import { readAgent } from '../lib/server/agent.js';
import { readEvents } from '../lib/server/events.js';
import { apiRequest, liveServer } from '../lib/server/runtime.js';

const SETTINGS_NOTES = {
  missing: "vision-ide's commands ask before they run here (vision-ide init --settings stops that)",
  stale: `${SETTINGS_FILE} allows another copy of vision-ide (vision-ide init --settings updates it)`,
  unreadable: `${SETTINGS_FILE} is not valid JSON, so Claude Code ignores it`,
};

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
  const settings = settingsState(project.root);
  const profile = existsSync(join(project.visionDir, PROFILE_FILE));

  if (values.json) {
    const server = info ? { running: true, url: info.url, pid: info.pid, port: info.port, started: info.started, version: info.version } : { running: false };
    process.stdout.write(`${JSON.stringify({ server, agent: { ...agent, unacknowledged }, settings, profile })}\n`);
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
  if (!profile) lines.push('profile: none yet (vision-ide workflow init sets up the profile, the vision and the first graphs)');
  if (settings !== 'ok') lines.push(`permissions: ${SETTINGS_NOTES[settings]}`);
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}
