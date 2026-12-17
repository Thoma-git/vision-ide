// @ts-check
/**
 * `vision-ide chat [--last n] [--dir path]`: the page's latest chat messages, oldest
 * first (design §6.4). For catching up when the conversation no longer shows them: a new
 * session, /clear or compaction. Long messages are cut, so the output stays small; it
 * reads runtime/ directly and works while the server is down.
 */
import { parseArgs } from 'node:util';
import { findProject } from '../lib/project.js';
import { readChat } from '../lib/server/events.js';

const MAX_CHARS = 600;

/**
 * @param {string[]} argv
 * @returns {number}
 */
export function run(argv) {
  const { values } = parseArgs({ args: argv, options: { last: { type: 'string', default: '6' }, dir: { type: 'string' } }, strict: true });
  const last = Number(values.last);
  if (!Number.isInteger(last) || last < 1 || last > 200) {
    process.stderr.write('vision-ide chat: --last takes a number from 1 to 200\n');
    return 1;
  }
  const project = findProject(values.dir ?? process.cwd());
  if (!project) {
    process.stderr.write('vision-ide chat: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  const messages = readChat(project.visionDir, last);
  if (!messages.length) {
    process.stdout.write('no chat messages yet\n');
    return 0;
  }
  const lines = messages.map((m) => {
    const who = m.from === 'agent' ? 'you (agent)' : `user${typeof m.seq === 'number' ? ` #${m.seq}` : ''}`;
    const at = typeof m.node === 'string' ? ` @${m.node}` : '';
    const text = String(m.text ?? '');
    const shown = text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}… [cut, ${text.length} chars]` : text;
    return `${who}${at}: ${shown}`;
  });
  process.stdout.write(`${lines.join('\n\n')}\n`);
  return 0;
}
