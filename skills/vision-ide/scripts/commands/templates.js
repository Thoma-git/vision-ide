// @ts-check
/**
 * `vision-ide templates [name]`: the question formats the page can show (G10; design §7).
 * Without a name, one line per template; with one, its fields and an example to put in a
 * patch. The formats live in templates/*.json and are read only when asked for, so they
 * cost no tokens otherwise.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import YAML_UNTYPED from '../../assets/vendor/yaml/index.js';
import { SKILL_DIR } from '../lib/version.js';

const YAML = /** @type {{ stringify: (value: unknown, options?: object) => string }} */ (/** @type {unknown} */ (YAML_UNTYPED));

/** @typedef {{ id: string, when: string, fields: Record<string, string>, example: Record<string, unknown> }} Template */

/** @returns {Map<string, Template>} by id, in alphabetical order */
export function loadTemplates() {
  const dir = join(SKILL_DIR, 'templates');
  return new Map(readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const template = /** @type {Template} */ (JSON.parse(readFileSync(join(dir, f), 'utf8')));
    return [template.id, template];
  }));
}

/** @param {Template} t @returns {string} */
export function formatTemplate(t) {
  const patch = YAML.stringify({ ops: [{ op: 'create', kind: 'question', set: { template: t.id, ...t.example } }] }, { lineWidth: 0 });
  return [
    `${t.id}: ${t.when}`, '',
    'Fields:', ...Object.entries(t.fields).map(([name, text]) => `  ${name}: ${text}`), '',
    'The user can always answer in their own words; don\'t add an option for it.', '',
    'As a patch:', patch,
  ].join('\n');
}

/** @param {string[]} argv @returns {number} */
export function run(argv) {
  const { positionals } = parseArgs({ args: argv, options: {}, allowPositionals: true, strict: true });
  if (positionals.length > 1) {
    process.stderr.write('vision-ide templates: give one template name, or none to list them\n');
    return 1;
  }
  const templates = loadTemplates();
  const [name] = positionals;
  if (name === undefined) {
    process.stdout.write([...templates.values()].map((t) => `${t.id}: ${t.when}\n`).join(''));
    return 0;
  }
  const template = templates.get(name);
  if (!template) {
    process.stderr.write(`vision-ide templates: there is no template "${name}" (there are: ${[...templates.keys()].join(', ')})\n`);
    return 1;
  }
  process.stdout.write(formatTemplate(template));
  return 0;
}
