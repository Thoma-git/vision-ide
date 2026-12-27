// @ts-check
/**
 * `vision-ide say [--status working|waiting] [--node id] [--file f] [text…]`: post a
 * markdown message to the page's chat (design §6.3). The page renders it as text, never
 * as raw HTML. `--status` also sets the agent status shown in the page.
 *
 * Without text and --file, the message is read from stdin, so the agent can pass markdown
 * in a quoted heredoc (`<<'EOF'`): backticks and `$` then reach the page unchanged.
 * `--file -` reads stdin too.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { findProject } from '../lib/project.js';
import { apiRequest, liveServer } from '../lib/server/runtime.js';

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { status: { type: 'string' }, node: { type: 'string' }, file: { type: 'string' }, dir: { type: 'string' } },
    allowPositionals: true,
    strict: true,
  });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide say: ${message}\n`);
    return 1;
  };
  if (values.status !== undefined && values.status !== 'working' && values.status !== 'waiting') return fail('--status is working or waiting');
  let text;
  try {
    if (values.file !== undefined) text = readFileSync(values.file === '-' ? 0 : values.file, 'utf8');
    else if (positionals.length) text = positionals.join(' ');
    else text = process.stdin.isTTY ? '' : readFileSync(0, 'utf8');
  } catch (err) {
    return fail(`can't read ${values.file}: ${/** @type {Error} */ (err).message}`);
  }
  if (!text.trim()) return fail('nothing to say: give the text, --file <path>, or the text on stdin');
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const info = await liveServer(project.visionDir);
  if (!info) return fail('the server is not running (start it with vision-ide serve)');
  const { status, json } = await apiRequest(info, 'POST', '/api/agent/say', { body: { text, node: values.node, status: values.status } });
  if (status !== 200) return fail(json?.error ?? `the server answered ${status}`);
  process.stdout.write('posted to the page\n');
  return 0;
}
