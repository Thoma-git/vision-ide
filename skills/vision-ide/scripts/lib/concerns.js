// @ts-check
/**
 * The concern library (design §8.1; VISION §4.4): what a senior engineer would raise,
 * one YAML file per concern.
 *
 * - The skill ships the library in `concerns/<id>.yaml`.
 * - A project file `.vision-ide/concerns/<id>.yaml` replaces the shipped concern with the
 *   same id as a whole, or adds a new one.
 * - `enabled: false` turns a concern off. Such a file names the decision that turned it
 *   off (`decision: d-…`; validate insists), so a concern never disappears without a
 *   record of why.
 *
 * The files are checked by validate (project files) and by a test (shipped files); this
 * module only reads and merges them.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { SEVERITIES } from './schema.js';
import { SKILL_DIR } from './workflows.js';
import { parseYamlFile } from './yaml-io.js';

/** @typedef {Record<string, unknown>} Data */
/**
 * @typedef {object} Concern
 * @property {string} id
 * @property {Data} data
 * @property {'shipped' | 'project'} source
 * @property {string} file        relative to the skill folder (shipped) or to .vision-ide/
 * @property {boolean} [replaces] a project file that replaces a shipped concern
 */
/** @typedef {{ id: string, file: string, decision: string | null, source: 'shipped' | 'project' }} DisabledConcern */
/** @typedef {{ active: Map<string, Concern>, disabled: Map<string, DisabledConcern> }} Library */

/** The folder of the shipped library, inside the skill. */
export const LIBRARY_DIR = 'concerns';

/** @param {unknown} v @returns {v is Data} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @type {Map<string, { concerns: Concern[], problems: string[] }>} */
const cache = new Map();

/**
 * @param {string} skillDir
 * @returns {{ concerns: Concern[], problems: string[] }}
 */
function shipped(skillDir) {
  const known = cache.get(skillDir);
  if (known) return known;
  /** @type {Concern[]} */
  const concerns = [];
  /** @type {string[]} */
  const problems = [];
  const dir = join(skillDir, LIBRARY_DIR);
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort() : [];
  for (const name of names) {
    const file = `${LIBRARY_DIR}/${name}`;
    try {
      const data = parseYamlFile(readFileSync(join(dir, name), 'utf8'), { file });
      concerns.push({ id: typeof data.id === 'string' ? data.id : basename(name, '.yaml'), data, source: 'shipped', file });
    } catch (err) {
      problems.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const entry = { concerns, problems };
  cache.set(skillDir, entry);
  return entry;
}

/**
 * @param {string} [skillDir]
 * @returns {Concern[]} the concerns the skill ships, by file name
 */
export function shippedConcerns(skillDir = SKILL_DIR) {
  return shipped(skillDir).concerns;
}

/**
 * @param {string} [skillDir]
 * @returns {string[]} shipped concern files that couldn't be read (a test keeps this empty)
 */
export function shippedConcernProblems(skillDir = SKILL_DIR) {
  return shipped(skillDir).problems;
}

/**
 * The concerns in effect for a project: the shipped library with the project's files
 * applied. Turned-off concerns are listed apart, with the decision that turned them off.
 * Both maps are sorted by id.
 * @param {{ concerns: { file: string, data: Data }[] } | null} index  null outside a project
 * @param {string} [skillDir]
 * @returns {Library}
 */
export function loadConcerns(index, skillDir = SKILL_DIR) {
  /** @type {Map<string, Concern>} */
  const all = new Map();
  for (const c of shippedConcerns(skillDir)) all.set(c.id, c);
  for (const doc of index?.concerns ?? []) {
    const id = typeof doc.data.id === 'string' ? doc.data.id : basename(doc.file, '.yaml');
    all.set(id, { id, data: doc.data, source: 'project', file: doc.file, replaces: all.get(id)?.source === 'shipped' });
  }
  /** @type {Library} */
  const library = { active: new Map(), disabled: new Map() };
  for (const [id, c] of [...all].sort(([a], [b]) => a.localeCompare(b))) {
    if (c.data.enabled === false) {
      const decision = typeof c.data.decision === 'string' ? c.data.decision : null;
      library.disabled.set(id, { id, file: c.file, decision, source: c.source });
    } else {
      library.active.set(id, c);
    }
  }
  return library;
}

// ---- matching a profile (design §8.3) --------------------------------------------------------

/**
 * Does the profile match? Every dimension listed must match: the profile's value is one of
 * the listed values (for `platforms` and `stack`, any of its values is). A dimension the
 * profile hasn't set doesn't match. Nothing listed matches every profile.
 * Used for `applies_when`, `severity_when` and `revisit.profile`.
 * @param {unknown} match   dimension → values
 * @param {Data | null | undefined} profile
 * @returns {boolean}
 */
export function profileMatches(match, profile) {
  if (!isMap(match)) return true;
  return Object.entries(match).every(([dim, values]) => {
    const want = (Array.isArray(values) ? values : [values]).map(String);
    const have = profile?.[dim];
    if (have === undefined || have === null) return false;
    return (Array.isArray(have) ? have : [have]).some((v) => want.includes(String(v)));
  });
}

/** @param {unknown} severity @returns {number} -1 for an unknown severity */
const rank = (severity) => SEVERITIES.indexOf(/** @type {typeof SEVERITIES[number]} */ (severity));

/** @param {unknown} when @returns {boolean} a non-empty match */
const hasConditions = (when) => isMap(when) && Object.keys(when).length > 0;

/**
 * A concern's severity for a profile: the highest of its `severity` and of every
 * `severity_when` entry that matches. Entries only ever raise it: to make a concern mild
 * for small projects, give it a low severity and raise it for the others.
 * @param {Data} concern
 * @param {Data | null | undefined} profile
 * @returns {string}
 */
export function effectiveSeverity(concern, profile) {
  let best = String(concern.severity);
  for (const entry of Array.isArray(concern.severity_when) ? concern.severity_when : []) {
    if (isMap(entry) && hasConditions(entry.when) && profileMatches(entry.when, profile) && rank(entry.severity) > rank(best)) {
      best = String(entry.severity);
    }
  }
  return best;
}

/**
 * The revisit trigger a "no" to this concern gets unless the user picks another (G28):
 * the first `severity_when` entry, in file order, that doesn't match the profile yet and
 * would make the concern more severe than it is now. "No e2e tests" thus comes back when
 * the project grows into the profile that makes them matter. Null when no entry would.
 * @param {Data} concern
 * @param {Data | null | undefined} profile
 * @returns {{ profile: Data } | null}
 */
export function defaultRevisit(concern, profile) {
  const now = rank(effectiveSeverity(concern, profile));
  for (const entry of Array.isArray(concern.severity_when) ? concern.severity_when : []) {
    if (!isMap(entry) || !hasConditions(entry.when) || profileMatches(entry.when, profile)) continue;
    if (rank(entry.severity) > now) return { profile: structuredClone(/** @type {Data} */ (entry.when)) };
  }
  return null;
}
