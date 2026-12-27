// @ts-check
/**
 * `vision-ide detect <concern-id> [--json] [--dir path]`: run one concern's detectors
 * (design §8.2) and say whether the concern is handled. Each detector line gives its
 * state (present, absent, unknown), its confidence and its evidence.
 *
 * A `command_passes` detector runs its command only if the user approved that exact
 * command on the page; otherwise it is `unknown` ("needs approval"). This command never
 * approves anything.
 *
 * The exit code is 0 whenever detection ran; 1 for usage errors, a missing project, or a
 * concern that doesn't exist or is turned off.
 */
import { parseArgs } from 'node:util';
import { effectiveSeverity, loadConcerns } from '../lib/concerns.js';
import { describeDetector, detectConcern, detectContext, formatDetection } from '../lib/detectors/index.js';
import { buildIndex } from '../lib/index.js';
import { findProject } from '../lib/project.js';

/** @param {string} message */
const fail = (message) => {
  process.stderr.write(`vision-ide detect: ${message}\n`);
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
  if (positionals.length !== 1) return fail('give one concern id');
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const index = buildIndex(project.visionDir);
  const library = loadConcerns(index);
  const [id] = positionals;
  const off = library.disabled.get(id);
  if (off) return fail(`"${id}" is turned off${off.decision ? ` (decision ${off.decision})` : ''}; nothing to detect`);
  const concern = library.active.get(id);
  if (!concern) {
    const known = [...library.active.keys()];
    return fail(`there is no concern "${id}" (${known.length ? `there are: ${known.join(', ')}` : 'the library is empty'})`);
  }
  const found = await detectConcern(concern, detectContext(project.visionDir, { index }));
  const severity = effectiveSeverity(concern.data, index.profile?.data);
  if (values.json) {
    process.stdout.write(`${JSON.stringify({
      concern: id,
      title: concern.data.title,
      source: concern.source,
      severity,
      handled: found.handled,
      by: found.by && describeDetector(found.by),
      detectors: found.results,
    }, null, 2)}\n`);
  } else {
    process.stdout.write(formatDetection(concern, found, severity));
  }
  return 0;
}
