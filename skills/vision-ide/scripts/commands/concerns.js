// @ts-check
/**
 * `vision-ide concerns [--moment m] [--node id] [--json] [--dir path]`: the concerns to
 * raise now, best first (G15; design §8.3), at most five, one line each: the score, the
 * severity for this profile, whether it is a one-way door, the strongest evidence, the
 * risk of skipping it and when a "no" would come back (G28).
 *
 * The detectors run for the concerns that apply; approved commands are not run again here
 * (that is `vision-ide detect <id>`): their last result is used.
 *
 * `--json` adds everything the UI needs: each suggestion's detector results, sources and
 * rating axes, the concerns not raised and why, and the lenses (the nodes that carry each
 * concern).
 */
import { parseArgs } from 'node:util';
import { loadConcerns } from '../lib/concerns.js';
import { detectConcern, detectContext } from '../lib/detectors/index.js';
import { buildIndex } from '../lib/index.js';
import { findProject } from '../lib/project.js';
import { formatRanking, lenses, notApplicable, rankConcerns } from '../lib/ranking.js';
import { MOMENTS } from '../lib/schema.js';

/** @typedef {import('../lib/detectors/index.js').DetectorResult} DetectorResult */

/** @param {string} message */
const fail = (message) => {
  process.stderr.write(`vision-ide concerns: ${message}\n`);
  return 1;
};

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { moment: { type: 'string' }, node: { type: 'string' }, json: { type: 'boolean', default: false }, dir: { type: 'string' } },
    allowPositionals: true,
    strict: true,
  });
  if (positionals.length) return fail('takes no arguments; see --moment and --node');
  const { moment, node } = values;
  if (moment !== undefined && !(/** @type {readonly string[]} */ (MOMENTS)).includes(moment)) return fail(`--moment is one of ${MOMENTS.join(', ')}`);
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const index = buildIndex(project.visionDir);
  if (node !== undefined && !index.nodes.has(node)) return fail(`there is no node "${node}"`);
  if (!index.profile) {
    const line = 'No profile yet, and which concerns matter depends on it: run vision-ide workflow init, which sets it up.';
    process.stdout.write(values.json ? `${JSON.stringify({ profile: false, message: line }, null, 2)}\n` : `${line}\n`);
    return 0;
  }
  const concerns = [...loadConcerns(index).active.values()];
  const ctx = detectContext(project.visionDir, { index, commands: 'cached' });
  /** @type {Map<string, DetectorResult[]>} */
  const results = new Map();
  for (const c of concerns) {
    if (!notApplicable(c, index.profile.data, moment)) results.set(c.id, (await detectConcern(c, ctx)).results);
  }
  const ranking = rankConcerns({ concerns, results, index, revisit: ctx.revisit, moment, node });
  if (values.json) {
    process.stdout.write(`${JSON.stringify({
      profile: true,
      moment: moment ?? null,
      node: node ?? null,
      suggestions: ranking.suggestions,
      more: ranking.more.map((s) => ({ id: s.id, score: s.score, oneWay: s.oneWay })),
      dropped: ranking.dropped,
      lenses: lenses(concerns, index, ctx.revisit),
    }, null, 2)}\n`);
  } else {
    process.stdout.write(formatRanking(ranking, { moment, node }));
  }
  return 0;
}
