// @ts-check
/**
 * `vision-ide patch [--check] [--json] [--file f] [--dir path]`: apply a patch to
 * .vision-ide/ (design §5.2). The patch is YAML or JSON (JSON is tried first), read from
 * --file or from stdin. Agents send YAML: Claude Code can't check a shell command that
 * holds `{"` and always asks before running it, even when an allow rule matches.
 * Exit code 0 when the patch is valid (and, without --check, written), 1 otherwise.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { formatPatchResult, applyPatch } from '../lib/patch.js';
import { findProject } from '../lib/project.js';
import { parseYamlMap } from '../lib/yaml-io.js';

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function run(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      check: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      file: { type: 'string' },
      dir: { type: 'string' },
    },
    strict: true,
  });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide patch: ${message}\n`);
    return 1;
  };

  let text;
  if (values.file !== undefined && values.file !== '-') {
    try {
      text = readFileSync(values.file, 'utf8');
    } catch (err) {
      return fail(`can't read ${values.file}: ${/** @type {Error} */ (err).message}`);
    }
  } else if (values.file === undefined && process.stdin.isTTY) {
    return fail('pipe the patch (YAML or JSON) on stdin, or pass --file <path>');
  } else {
    text = readFileSync(0, 'utf8');
  }
  let patch;
  try {
    patch = JSON.parse(text);
  } catch (jsonError) {
    if (/^\s*[[{]/.test(text)) return fail(`the patch is not valid JSON: ${/** @type {Error} */ (jsonError).message}`);
    try {
      patch = parseYamlMap(text);
    } catch (err) {
      const e = /** @type {Error & { line?: number }} */ (err);
      const why = e.message.replace(/^(line \d+: )?(invalid YAML: )?/, '');
      return fail(`the patch is not valid YAML${e.line ? ` (line ${e.line})` : ''}: ${why}`);
    }
  }

  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const result = await applyPatch(project.visionDir, patch, { check: values.check });
  process.stdout.write(values.json ? `${JSON.stringify(result, null, 2)}\n` : formatPatchResult(result));
  return result.ok ? 0 : 1;
}
