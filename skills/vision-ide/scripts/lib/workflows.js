// @ts-check
/**
 * Workflow recipes (design §9.1; G17): lists of steps that the agent reads and follows.
 * The server and the CLI validate them but never run them.
 *
 * - The skill ships recipes in `workflows/<id>.yaml`, each with a reference,
 *   `references/<id>.md`: an intro, then one `## <name>` section per step.
 * - A project file `.vision-ide/workflows/<id>.yaml` replaces the shipped recipe with the
 *   same id, or adds a new workflow.
 * - A step's `do: builtin/<name>` names a section of its own workflow's reference, or
 *   another workflow: `do: builtin/grill` means "run the grill workflow here".
 *
 * `vi workflow <id>` prints the steps together with the reference sections they use, so
 * the agent gets a workflow in one command, wherever the skill is installed.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYamlFile } from './yaml-io.js';

/** @typedef {Record<string, unknown>} Data */
/** @typedef {{ file: string, intro: string, sections: Map<string, string> }} Reference */
/**
 * @typedef {object} Workflow
 * @property {string} id
 * @property {Data} data
 * @property {'shipped' | 'project'} source
 * @property {string} file       relative to the skill folder (shipped) or to .vision-ide/
 * @property {boolean} [replaces] a project file that replaces a shipped recipe
 */
/** @typedef {{ section: string } | { workflow: string } | { error: string }} Target */

/** The skill's own folder. */
export const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BUILTIN = 'builtin/';

/** @param {unknown} v @returns {v is Data} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @type {Map<string, { workflows: Workflow[], problems: string[], refs: Map<string, Reference | null> }>} */
const cache = new Map();

/**
 * The shipped recipes, read once per process.
 * @param {string} skillDir
 */
function shipped(skillDir) {
  const known = cache.get(skillDir);
  if (known) return known;
  /** @type {Workflow[]} */
  const workflows = [];
  /** @type {string[]} */
  const problems = [];
  const dir = join(skillDir, 'workflows');
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort() : [];
  for (const name of names) {
    const file = `workflows/${name}`;
    try {
      const data = parseYamlFile(readFileSync(join(dir, name), 'utf8'), { file });
      workflows.push({ id: typeof data.id === 'string' ? data.id : basename(name, '.yaml'), data, source: 'shipped', file });
    } catch (err) {
      problems.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const entry = { workflows, problems, refs: new Map() };
  cache.set(skillDir, entry);
  return entry;
}

/**
 * @param {string} [skillDir]
 * @returns {Workflow[]} the recipes the skill ships, by file name
 */
export function shippedWorkflows(skillDir = SKILL_DIR) {
  return shipped(skillDir).workflows;
}

/**
 * @param {string} [skillDir]
 * @returns {string[]} shipped recipes that couldn't be read (a test keeps this empty)
 */
export function shippedProblems(skillDir = SKILL_DIR) {
  return shipped(skillDir).problems;
}

/**
 * Split a reference into its intro and its `## name` sections. A heading inside a code
 * fence doesn't count.
 * @param {string} text
 * @returns {{ intro: string, sections: Map<string, string>, duplicates: string[] }}
 */
export function splitSections(text) {
  /** @type {string[]} */
  const intro = [];
  /** @type {[string, string[]][]} */
  const parts = [];
  let current = intro;
  let fence = false;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = fence ? null : /^## +(\S.*?)\s*$/.exec(line);
    if (heading) {
      current = [line];
      parts.push([heading[1], current]);
    } else {
      current.push(line);
    }
  }
  const names = parts.map(([name]) => name);
  return {
    intro: intro.join('\n').trim(),
    sections: new Map(parts.map(([name, lines]) => [name, lines.join('\n').trim()])),
    duplicates: names.filter((n, i) => names.indexOf(n) !== i),
  };
}

/**
 * The reference of a shipped workflow, or null when it has none.
 * @param {string} id
 * @param {string} [skillDir]
 * @returns {Reference | null}
 */
export function referenceOf(id, skillDir = SKILL_DIR) {
  const { refs } = shipped(skillDir);
  const known = refs.get(id);
  if (known !== undefined) return known;
  const file = `references/${id}.md`;
  const path = join(skillDir, file);
  /** @type {Reference | null} */
  let ref = null;
  if (/^[a-z0-9-]+$/.test(id) && existsSync(path)) {
    const { intro, sections } = splitSections(readFileSync(path, 'utf8'));
    ref = { file, intro, sections };
  }
  refs.set(id, ref);
  return ref;
}

/**
 * The workflows in effect: the shipped ones, with the project's files replacing those
 * with the same id. Sorted by id.
 * @param {{ workflows: { file: string, data: Data }[] } | null} index  null outside a project
 * @param {string} [skillDir]
 * @returns {Map<string, Workflow>}
 */
export function effectiveWorkflows(index, skillDir = SKILL_DIR) {
  /** @type {Map<string, Workflow>} */
  const map = new Map();
  for (const wf of shippedWorkflows(skillDir)) map.set(wf.id, wf);
  for (const doc of index?.workflows ?? []) {
    const id = typeof doc.data.id === 'string' ? doc.data.id : basename(doc.file, '.yaml');
    map.set(id, { id, data: doc.data, source: 'project', file: doc.file, replaces: map.get(id)?.source === 'shipped' });
  }
  return new Map([...map].sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * What a step's `do` points at: a section of the workflow's own reference, or another
 * workflow.
 * @param {string} workflowId  the recipe the step belongs to
 * @param {unknown} value
 * @param {Set<string>} workflowIds  every workflow in effect
 * @param {string} [skillDir]
 * @returns {Target}
 */
export function resolveDo(workflowId, value, workflowIds, skillDir = SKILL_DIR) {
  if (typeof value !== 'string' || !value.startsWith(BUILTIN) || value.length === BUILTIN.length) {
    return { error: `"do" is builtin/<name> (got ${JSON.stringify(value)})` };
  }
  const name = value.slice(BUILTIN.length);
  if (referenceOf(workflowId, skillDir)?.sections.has(name)) return { section: name };
  if (name !== workflowId && workflowIds.has(name)) return { workflow: name };
  return { error: `${value} is neither a section "## ${name}" of references/${workflowId}.md nor another workflow` };
}

/**
 * Step problems that need the skill's files to find: a missing or unknown `do`.
 * @param {string} workflowId
 * @param {unknown} steps
 * @param {Set<string>} workflowIds
 * @param {string} [skillDir]
 * @returns {{ rule: string, message: string }[]}
 */
export function checkSteps(workflowId, steps, workflowIds, skillDir = SKILL_DIR) {
  /** @type {{ rule: string, message: string }[]} */
  const out = [];
  if (!Array.isArray(steps)) return out;
  steps.forEach((step, i) => {
    if (!isMap(step)) return;
    const where = `step ${i + 1}${typeof step.id === 'string' ? ` (${step.id})` : ''}`;
    if (step.do === undefined) {
      // A step may consist of skills only (Phase 5); anything else needs a `do`.
      if (step.skills === undefined) out.push({ rule: 'missing-do', message: `${where} needs "do": builtin/<name>` });
      return;
    }
    const target = resolveDo(workflowId, step.do, workflowIds, skillDir);
    if ('error' in target) out.push({ rule: 'unknown-step-target', message: `${where}: ${target.error}` });
  });
  return out;
}

/** @param {unknown} v @returns {string} */
const plain = (v) => (Array.isArray(v) ? v.map(plain).join(', ') : isMap(v) ? JSON.stringify(v) : String(v));

/**
 * One line per step, e.g. `2. profile` or `4. concerns: the concern-check workflow …`.
 * @param {Data} step @param {number} n @param {Target} target
 */
function stepLine(step, n, target) {
  const id = typeof step.id === 'string' ? step.id : `step ${n}`;
  let what = '';
  if ('workflow' in target) what = `: run the ${target.workflow} workflow here (vi workflow ${target.workflow})`;
  else if ('error' in target && step.do !== undefined) what = `: ⚠ ${target.error}`;
  else if ('section' in target && target.section !== id) what = `: see "## ${target.section}"`;
  const extras = [];
  if (isMap(step.applies_if)) {
    const conds = Object.entries(step.applies_if).map(([k, v]) => (v === true ? k : v === false ? `not ${k}` : `${k} = ${plain(v)}`));
    if (conds.length) extras.push(`only if ${conds.join(' and ')}`);
  }
  if (step.moment !== undefined) extras.push(`moment ${plain(step.moment)}`);
  if (step.skills !== undefined) extras.push(`skills: ${plain(step.skills)}`);
  return `  ${n}. ${id}${what}${extras.length ? ` [${extras.join('; ')}]` : ''}`;
}

/**
 * `vi workflow <id>`: the steps, then the intro and the reference sections the steps use,
 * in step order.
 * @param {Workflow} wf
 * @param {Set<string>} workflowIds
 * @param {string} [skillDir]
 * @returns {string}
 */
export function formatWorkflow(wf, workflowIds, skillDir = SKILL_DIR) {
  const where = wf.source === 'shipped' ? 'shipped' : `project file .vision-ide/${wf.file}${wf.replaces ? ', replacing the shipped one' : ''}`;
  const lines = [`workflow ${wf.id} (${where})`];
  if (typeof wf.data.when === 'string') lines.push(`when: ${wf.data.when}`);
  const steps = Array.isArray(wf.data.steps) ? wf.data.steps.filter(isMap) : [];
  lines.push('steps:');
  /** @type {string[]} */
  const used = [];
  steps.forEach((step, i) => {
    const target = step.do === undefined ? { section: '' } : resolveDo(wf.id, step.do, workflowIds, skillDir);
    if ('section' in target && target.section && !used.includes(target.section)) used.push(target.section);
    lines.push(stepLine(step, i + 1, target));
  });
  const ref = referenceOf(wf.id, skillDir);
  if (ref && (used.length || ref.intro)) {
    lines.push('', ref.intro, ...used.flatMap((name) => ['', /** @type {string} */ (ref.sections.get(name))]));
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * `vi workflow`: one line per workflow.
 * @param {Map<string, Workflow>} workflows
 * @returns {string}
 */
export function formatWorkflowList(workflows) {
  if (!workflows.size) return 'no workflows\n';
  const lines = [...workflows.values()].map((wf) => {
    const when = typeof wf.data.when === 'string' ? wf.data.when : '(no "when")';
    return `${wf.id}: ${when}${wf.source === 'project' ? ' (project)' : ''}`;
  });
  return `${lines.join('\n')}\nvi workflow <id> prints one, with what to do at each step\n`;
}
