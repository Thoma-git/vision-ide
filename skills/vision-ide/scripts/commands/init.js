// @ts-check
/**
 * `vision-ide init [--private] [--settings] [--usage] [--claude-md] [--dir path]`: set up vision-ide in this repo
 * (design §4.1, §7, §11; G16, G19, G20).
 *
 * It creates `.vision-ide/` with a README at the repository root (the folder holding
 * `.git`, or the given or current folder outside git), and adds one line each to
 * `.gitignore` (runtime/ is per-machine state) and `.gitattributes` (signals.jsonl merges
 * by union). With --settings it adds vision-ide's allow rule and banner hook to
 * `.claude/settings.local.json` (lib/claude-settings.js), so its commands stop asking for
 * permission. With --claude-md it also adds a pointer line to CLAUDE.md (or to AGENTS.md
 * when only that exists), so sessions without the skill know the project uses it. With
 * --private the whole folder stays on this computer (VISION §19 H3): it goes into the
 * repository's own exclude list instead of the shared files. With --usage the status line
 * tells vision-ide how much of the usage limit is left (design §16.7).
 *
 * It is idempotent: what exists is left alone, and every change is printed, so the agent
 * can show the user exactly what was written outside `.vision-ide/`. The project profile
 * and the first graphs come from the init conversation, through `patch`.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { installUsage, keepOutOfGit, writeSettings } from '../lib/claude-settings.js';
import { findProject, findRepoRoot, VISION_DIR } from '../lib/project.js';

export const README = `# .vision-ide

This folder is the project's plan, kept by the vision-ide skill: the system map (\`system/\`), the
work graph (\`work/\`), and the decisions, questions and research behind them (\`decisions/\`,
\`questions/\`, \`research/\`; finished ones move to \`archive/\`). \`runtime/\` is per-machine state
and is not committed. Open it with \`/vision-ide\` in Claude Code. Change these files through
vision-ide, which validates every change; after a hand edit, run \`vision-ide validate\`.
`;
export const GITIGNORE_LINE = `${VISION_DIR}/runtime/`;
export const GITATTRIBUTES_LINE = `${VISION_DIR}/signals.jsonl merge=union`;
export const POINTER_LINE = `- This project is planned with vision-ide: the system map, roadmap and decisions are in \`${VISION_DIR}/\` (see its README). Open it with \`/vision-ide\`; don't edit those files by hand.`;

/**
 * @param {string[]} argv
 * @returns {number}
 */
export function run(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { private: { type: 'boolean', default: false }, usage: { type: 'boolean', default: false }, settings: { type: 'boolean', default: false }, 'claude-md': { type: 'boolean', default: false }, dir: { type: 'string' } },
    strict: true,
  });
  const start = resolve(values.dir ?? process.cwd());
  const root = findProject(start)?.root ?? (values.dir !== undefined ? start : findRepoRoot(start) ?? start);
  /** @type {string[]} */
  const done = [];

  const visionDir = join(root, VISION_DIR);
  if (existsSync(join(visionDir, 'README.md'))) {
    done.push(`${VISION_DIR}/ is already set up in ${root}`);
  } else {
    mkdirSync(visionDir, { recursive: true });
    writeFileSync(join(visionDir, 'README.md'), README);
    done.push(`created ${VISION_DIR}/README.md in ${root}`);
  }
  if (values.private) done.push(keepOutOfGit(root, `${VISION_DIR}/`) ?? `${VISION_DIR}/ is out of git already`);
  else if (!isExcluded(root)) {
    done.push(addLine(root, '.gitignore', GITIGNORE_LINE, [GITIGNORE_LINE, `/${GITIGNORE_LINE}`, `${VISION_DIR}/runtime`, `/${VISION_DIR}/runtime`]));
    done.push(addLine(root, '.gitattributes', GITATTRIBUTES_LINE, [GITATTRIBUTES_LINE]));
  }
  let ok = true;
  if (values.usage) {
    const usage = installUsage(root);
    ok = usage.ok;
    done.push(...usage.lines);
  }
  if (values.settings) {
    const settings = writeSettings(root);
    ok &&= settings.ok;
    done.push(...settings.lines);
  }
  if (values['claude-md']) {
    const file = !existsSync(join(root, 'CLAUDE.md')) && existsSync(join(root, 'AGENTS.md')) ? 'AGENTS.md' : 'CLAUDE.md';
    const present = [join(root, 'CLAUDE.md'), join(root, 'AGENTS.md')].some((p) => existsSync(p) && readFileSync(p, 'utf8').includes(`\`${VISION_DIR}/\``));
    done.push(present ? 'the vision-ide pointer is already in CLAUDE.md or AGENTS.md' : addLine(root, file, POINTER_LINE, [POINTER_LINE]));
  }
  if (!findRepoRoot(root)) done.push('note: this folder is not in a git repository; code-drift checks need git');
  process.stdout.write(`${done.join('\n')}\nnext: vision-ide serve\n`);
  return ok ? 0 : 1;
}

/** Is the whole folder kept out of git (an earlier init --private)? @param {string} root */
export const isExcluded = (root) => spawnSync('git', ['check-ignore', '-q', `${VISION_DIR}/README.md`], { cwd: root }).status === 0;

/**
 * Append a line to a file unless one of `same` is already a line of it.
 * @param {string} root @param {string} file @param {string} line @param {string[]} same
 * @returns {string} what happened
 */
function addLine(root, file, line, same) {
  const path = join(root, file);
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (text.split(/\r?\n/).some((l) => same.includes(l.trim()))) return `${file} already has: ${line}`;
  appendFileSync(path, `${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
  return `${text ? 'added to' : 'created'} ${file}: ${line}`;
}
