// @ts-check
/**
 * `vision-ide research [words… | note-id] [--json] [--dir path]`: the research cache
 * (VISION §4.7, §9.6; design §9.3).
 *
 * - With words: the notes whose question or summary holds all of them (small words such
 *   as "which" and "for" are left out), one line each: id, question, `fresh until <date>`
 *   or `stale since <date>`, nodes. When none holds all of them, up to three that hold
 *   some, so a differently worded question still finds its note.
 * - With no words: every note, newest first.
 * - With a note id: the whole note, with its sources, its summary, and the decisions and
 *   questions that cite it.
 *
 * Read-only. The exit code is 0 whenever the search ran, also with no match; 1 for usage
 * errors, a missing project or an unknown note id.
 */
import { parseArgs } from 'node:util';
import { isRecordId } from '../lib/ids.js';
import { buildIndex } from '../lib/index.js';
import { findProject } from '../lib/project.js';
import { citedBy, formatNote, formatSearch, keyWords, researchNotes, searchNotes } from '../lib/research.js';

/** @param {string} message */
const fail = (message) => {
  process.stderr.write(`vision-ide research: ${message}\n`);
  return 1;
};

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { json: { type: 'boolean', default: false }, dir: { type: 'string' } },
    allowPositionals: true,
    strict: true,
  });
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const index = buildIndex(project.visionDir);
  const notes = researchNotes(index);
  const out = (/** @type {unknown} */ data, /** @type {string} */ text) => {
    process.stdout.write(values.json ? `${JSON.stringify(data, null, 2)}\n` : text);
    return 0;
  };

  if (positionals.length === 1 && isRecordId(positionals[0], 'research')) {
    const id = positionals[0];
    const note = notes.find((n) => n.id === id);
    if (!note) {
      const archived = index.archived.get(id);
      return fail(archived ? `${id} is archived (${archived}): its nodes are done; research the question again if it matters now` : `there is no research note "${id}"`);
    }
    const cites = citedBy(index, id);
    return out({ ...note, cited_by: cites }, formatNote(note, cites));
  }
  const words = keyWords(positionals);
  if (positionals.length && !words.length) return fail('give a few key words of the question (words such as "which" and "for" are left out)');
  const found = searchNotes(notes, words);
  return out({ words, notes: found.matches, partial: found.partial.map((p) => ({ ...p.note, found: p.found })) }, formatSearch(found, words, notes.length));
}
