// @ts-check
/**
 * `vision-ide statusline [--then command]` (design §16.7): Claude Code runs this as its status
 * line and passes the session's numbers on stdin: the only documented way to know how
 * much of the 5-hour limit is used. It keeps them in runtime/usage.json, then prints the
 * user's own status line (`--then`) or a short one. It never fails.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { USAGE_FILE } from '../lib/away.js';
import { writeRuntime } from '../lib/model.js';
import { findProject } from '../lib/project.js';

/** @param {string[]} argv @returns {number} */
export function run(argv) {
  const { values } = parseArgs({ args: argv, strict: true, options: { then: { type: 'string' } } });
  let text = '';
  /** @type {any} */
  let input = {};
  try {
    text = readFileSync(0, 'utf8');
    input = JSON.parse(text);
    const project = findProject(String(input.workspace?.project_dir ?? input.workspace?.current_dir ?? input.cwd ?? process.cwd()));
    const limits = input.rate_limits ?? {};
    /** @param {any} w */
    const window = (w) => (Number.isFinite(w?.used_percentage) && Number.isFinite(w?.resets_at) ? { used: w.used_percentage, resets: w.resets_at * 1000 } : undefined);
    if (project) {
      writeRuntime(project.visionDir, USAGE_FILE, {
        at: new Date().toISOString(), five_hour: window(limits.five_hour), seven_day: window(limits.seven_day),
        ...(Number.isFinite(input.context_window?.total_input_tokens) ? { context: input.context_window.total_input_tokens } : {}),
      });
    }
  } catch {
    // no numbers this time
  }
  if (values.then) {
    const r = spawnSync(values.then, { shell: true, input: text, encoding: 'utf8', timeout: 5000 });
    process.stdout.write(r.stdout ?? '');
    return 0;
  }
  const five = input.rate_limits?.five_hour?.used_percentage;
  const context = input.context_window?.used_percentage;
  process.stdout.write([input.model?.display_name, Number.isFinite(context) && `context ${Math.round(context)}%`, Number.isFinite(five) && `5 h ${Math.round(five)}%`].filter(Boolean).join(' · '));
  return 0;
}
