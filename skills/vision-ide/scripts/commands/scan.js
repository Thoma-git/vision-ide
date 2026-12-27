// @ts-check
/**
 * `vision-ide scan [--changed | --mark] [--json] [--dir path]` (design §16.1): the facts about
 * the repo, collected by a script. `--changed`: what changed since the last mark, by
 * system node; `--mark`: the map now matches the current commit.
 */
import { parseArgs } from 'node:util';
import { buildIndex } from '../lib/index.js';
import { findProject, findRepoRoot } from '../lib/project.js';
import { changedSince, formatSurvey, survey, writeMark } from '../lib/survey.js';

/** @param {string[]} argv @returns {number} */
export function run(argv) {
  const { values } = parseArgs({
    args: argv, strict: true,
    options: { changed: { type: 'boolean', default: false }, mark: { type: 'boolean', default: false }, json: { type: 'boolean', default: false }, dir: { type: 'string' } },
  });
  const start = values.dir ?? process.cwd();
  const project = findProject(start);
  if (!values.changed && !values.mark) {
    const s = survey(project?.root ?? findRepoRoot(start) ?? start);
    process.stdout.write(values.json ? `${JSON.stringify(s, null, 2)}\n` : formatSurvey(s));
    return 0;
  }
  if (!project) {
    process.stderr.write('vision-ide scan: no .vision-ide/ folder here or above (run init first)\n');
    return 1;
  }
  if (values.mark) {
    const commit = writeMark(project.root, project.visionDir);
    process.stdout.write(commit ? `the map is marked as matching ${commit.slice(0, 9)}\n` : 'no commit to mark yet\n');
    return 0;
  }
  const changed = changedSince(project.root, buildIndex(project.visionDir));
  if (!changed) {
    process.stdout.write('no earlier scan to compare with: check the map, then run vision-ide scan --mark\n');
    return 0;
  }
  if (values.json) {
    process.stdout.write(`${JSON.stringify({ ...changed, nodes: Object.fromEntries(changed.nodes), docs: Object.fromEntries(changed.docs) }, null, 2)}\n`);
    return 0;
  }
  const lines = [...changed.nodes].map(([id, files]) => `- ${id}: ${files.length} file${files.length === 1 ? '' : 's'} (${files.slice(0, 4).join(', ')}${files.length > 4 ? ', …' : ''})`);
  lines.push(...[...changed.docs].map(([doc, ids]) => `- the document ${doc} changed: check ${ids.join(', ')} against it`));
  if (changed.elsewhere.length) lines.push(`- on no node: ${changed.elsewhere.slice(0, 12).join(', ')}${changed.elsewhere.length > 12 ? ` and ${changed.elsewhere.length - 12} more` : ''}`);
  process.stdout.write(lines.length ? `changed since ${changed.since.slice(0, 10)}:\n${lines.join('\n')}\nre-read these parts, update their nodes (inferred: true where you aren't sure), then run vision-ide scan --mark\n` : `nothing changed since ${changed.since.slice(0, 10)}\n`);
  return 0;
}
