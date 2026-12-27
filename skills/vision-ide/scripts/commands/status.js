// @ts-check
/**
 * `vision-ide status [--json] [--dir path]`: is this checkout's server running, where,
 * and what the agent is doing (design §6.4): offline, waiting, working or needs-you. A
 * last line appears when vision-ide's commands will ask for permission here (no allow rule
 * in .claude/settings.local.json, design §11), so the agent can offer `init --settings`,
 * and another when the project has no profile yet (the init workflow sets it up).
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { SETTINGS_FILE, settingsState } from '../lib/claude-settings.js';
import { PROFILE_FILE } from '../lib/index.js';
import { findProject, findRepoRoot } from '../lib/project.js';
import { readAway } from '../lib/away.js';
import { buildIndex } from '../lib/index.js';
import { readIssues } from '../lib/issues.js';
import { researchHint } from '../lib/patch.js';
import { changedSince, hasContent, isPublic } from '../lib/survey.js';
import { readAgent } from '../lib/server/agent.js';
import { readEvents } from '../lib/server/events.js';
import { apiRequest, liveServer } from '../lib/server/runtime.js';
import { isExcluded } from './init.js';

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
    const root = findRepoRoot(values.dir ?? process.cwd()) ?? resolve(values.dir ?? process.cwd());
    const seen = isPublic(root);
    process.stderr.write(`vision-ide status: no .vision-ide/ folder here or above (run init first)\nthis folder: ${hasContent(root) ? 'an existing project (after init, run vision-ide workflow adopt)' : 'nothing built yet (after init, run vision-ide workflow init)'}; on GitHub: ${seen === null ? 'not known' : seen ? 'PUBLIC, so a committed plan can be read by anyone (init --private keeps it on this computer)' : 'private'}\n`);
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
  const index = buildIndex(project.visionDir);
  const open = index.chapters.filter((c) => c.data.status === 'open').length;
  if (!profile) {
    lines.push(hasContent(project.root) ? 'profile: none yet, and this project exists already: run vision-ide workflow adopt (it scans the code and fills in the map)'
      : 'profile: none yet (vision-ide workflow init sets up the profile, the vision and the first graphs)');
    if (isPublic(project.root) && !isExcluded(project.root)) lines.push('on GitHub: PUBLIC, so a committed plan can be read by anyone: offer vision-ide init --private');
  } else if (open) lines.push(`setup: ${open} of ${index.chapters.length} chapters still open (vision-ide workflow align goes on with them)`, ...researchHint(index).map((h) => `setup: ${h}`));
  const issues = readIssues(project.visionDir).filter((i) => i.status === 'new').length;
  if (issues) lines.push(`issues: ${issues} not in the work graph yet (vision-ide issues)`);
  const changed = changedSince(project.root, index);
  if (changed && (changed.nodes.size || changed.docs.size)) lines.push(`changed since the last look: ${changed.nodes.size} parts of the map, ${changed.docs.size} linked documents (vision-ide scan --changed)`);
  if (readAway(project.visionDir).on) lines.push('away: the user is away and wants you to go on (vision-ide away next)');
  if (settings !== 'ok') lines.push(`permissions: ${SETTINGS_NOTES[settings]}`);
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}
