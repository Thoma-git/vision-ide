// @ts-check
/**
 * vision-ide's entries in the project's `.claude/settings.local.json` (design §11, G19):
 * allow rules for the skill's own CLI and for loading the skill (a session cleared while
 * the Monitor runs loads it again on the next wake line), and the Notification hook that
 * shows "needs you in the terminal" on the page.
 *
 * Why settings and not the skill's frontmatter: the skill's `allowed-tools` grant ends
 * when the user next types in the terminal, and frontmatter hooks are removed on /clear
 * and can't name the skill's folder (`${CLAUDE_SKILL_DIR}` isn't filled in there). The
 * settings file is the user's own, kept out of git, and Claude Code reloads it while it
 * runs. `init --settings` writes it only when the user agreed.
 *
 * Both entries name the CLI by the path the agent runs it with (`process.argv[1]`, which
 * keeps links as typed), so they match its commands exactly. Entries for another copy of
 * the CLI (a moved or updated install) are replaced.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SETTINGS_FILE = '.claude/settings.local.json';
export const HOOK_MATCHER = 'permission_prompt|elicitation_dialog';
export const SKILL_RULE = 'Skill(vision-ide)';
const OUR_RULE = /^Bash\(node "[^"]*\/vision-ide\.mjs" \*\)$/;
const OUR_HOOK = /^node "[^"]*\/vision-ide\.mjs" notify --hook$/;

/** @returns {string} the CLI's path as it was run (falls back to the module's own path) */
export function cliPath() {
  const arg = process.argv[1];
  return arg && /vision-ide\.mjs$/.test(arg) ? resolve(arg) : fileURLToPath(new URL('../vision-ide.mjs', import.meta.url));
}

/** @param {string} cli */
export const allowRule = (cli) => `Bash(node "${cli}" *)`;
/** @param {string} cli */
export const hookCommand = (cli) => `node "${cli}" notify --hook`;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * @param {string} root
 * @returns {{ data: Record<string, any> | null, error?: string }} null data: no file yet
 */
function readSettings(root) {
  const path = join(root, SETTINGS_FILE);
  if (!existsSync(path)) return { data: null };
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    return isMap(data) ? { data } : { data: null, error: 'it is not a JSON object' };
  } catch (err) {
    return { data: null, error: `it is not valid JSON (${/** @type {Error} */ (err).message})` };
  }
}

/** @param {any} entry @param {string} command */
const hasOurHook = (entry, command) => isMap(entry) && entry.matcher === HOOK_MATCHER && Array.isArray(entry.hooks)
  && entry.hooks.some((/** @type {any} */ h) => isMap(h) && h.command === command);

/**
 * Whether the settings let this CLI run without prompts and show the banner.
 * @param {string} root
 * @param {string} [cli]
 * @returns {'ok' | 'missing' | 'stale' | 'unreadable'} stale: they name another copy
 */
export function settingsState(root, cli = cliPath()) {
  const { data, error } = readSettings(root);
  if (error) return 'unreadable';
  const allow = data?.permissions?.allow;
  const hooks = data?.hooks?.Notification;
  const rulesOk = Array.isArray(allow) && allow.includes(allowRule(cli)) && allow.includes(SKILL_RULE);
  const hookOk = Array.isArray(hooks) && hooks.some((e) => hasOurHook(e, hookCommand(cli)));
  if (rulesOk && hookOk) return 'ok';
  const otherRule = Array.isArray(allow) && allow.some((r) => typeof r === 'string' && OUR_RULE.test(r) && r !== allowRule(cli));
  const otherHook = Array.isArray(hooks) && hooks.some((e) => isMap(e) && Array.isArray(e.hooks)
    && e.hooks.some((/** @type {any} */ h) => isMap(h) && typeof h.command === 'string' && OUR_HOOK.test(h.command) && h.command !== hookCommand(cli)));
  return otherRule || otherHook ? 'stale' : 'missing';
}

/**
 * Add the allow rule and the hook (replacing entries for another copy of the CLI), keep
 * everything else in the file, and keep the file out of git.
 * @param {string} root
 * @param {string} [cli]
 * @returns {{ ok: boolean, lines: string[] }} what happened, for the user
 */
export function writeSettings(root, cli = cliPath()) {
  const { data: existing, error } = readSettings(root);
  if (error) return { ok: false, lines: [`left ${SETTINGS_FILE} alone: ${error}; fix it and run init --settings again`] };
  const data = existing ?? {};
  const before = JSON.stringify(data);
  const rule = allowRule(cli);
  const command = hookCommand(cli);

  if (!isMap(data.permissions)) data.permissions = {};
  /** @type {unknown[]} */
  const allow = Array.isArray(data.permissions.allow) ? data.permissions.allow : [];
  data.permissions.allow = allow.filter((r) => r === rule || typeof r !== 'string' || !OUR_RULE.test(r));
  if (!data.permissions.allow.includes(rule)) data.permissions.allow.push(rule);
  if (!data.permissions.allow.includes(SKILL_RULE)) data.permissions.allow.push(SKILL_RULE);

  if (!isMap(data.hooks)) data.hooks = {};
  /** @type {any[]} */
  const entries = Array.isArray(data.hooks.Notification) ? data.hooks.Notification : [];
  if (!entries.some((e) => hasOurHook(e, command))) {
    data.hooks.Notification = entries
      .map((e) => (isMap(e) && Array.isArray(e.hooks)
        ? { ...e, hooks: e.hooks.filter((/** @type {any} */ h) => !(isMap(h) && typeof h.command === 'string' && OUR_HOOK.test(h.command))) }
        : e))
      .filter((e) => !isMap(e) || !Array.isArray(e.hooks) || e.hooks.length > 0)
      .concat([{ matcher: HOOK_MATCHER, hooks: [{ type: 'command', command, timeout: 5 }] }]);
  }

  /** @type {string[]} */
  const lines = [];
  if (JSON.stringify(data) === before) {
    lines.push(`${SETTINGS_FILE} already lets vision-ide's commands run without asking and has the banner hook`);
  } else {
    const path = join(root, SETTINGS_FILE);
    mkdirSync(dirname(path), { recursive: true });
    // Claude Code watches this file: write it whole, then swap it in.
    writeFileSync(`${path}.tmp`, `${JSON.stringify(data, null, 2)}\n`);
    renameSync(`${path}.tmp`, path);
    lines.push(`${existing ? 'updated' : 'created'} ${SETTINGS_FILE}: vision-ide's own commands, and loading the skill, run without asking (${rule}, ${SKILL_RULE}); a hook shows "needs you in the terminal" on the page`);
  }
  const excluded = keepOutOfGit(root);
  if (excluded) lines.push(excluded);
  return { ok: true, lines };
}

// ---- the guard and the status line (design §16.5, §16.7) --------------------------------

const GUARD_MATCHER = 'Bash|mcp__.*merge_pull_request';
const OUR_GUARD = /^node "[^"]*\/vision-ide\.mjs" guard --hook$/;
const OUR_STATUSLINE = /^node "[^"]*\/vision-ide\.mjs" statusline\b/;
/** @param {string} cli */
const guardCommand = (cli) => `node "${cli}" guard --hook`;

/** @param {any} data @returns {string[]} the guard commands in a settings object */
const guards = (data) => (Array.isArray(data?.hooks?.PreToolUse) ? data.hooks.PreToolUse : [])
  .flatMap((/** @type {any} */ e) => (isMap(e) && e.matcher === GUARD_MATCHER && Array.isArray(e.hooks) ? e.hooks.map((/** @type {any} */ h) => h?.command) : []))
  .filter((/** @type {any} */ c) => typeof c === 'string' && OUR_GUARD.test(c));

/** @param {string} root @param {string} [cli] @returns {'ok' | 'missing'} */
export const guardState = (root, cli = cliPath()) => (guards(readSettings(root).data).includes(guardCommand(cli)) ? 'ok' : 'missing');

/** @param {string} root @param {Record<string, any>} data */
function save(root, data) {
  const path = join(root, SETTINGS_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

/** @param {Record<string, any>} data takes our guard out */
function dropGuard(data) {
  if (!Array.isArray(data.hooks?.PreToolUse)) return;
  data.hooks.PreToolUse = data.hooks.PreToolUse
    .map((/** @type {any} */ e) => (isMap(e) && Array.isArray(e.hooks) ? { ...e, hooks: e.hooks.filter((/** @type {any} */ h) => !OUR_GUARD.test(String(h?.command))) } : e))
    .filter((/** @type {any} */ e) => !isMap(e) || !Array.isArray(e.hooks) || e.hooks.length > 0);
  if (!data.hooks.PreToolUse.length) delete data.hooks.PreToolUse;
}

/** @param {string} root @param {string} [cli] @returns {{ ok: boolean, lines: string[] }} */
export function installGuard(root, cli = cliPath()) {
  const { data: existing, error } = readSettings(root);
  if (error) return { ok: false, lines: [`left ${SETTINGS_FILE} alone: ${error}`] };
  if (guardState(root, cli) === 'ok') return { ok: true, lines: ['the main branch is protected already'] };
  const data = existing ?? {};
  dropGuard(data);
  if (!isMap(data.hooks)) data.hooks = {};
  data.hooks.PreToolUse = [...(Array.isArray(data.hooks.PreToolUse) ? data.hooks.PreToolUse : []), { matcher: GUARD_MATCHER, hooks: [{ type: 'command', command: guardCommand(cli), timeout: 10 }] }];
  save(root, data);
  const excluded = keepOutOfGit(root);
  return { ok: true, lines: [`added a hook to ${SETTINGS_FILE}: the agent can't commit, merge or push to the main branch, or merge a pull request`, ...(excluded ? [excluded] : [])] };
}

/** @param {string} root @returns {{ ok: boolean, lines: string[] }} */
export function removeGuard(root) {
  const { data, error } = readSettings(root);
  if (error) return { ok: false, lines: [`left ${SETTINGS_FILE} alone: ${error}`] };
  if (!data || !guards(data).length) return { ok: true, lines: ['there is no guard to remove'] };
  dropGuard(data);
  save(root, data);
  return { ok: true, lines: ['the guard is removed: the agent can reach the main branch again'] };
}

/** The user's own status line command, from the closest settings file that has one. @param {string} root */
function ownStatusLine(root) {
  for (const path of [join(root, SETTINGS_FILE), join(root, '.claude/settings.json'), join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json')]) {
    try {
      const command = JSON.parse(readFileSync(path, 'utf8')).statusLine?.command;
      if (typeof command === 'string' && !OUR_STATUSLINE.test(command)) return command;
    } catch {
      // no such file
    }
  }
  return null;
}

/** @param {string} root @param {string} [cli] */
export const usageState = (root, cli = cliPath()) => (String(readSettings(root).data?.statusLine?.command ?? '').startsWith(`node "${cli}" statusline`) ? 'ok' : 'missing');

/** Let the status line pass the usage numbers on; the user's own line keeps showing. @param {string} root @param {string} [cli] @returns {{ ok: boolean, lines: string[] }} */
export function installUsage(root, cli = cliPath()) {
  const { data: existing, error } = readSettings(root);
  if (error) return { ok: false, lines: [`left ${SETTINGS_FILE} alone: ${error}`] };
  if (usageState(root, cli) === 'ok') return { ok: true, lines: ['the status line passes the usage on already'] };
  const data = existing ?? {};
  // A status line of ours from another copy may already wrap the user's.
  const wrapped = / --then '((?:[^']|'\\'')*)'$/.exec(String(data.statusLine?.command ?? ''))?.[1].replaceAll("'\\''", "'");
  const own = wrapped ?? ownStatusLine(root);
  data.statusLine = { type: 'command', command: `node "${cli}" statusline${own ? ` --then '${own.replaceAll("'", "'\\''")}'` : ''}` };
  save(root, data);
  const excluded = keepOutOfGit(root);
  return { ok: true, lines: [`set the status line in ${SETTINGS_FILE}: it tells vision-ide how much of the usage limit is left${own ? ', and shows your own as before' : ''}`, ...(excluded ? [excluded] : [])] };
}

/**
 * Claude Code keeps settings.local.json out of git when it creates the file itself; when
 * init creates it, init does the same, in the repository's own `.git/info/exclude`.
 * @param {string} root
 * @param {string} [path]  another file or folder to keep out (init --private)
 * @returns {string | null} what was done, or null when nothing was needed or possible
 */
export function keepOutOfGit(root, path = SETTINGS_FILE) {
  const check = spawnSync('git', ['check-ignore', '-q', path], { cwd: root });
  if (check.error || check.status !== 1) return null; // no git, not a repository, or already ignored
  const where = spawnSync('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: root, encoding: 'utf8' });
  if (where.status !== 0 || !where.stdout.trim()) return null;
  const file = resolve(root, where.stdout.trim());
  mkdirSync(dirname(file), { recursive: true });
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}/${path}\n`);
  return `kept ${path} out of git (added to .git/info/exclude, which is not shared)`;
}
