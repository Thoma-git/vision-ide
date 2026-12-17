// @ts-check
/**
 * `vision-ide answer <question-id> <choice> [note…]`, or `vision-ide answer` with a round
 * as a YAML list on stdin: record answers the user gave in the chat or the terminal
 * (design §7).
 *
 * It runs the same code as the page's `answer`, `accept-suggestion` and
 * `decline-suggestion` events (lib/server/mechanical.js), so the question, its decision
 * and the node's link come out the same whichever way the user answered.
 *
 * - `<choice>` is an option key; `accept` or `decline` for a suggestion (a question whose
 *   source is `concern:<id>`); or `-` for an answer in free text only.
 * - The note (the user's own words; the reason for a decline) follows the choice, or comes
 *   on stdin.
 * - On stdin, a whole round:
 *
 *       - question: q-20261217-x2pd
 *         choice: A
 *       - question: q-20261217-aa01
 *         note: Magic links instead.
 *
 * The answers of one call are written together, or not at all.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildIndex } from '../lib/index.js';
import { findProject } from '../lib/project.js';
import { applyEvents } from '../lib/server/mechanical.js';
import { parseYamlValue } from '../lib/yaml-io.js';

/** @typedef {import('../lib/server/events.js').EventInput} EventInput */
/** @typedef {{ question: string, choice?: string, note?: string }} Answer */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @returns {string | undefined} */
const scalar = (v) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined);

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: { dir: { type: 'string' } }, allowPositionals: true, strict: true });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide answer: ${message}\n`);
    return 1;
  };
  const stdin = () => (process.stdin.isTTY ? '' : readFileSync(0, 'utf8'));

  /** @type {Answer[]} */
  let answers;
  if (positionals.length === 1) return fail('give the choice after the question id: an option key, accept, decline, or - for free text');
  if (positionals.length >= 2) {
    const [question, choice, ...words] = positionals;
    const note = words.length ? words.join(' ') : stdin();
    answers = [{ question, ...(choice === '-' ? {} : { choice }), ...(note.trim() ? { note: note.trim() } : {}) }];
  } else {
    const text = stdin();
    if (!text.trim()) return fail('give <question-id> <choice> [note], or a YAML list of answers on stdin');
    const parsed = parseList(text);
    if ('error' in parsed) return fail(parsed.error);
    answers = parsed.answers;
  }

  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const index = buildIndex(project.visionDir);
  /** @type {EventInput[]} */
  const events = [];
  for (const a of answers) {
    if (a.choice === undefined && !a.note) return fail(`${a.question}: an answer without a choice needs the user's words as the note`);
    const q = index.records.get(a.question);
    const suggestion = typeof q?.data.source === 'string' && q.data.source.startsWith('concern:');
    const note = a.note ? { note: a.note } : {};
    if (suggestion && (a.choice === 'accept' || a.choice === 'decline')) {
      events.push({ type: `${a.choice}-suggestion`, payload: { question: a.question, ...note } });
    } else {
      events.push({ type: 'answer', payload: { question: a.question, ...(a.choice !== undefined ? { option: a.choice } : {}), ...note } });
    }
  }

  const result = await applyEvents(project.visionDir, events);
  if (!result.ok) return fail(result.error.replace(/^event (\d+) \([a-z-]+\): /, (_, n) => (answers.length > 1 ? `answer ${n}: ` : '')));
  const lines = answers.map((a, i) => {
    const q = index.records.get(a.question);
    const decision = result.effects[i].result?.decision ?? '?';
    const options = Array.isArray(q?.data.options) ? q.data.options.filter(isMap) : [];
    const label = options.find((o) => o.key === a.choice)?.label;
    const what = events[i].type !== 'answer'
      ? `${a.choice === 'accept' ? 'accepted' : 'declined'} ${String(q?.data.source).slice('concern:'.length)}`
      : a.choice !== undefined ? `answered ${a.choice}${typeof label === 'string' ? ` ("${label}")` : ''}` : 'answered in free text';
    const old = q?.data.status === 'answered' && typeof q.data.decision === 'string' ? `, superseding ${q.data.decision}` : '';
    return `${a.question}: ${what} → decision ${decision}${old}`;
  });
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}

/**
 * @param {string} text
 * @returns {{ answers: Answer[] } | { error: string }}
 */
function parseList(text) {
  let value;
  try {
    value = parseYamlValue(text);
  } catch (err) {
    const e = /** @type {Error & { line?: number }} */ (err);
    return { error: `the answers are not valid YAML${e.line ? ` (line ${e.line})` : ''}: ${e.message.replace(/^(line \d+: )?(invalid YAML: )?/, '')}` };
  }
  const list = Array.isArray(value) ? value : isMap(value) ? [value] : null;
  if (!list?.length) return { error: 'stdin holds a YAML list of answers, each with question and choice or note' };
  /** @type {Answer[]} */
  const answers = [];
  for (const [i, item] of list.entries()) {
    const where = `answer ${i + 1}`;
    if (!isMap(item)) return { error: `${where} is not a map with question, choice and note` };
    const extra = Object.keys(item).filter((k) => !['question', 'choice', 'note'].includes(k));
    if (extra.length) return { error: `${where}: unknown key ${extra.join(', ')}; an answer has question, choice and note` };
    const question = scalar(item.question);
    if (!question) return { error: `${where} needs question: the question id` };
    const choice = item.choice === undefined || item.choice === null ? undefined : scalar(item.choice);
    if (item.choice !== undefined && item.choice !== null && choice === undefined) return { error: `${where}: choice is an option key, accept or decline` };
    const note = item.note === undefined || item.note === null ? undefined : scalar(item.note);
    if (item.note !== undefined && item.note !== null && note === undefined) return { error: `${where}: note is text` };
    answers.push({ question, ...(choice !== undefined && choice !== '-' ? { choice } : {}), ...(note?.trim() ? { note: note.trim() } : {}) });
  }
  return { answers };
}
