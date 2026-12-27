#!/usr/bin/env node
// @ts-check
/**
 * vision-ide CLI: the single entry point for every subcommand.
 *
 * The interface is fixed in docs/design.md §7.
 *
 * Exit codes: 0 ok · 1 usage error or failure.
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { skillVersion } from './lib/version.js';

/**
 * @typedef {object} Command
 * @property {string} name
 * @property {string} args     usage synopsis shown after the name
 * @property {string} summary  one line for --help
 * @property {string} task     plan task that implements it (docs/plan.md)
 * @property {(argv: string[]) => Promise<number> | number} run
 */

/** @type {readonly Command[]} */
export const COMMANDS = Object.freeze([
  {
    name: 'init', args: '[--private] [--settings] [--usage] [--claude-md] [--dir path]', summary: 'create .vision-ide/ in this repo; add the .gitignore/.gitattributes lines', task: 'T0.10',
    run: async (argv) => (await import('./commands/init.js')).run(argv),
  },
  {
    name: 'serve', args: '[--no-open] [--dir path]', summary: 'start the server in the background (or reuse it); print the URL', task: 'T0.6',
    run: async (argv) => (await import('./commands/serve.js')).run(argv),
  },
  {
    name: 'stop', args: '[--dir path]', summary: 'stop the server', task: 'T0.6',
    run: async (argv) => (await import('./commands/stop.js')).run(argv),
  },
  {
    name: 'status', args: '[--json] [--dir path]', summary: 'show server and agent status', task: 'T0.6',
    run: async (argv) => (await import('./commands/status.js')).run(argv),
  },
  {
    name: 'listen', args: '[--dir path]', summary: 'Monitor command: one line per batch of user sends', task: 'T0.7',
    run: async (argv) => (await import('./commands/listen.js')).run(argv),
  },
  {
    name: 'pending', args: '[--json] [--dir path]', summary: 'print user events not yet acknowledged', task: 'T0.7',
    run: async (argv) => (await import('./commands/pending.js')).run(argv),
  },
  {
    name: 'ack', args: '<seq> [--dir path]', summary: 'acknowledge events up to <seq>', task: 'T0.7',
    run: async (argv) => (await import('./commands/ack.js')).run(argv),
  },
  {
    name: 'say', args: '[--status s] [--node id] [--file f] [text | stdin]', summary: 'post a message to the page', task: 'T0.7',
    run: async (argv) => (await import('./commands/say.js')).run(argv),
  },
  {
    name: 'chat', args: '[--last n] [--dir path]', summary: "print the page's latest chat messages (catching up after /clear)", task: 'T0.10',
    run: async (argv) => (await import('./commands/chat.js')).run(argv),
  },
  {
    name: 'wait', args: '[--after seq] [--timeout s]', summary: 'block until new events (hosts without a Monitor)', task: 'T0.7',
    run: async (argv) => (await import('./commands/wait.js')).run(argv),
  },
  {
    name: 'notify', args: '--hook | <message>', summary: 'show a Notification hook as a banner in the page', task: 'T0.7',
    run: async (argv) => (await import('./commands/notify.js')).run(argv),
  },
  {
    name: 'patch', args: '[--check] [--json] [--file f] [--dir path]', summary: 'apply a validated change to .vision-ide/ (YAML or JSON on stdin)', task: 'T0.4',
    run: async (argv) => (await import('./commands/patch.js')).run(argv),
  },
  {
    name: 'validate', args: '[--json] [--dir path]', summary: 'check .vision-ide/ against schemas and invariants', task: 'T0.3',
    run: async (argv) => (await import('./commands/validate.js')).run(argv),
  },
  {
    name: 'lint', args: '[--json] [--dir path]', summary: 'report stale research, questions, decisions and code drift', task: 'T0.5',
    run: async (argv) => (await import('./commands/lint.js')).run(argv),
  },
  {
    name: 'archive', args: '<node-id> [--check] [--json] [--dir path]', summary: "move a done leaf's finished records to archive/", task: 'T0.5',
    run: async (argv) => (await import('./commands/archive.js')).run(argv),
  },
  {
    name: 'workflow', args: '[id] [--dir path]', summary: 'list the workflows, or print one with what to do at each step', task: 'T2.1',
    run: async (argv) => (await import('./commands/workflow.js')).run(argv),
  },
  {
    name: 'next', args: '[--json] [--dir path]', summary: 'what to work on: ready leaves, what waits for an answer, the critical path', task: 'T1.1',
    run: async (argv) => (await import('./commands/next.js')).run(argv),
  },
  {
    name: 'answer', args: '[<question-id> <choice> [note]] [--dir path]', summary: 'record answers from the chat (one, or a YAML list on stdin)', task: 'T2.1',
    run: async (argv) => (await import('./commands/answer.js')).run(argv),
  },
  {
    name: 'research', args: '[words… | note-id] [--json] [--dir path]', summary: 'earlier research: notes by key words (fresh or stale), or one note in full', task: 'T2.7',
    run: async (argv) => (await import('./commands/research.js')).run(argv),
  },
  {
    name: 'concerns', args: '[--moment m] [--node id] [--json] [--dir path]', summary: 'the concerns to raise now, ranked, with evidence', task: 'T2.5',
    run: async (argv) => (await import('./commands/concerns.js')).run(argv),
  },
  {
    name: 'detect', args: '<concern-id> [--json] [--dir path]', summary: "run one concern's detectors: is it handled, and the evidence", task: 'T2.4',
    run: async (argv) => (await import('./commands/detect.js')).run(argv),
  },
  {
    name: 'templates', args: '[name]', summary: 'the question formats: list them, or print one with its fields and an example', task: 'T1.6',
    run: async (argv) => (await import('./commands/templates.js')).run(argv),
  },
  {
    name: 'render-context', args: '<node-id> [--dir path]', summary: 'everything an agent needs to work on one node, in fixed sections', task: 'T2.8',
    run: async (argv) => (await import('./commands/render-context.js')).run(argv),
  },
  {
    name: 'scan', args: '[--changed | --mark] [--json] [--dir path]', summary: "facts about an existing repo, without a model; what changed since the last look", task: 'Phase A',
    run: async (argv) => (await import('./commands/scan.js')).run(argv),
  },
  {
    name: 'progress', args: '<phase> [step] [--at n] [--of n] | --end', summary: "show on the page what a long job is doing now", task: 'Phase A',
    run: async (argv) => (await import('./commands/progress.js')).run(argv),
  },
  {
    name: 'issues', args: '[check | add | map | dismiss | restore] [ids] [--node id]', summary: "issues waiting to be woven into the work graph; compare the sources", task: 'Phase A',
    run: async (argv) => (await import('./commands/issues.js')).run(argv),
  },
  {
    name: 'stage', args: '<node-id> [start | done | fail | release] [--said s] [--why s] [--to stage]', summary: "where a node stands in its workflow, what to do there, and moving it on", task: 'Phase C',
    run: async (argv) => (await import('./commands/stage.js')).run(argv),
  },
  {
    name: 'branch', args: '<group-id> [status | commit | push | pr | close] [-m msg]', summary: "a group's branch in a worktree of its own; never the main branch", task: 'Phase D',
    run: async (argv) => (await import('./commands/branch.js')).run(argv),
  },
  {
    name: 'guard', args: '[install | remove]', summary: "keep the agent off the main branch; what protects it now", task: 'Phase D',
    run: async (argv) => (await import('./commands/guard.js')).run(argv),
  },
  {
    name: 'review', args: '<node-id> [--dir path]', summary: "store the manual for a human review (markdown on stdin)", task: 'Phase D',
    run: async (argv) => (await import('./commands/review.js')).run(argv),
  },
  {
    name: 'away', args: '[start | next | wait | skip | finish]', summary: "work while the user is away: what to do now, pausing at the limit", task: 'Phase E',
    run: async (argv) => (await import('./commands/away.js')).run(argv),
  },
  {
    name: 'statusline', args: '[--then command]', summary: "Claude Code's status line: keeps how much of the limit is used", task: 'Phase E',
    run: async (argv) => (await import('./commands/statusline.js')).run(argv),
  },
]);

/** @returns {string} the skill version from its package.json */
export function version() {
  return skillVersion();
}

/** @returns {string} */
export function helpText() {
  const width = Math.max(...COMMANDS.map((c) => `${c.name} ${c.args}`.trimEnd().length));
  const lines = COMMANDS.map((c) => {
    const usage = `${c.name} ${c.args}`.trimEnd().padEnd(width);
    return `  ${usage}  ${c.summary}`;
  });
  return [
    `vision-ide ${version().split('+')[0]}`,
    '',
    'Usage: node <skill-dir>/scripts/vision-ide.mjs <command> [options]',
    '',
    'Commands:',
    ...lines,
    '',
    'Exit codes: 0 ok, 1 usage error or failure.',
    '',
  ].join('\n');
}

/**
 * @param {string[]} argv arguments after the script path
 * @returns {Promise<number>} exit code
 */
export async function main(argv) {
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h' || name === 'help') {
    process.stdout.write(helpText());
    return 0;
  }
  if (name === '--version' || name === '-v') {
    process.stdout.write(`${version().split('+')[0]}\n`);
    return 0;
  }
  const command = COMMANDS.find((c) => c.name === name);
  if (!command) {
    process.stderr.write(`vision-ide: unknown command "${name}". Run with --help for the list.\n`);
    return 1;
  }
  try {
    return await command.run(rest);
  } catch (err) {
    // Bad options (from node:util parseArgs) are usage errors, not crashes.
    const code = /** @type {{ code?: unknown }} */ (err).code;
    if (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS')) {
      process.stderr.write(`vision-ide ${name}: ${err instanceof Error ? err.message : String(err)}\nUsage: ${name} ${command.args}\n`);
      return 1;
    }
    throw err;
  }
}

// Run only when executed directly (also through a symlink), not when imported by tests.
const invoked = process.argv[1] ? realpathSync(process.argv[1]) : '';
if (invoked === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`vision-ide: ${err instanceof Error ? err.stack : String(err)}\n`);
      process.exitCode = 1;
    },
  );
}
