// @ts-check
/**
 * Command approvals (G21; design §11).
 *
 * A `command_passes` detector runs its command only when the sha256 of the command's exact
 * text is in runtime/approvals.json. Changing one character makes it a new, unapproved
 * command. Approval comes only from the page: the server writes this file when the user
 * presses Approve (`approve-command`), and no CLI command writes it. The agent's own
 * commands run without a prompt, so a CLI approval would let any file in the repo run
 * anything.
 *
 * approvals.json: `{"approved": {"<sha256>": {"cmd", "concern", "file", "at"}}}`. The
 * command text is kept so the file can be read and trimmed by hand.
 *
 * command-results.json keeps the last result of each command `vi detect` ran, so
 * `vi concerns` can use it without running the command again:
 * `{"<sha256>": {"state", "evidence", "confidence", "at"}}`.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadConcerns } from './concerns.js';
import { RUNTIME_DIR } from './lock.js';
import { SKILL_DIR } from './workflows.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {{ cmd: string, concern?: string, file?: string, at?: string }} Approval */
/**
 * A command a concern wants to run.
 * @typedef {object} ConcernCommand
 * @property {string} cmd
 * @property {string} hash
 * @property {string} concern
 * @property {string} file     where it comes from: `.vision-ide/concerns/<id>.yaml`, or the skill's own file
 * @property {number} timeout  seconds
 */

export const APPROVALS_FILE = `${RUNTIME_DIR}/approvals.json`;
export const COMMAND_RESULTS_FILE = `${RUNTIME_DIR}/command-results.json`;
/** Seconds a command may run when its detector gives no timeout. */
export const DEFAULT_TIMEOUT = 60;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {string} cmd @returns {string} sha256 of the exact text, hex */
export const commandHash = (cmd) => createHash('sha256').update(cmd, 'utf8').digest('hex');

/**
 * @param {string} visionDir
 * @returns {Map<string, Approval>}  hash → approval; empty when there is no file
 */
export function readApprovals(visionDir) {
  try {
    const data = JSON.parse(readFileSync(join(visionDir, ...APPROVALS_FILE.split('/')), 'utf8'));
    return new Map(Object.entries(isMap(data) && isMap(data.approved) ? data.approved : {}).filter(([, v]) => isMap(v) && typeof v.cmd === 'string')
      .map(([k, v]) => [k, /** @type {Approval} */ (v)]));
  } catch {
    return new Map();
  }
}

/**
 * Add approvals. Only the server calls this, for an `approve-command` event from the page.
 * @param {string} visionDir
 * @param {ConcernCommand[]} commands
 * @param {Date} now
 */
export function writeApprovals(visionDir, commands, now) {
  const approved = Object.fromEntries(readApprovals(visionDir));
  const at = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  for (const c of commands) approved[c.hash] = { cmd: c.cmd, concern: c.concern, file: c.file, at };
  writeJson(join(visionDir, ...APPROVALS_FILE.split('/')), { approved });
}

/** @typedef {{ state: string, evidence: string[], confidence: number, at: string }} CommandResult */

/**
 * @param {string} visionDir
 * @returns {Map<string, CommandResult>}  hash → the last result `vi detect` got
 */
export function readCommandResults(visionDir) {
  try {
    const data = JSON.parse(readFileSync(join(visionDir, ...COMMAND_RESULTS_FILE.split('/')), 'utf8'));
    return new Map(Object.entries(isMap(data) ? data : {}).filter(([, v]) => isMap(v) && typeof v.state === 'string' && Array.isArray(v.evidence))
      .map(([k, v]) => [k, /** @type {CommandResult} */ (v)]));
  } catch {
    return new Map();
  }
}

/**
 * Keep the result of a command that ran.
 * @param {string} visionDir
 * @param {string} hash
 * @param {Omit<CommandResult, 'at'>} result
 * @param {Date} now
 */
export function saveCommandResult(visionDir, hash, result, now) {
  const results = Object.fromEntries(readCommandResults(visionDir));
  results[hash] = { ...result, at: now.toISOString().replace(/\.\d{3}Z$/, 'Z') };
  writeJson(join(visionDir, ...COMMAND_RESULTS_FILE.split('/')), results);
}

/** Write a runtime JSON file whole (a temp file, then a rename). @param {string} path @param {unknown} data */
function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(tmp, path);
}

/**
 * Every command the concerns in effect want to run, in concern order.
 * @param {ProjectIndex} index
 * @param {string} [skillDir]
 * @returns {ConcernCommand[]}
 */
export function concernCommands(index, skillDir = SKILL_DIR) {
  /** @type {ConcernCommand[]} */
  const out = [];
  for (const c of loadConcerns(index, skillDir).active.values()) {
    const file = c.source === 'project' ? `.vision-ide/${c.file}` : `${c.file} (shipped with the skill)`;
    for (const det of Array.isArray(c.data.detectors) ? c.data.detectors : []) {
      if (!isMap(det) || det.type !== 'command_passes' || typeof det.cmd !== 'string' || !det.cmd.trim()) continue;
      const timeout = Number.isInteger(det.timeout) ? Number(det.timeout) : DEFAULT_TIMEOUT;
      out.push({ cmd: det.cmd, hash: commandHash(det.cmd), concern: c.id, file, timeout });
    }
  }
  return out;
}

/**
 * The commands that still need the user's approval (what the page lists).
 * @param {ProjectIndex} index
 * @param {string} [skillDir]
 * @returns {ConcernCommand[]}
 */
export function pendingCommands(index, skillDir = SKILL_DIR) {
  const approved = readApprovals(index.visionDir);
  return concernCommands(index, skillDir).filter((c) => !approved.has(c.hash));
}
