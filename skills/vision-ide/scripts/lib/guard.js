// @ts-check
/**
 * The guard (VISION §19 H12; design §16.5): a PreToolUse hook that refuses the agent's commits,
 * merges and pushes to the main branch, and merging a pull request. It reads the command
 * text, so it catches the ordinary ways, not a script that hides one: the protection on
 * the server is the real one.
 */
import { resolve } from 'node:path';
import { mainBranch } from './branches.js';
import { git } from './survey.js';

/** Words of one simple command; quotes are honoured, variables aren't. @param {string} s @returns {string[]} */
const words = (s) => [...s.matchAll(/(?:[^\s"']+|"(?:\\.|[^"\\])*"|'[^']*')+/g)].map(([w]) => w.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, (_m, a, b) => a ?? b));
/** Simple commands in order; heredoc bodies are text, not commands. @param {string} command @returns {string[]} */
function simpleCommands(command) {
  const text = command.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, '$3').replace(/\\\n/g, ' ');
  /** @type {string[]} */
  const out = [''];
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = '';
      out[out.length - 1] += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      out[out.length - 1] += c;
    } else if (/[;&|\n(){}`]/.test(c)) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

const WRITES = new Set(['commit', 'merge', 'cherry-pick', 'revert', 'am', 'rebase']);
/** git options that take a value of their own, before the subcommand */
const VALUED = new Set(['-c', '--git-dir', '--work-tree', '--namespace']);

/**
 * Why a shell command must not run, or null.
 * @param {string} command @param {string} cwd
 * @param {{ main?: (dir: string) => string, branch?: (dir: string) => string }} [look]  for tests
 * @returns {string | null}
 */
export function forbidden(command, cwd, { main = mainBranch, branch = (dir) => git(dir, ['branch', '--show-current'])?.trim() ?? '' } = {}) {
  let dir = cwd;
  /** @type {Map<string, string>} the branch a folder is on after a switch in this command */
  const switched = new Map();
  for (const simple of simpleCommands(command)) {
    const w = words(simple);
    while (w.length && (/^\w+=/.test(w[0]) || ['sudo', 'env', 'command', 'exec', 'time', 'nohup'].includes(w[0]))) w.shift();
    const program = w[0]?.split('/').at(-1);
    if (program === 'cd' && w[1]) dir = resolve(dir, w[1]);
    if (program === 'gh') {
      if (w.includes('pr') && w.includes('merge')) return 'merging a pull request';
      if (w[1] === 'api' && /\/merge\b|mergePullRequest/.test(simple)) return 'merging a pull request';
    }
    if (/vision-ide\.mjs/.test(simple) && w.includes('guard') && w.includes('remove')) return "removing the main branch's protection";
    if (program !== 'git') continue;
    let at = dir;
    let i = 1;
    for (; i < w.length && w[i].startsWith('-'); i++) {
      if (w[i] === '-C') at = resolve(at, w[++i] ?? '.');
      else if (VALUED.has(w[i])) i++;
    }
    const [sub, ...args] = w.slice(i);
    const name = main(at);
    const on = switched.get(at) ?? branch(at);
    const isMain = (/** @type {string} */ ref) => ref.replace(/^\+/, '').replace(/^refs\/heads\//, '') === name;
    const plain = args.filter((a) => !a.startsWith('-'));
    if ((sub === 'switch' || sub === 'checkout') && args.some((a) => /^-[BC]$|^--force-create$/.test(a)) && plain.some((r) => r === name)) return `moving ${name}`;
    if (sub === 'switch' || sub === 'checkout') {
      if (plain.length && !args.includes('--')) switched.set(at, plain[0]);
    } else if (WRITES.has(sub) && on === name && !args.some((a) => a === '--abort' || a === '--dry-run')) {
      return `git ${sub} on ${name}`;
    } else if (sub === 'reset' && on === name && args.some((a) => /^--(hard|soft|mixed|keep|merge)$/.test(a)) && plain.some((r) => r !== 'HEAD' && r !== '@')) {
      return `moving ${name}`;
    } else if (sub === 'pull' && on === name && plain.slice(1).some((r) => !isMain(r))) {
      // A plain pull only fetches what the user merged; another branch would be merged into main.
      return `merging into ${name}`;
    } else if (sub === 'fetch' && plain.slice(1).some((r) => r.includes(':') && isMain(r.slice(r.lastIndexOf(':') + 1)))) {
      return `moving ${name}`;
    } else if (sub === 'push') {
      if (args.includes('--all') || args.includes('--mirror')) return `pushing every branch, ${name} included`;
      const refs = plain.slice(1);
      if (refs.some((r) => isMain(r.includes(':') ? r.slice(r.lastIndexOf(':') + 1) : r === 'HEAD' ? on : r))) return `pushing to ${name}`;
      if (!refs.length && on === name) return `pushing to ${name}`;
    } else if (sub === 'branch' && args.some((a) => /^(-f|--force|-D|-d|--delete|-M|-m|--move)$/.test(a)) && plain.some(isMain)) {
      return `moving or deleting ${name}`;
    } else if (sub === 'update-ref' && plain.some((r) => r === `refs/heads/${name}`)) return `moving ${name}`;
  }
  return null;
}

/** The hook's answer to one tool call, or null to say nothing. @param {any} input */
export function guardAnswer(input) {
  const why = /merge_pull_request/.test(String(input?.tool_name)) ? 'merging a pull request'
    : typeof input?.tool_input?.command === 'string' ? forbidden(input.tool_input.command, String(input.cwd ?? process.cwd())) : null;
  if (!why) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: 'deny',
      permissionDecisionReason: `vision-ide protects the main branch: ${why} is the user's to do. Work on a group's branch (vision-ide branch <group>), open the pull request, and give the user the link. Only the user may switch this off, by running vision-ide guard remove.`,
    },
  };
}
